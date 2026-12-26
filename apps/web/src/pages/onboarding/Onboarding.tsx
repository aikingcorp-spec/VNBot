import { useLingui } from "@lingui/react/macro";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AccountMenu } from "../../components/account/AccountMenu";
import type { OnboardingMode } from "../../components/account/SignupSurvey";
import {
  clearSignupInterview,
  parseOnboardingMode,
  pendingOnboardingMode,
  SignupSurvey,
} from "../../components/account/SignupSurvey";
import { PageLoading } from "../../components/PageLoading";
import { catalogDestination } from "../../lib/auth/sign-in-next";
import { useSignOut } from "../../lib/auth/sign-out";
import { linkedPlanSearch } from "../../lib/billing/plan-selection";
import { getActiveUiLocale } from "../../lib/locale/i18n";
import type { ModelCatalogEntry } from "../../lib/models/model-auth";
import { rpc } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";
import { FirstBotRetry } from "./first-bot";
import { ModelStep } from "./model-step";
import { useOnboardingModel } from "./use-onboarding-model";
import { WakeYourBot } from "./wake-your-bot";

export function OnboardingPage() {
  const { t } = useLingui();
  const [params] = useSearchParams();
  const catalogNext = catalogDestination(params.get("next") ?? "");
  const urlMode = parseOnboardingMode(params.get("mode"));
  const navigate = useNavigate();
  const { search } = useLocation();
  const currentSearch = useRef(search);
  // Step reads can finish after the user dismisses the plans dialog.
  useLayoutEffect(() => {
    currentSearch.current = search;
  }, [search]);
  const fieldId = useId();
  const { step: routeStep } = useParams();
  const linkedStep = routeStep === "survey" || routeStep === "model" ? routeStep : undefined;
  const [creatingBot, setCreatingBot] = useState(false);
  const [surveyUser, setSurveyUser] = useState<string | null>(null);
  const [guidedEligible, setGuidedEligible] = useState(false);
  const [accountRead, setAccountRead] = useState(false);
  const [showProviders, setShowProviders] = useState(false);
  const [connected, setConnected] = useState(false);
  const guidedEligibleRef = useRef(false);
  const [mode, setMode] = useState<OnboardingMode | undefined>(urlMode);
  const modeRef = useRef<OnboardingMode | undefined>(urlMode);
  const interviewUser = useRef<string | undefined>(undefined);
  const step = creatingBot
    ? "bot"
    : linkedStep === "survey" && !surveyUser
      ? "loading"
      : (linkedStep ?? "loading");
  const [billingEnabled, setBillingEnabled] = useState(false);
  const [catalog, setCatalog] = useState<ModelCatalogEntry[] | "loading" | "failed">("loading");
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const model = useOnboardingModel({
    catalog: Array.isArray(catalog) ? catalog : [],
    billingEnabled: billingEnabled && !guidedEligible,
    onConnected: () => {
      if (guidedEligibleRef.current) setConnected(true);
      else goTo("bot", modeRef.current);
    },
  });
  const { error, modelProbe, setError } = model;
  const createStartedRef = useRef(false);
  const { signingOut, logOut } = useSignOut("/sign-in", setError);

  useEffect(() => {
    const leaving = new AbortController();
    const { signal } = leaving;
    void rpc
      .me(undefined, { signal })
      .then((me) => {
        if (signal.aborted) return;
        setBillingEnabled(me.billingEnabled);
        interviewUser.current = me.userId;
        const guided = Boolean(me.needsGuidedOnboarding);
        setGuidedEligible(guided);
        guidedEligibleRef.current = guided;
        const pendingMode = urlMode ?? (me.userId ? pendingOnboardingMode(me.userId) : undefined);
        setMode(pendingMode);
        modeRef.current = pendingMode;
        if (guided) setSurveyUser(me.userId);
        setAccountRead(true);
        // Connect the user's own AI first; the interview and first-day run happen after.
        const hostedAi =
          me.billingEnabled &&
          (me.defaultModelSource === "credits" || me.defaultModelSource === "deployment");
        if (me.needsModel || (guided && hostedAi)) {
          if (linkedStep !== "model") goTo("model", pendingMode);
        } else if (guided) {
          if (linkedStep !== "survey") goTo("survey", pendingMode);
        } else if (linkedStep !== "model" || pendingMode) {
          goTo("bot", pendingMode);
        }
      })
      .catch(() => {
        if (signal.aborted) return;
        setAccountRead(true);
        if (!linkedStep || linkedStep === "survey") goTo("bot");
      });
    return () => {
      leaving.abort();
      modelProbe.invalidate();
    };
  }, []);

  useEffect(() => {
    if (step !== "model") return;
    const request = new AbortController();
    const { signal } = request;
    void rpc.models.list(undefined, { signal }).then(
      (models) => {
        if (!signal.aborted) setCatalog(models);
      },
      () => {
        if (!signal.aborted) setCatalog("failed");
      },
    );
    return () => request.abort();
  }, [step, catalogAttempt]);

  function onboardingSearch(nextMode?: OnboardingMode): string {
    const base = catalogNext
      ? `?next=${encodeURIComponent(catalogNext)}`
      : linkedPlanSearch(currentSearch.current);
    if (!nextMode) return base;
    return base ? `${base}&mode=${nextMode}` : `?mode=${nextMode}`;
  }

  function goTo(next: "survey" | "model" | "bot", nextMode = modeRef.current) {
    modeRef.current = nextMode;
    if (next === "bot") setCreatingBot(true);
    navigate(
      {
        pathname: next === "bot" ? "/onboarding" : `/onboarding/${next}`,
        search: next === "bot" ? onboardingSearch() : onboardingSearch(nextMode),
      },
      { replace: true },
    );
  }

  async function createFirstBot() {
    if (createStartedRef.current) return;
    createStartedRef.current = true;
    setError(null);
    const activeMode = modeRef.current ?? mode;
    // The intro starts inside firstBot, before Shell reports the selected language.
    try {
      await rpc.preferences.update({ locale: getActiveUiLocale() });
    } catch (err) {
      createStartedRef.current = false;
      setError(errorText(err, t`Could not save that choice`));
      return;
    }
    try {
      // The server creates and greets Chief only in a Space that never held a chat; otherwise
      // the app shows the Space as it is.
      const { botId } = await rpc.onboarding.firstBot(
        activeMode === "first-day" ? { skipWelcome: true } : undefined,
      );
      if (activeMode === "first-day" && botId) {
        await rpc.onboarding.startFirstDay({ botId, consent: true });
      }
      navigate(
        (activeMode === "first-day" ? null : catalogNext) ?? {
          pathname: botId ? `/app/${botId}` : "/app",
          search: linkedPlanSearch(currentSearch.current),
        },
        activeMode === "first-day" && botId ? { state: { startFirstDay: botId } } : undefined,
      );
      if (interviewUser.current) clearSignupInterview(interviewUser.current);
    } catch (err) {
      createStartedRef.current = false;
      setError(errorText(err, t`Could not create your bot`));
    }
  }

  useEffect(() => {
    if (step !== "bot") return;
    void createFirstBot();
  }, [step]);

  if (!accountRead || step === "loading" || (step === "bot" && !error)) return <PageLoading />;

  const subscription = model.providerOptions.main.find(
    ({ value }) =>
      Array.isArray(catalog) &&
      catalog.some((entry) => entry.provider === value.split(":")[0] && entry.signIn) &&
      !value.endsWith(":key"),
  );
  const subscriptionName = subscription?.label
    ?.replace(/^Gói đăng ký\s+/i, "")
    .replace(/\s+subscription$/i, "")
    .trim();
  const recommendedEntry =
    model.providerOptions.main.find(({ value }) => value === "google") ??
    model.providerOptions.main.find(({ value }) => value === "openrouter");
  const recommended = recommendedEntry
    ? recommendedEntry.value === "google"
      ? {
          value: recommendedEntry.value,
          name: "Google AI Studio",
          signupUrl: "https://aistudio.google.com/apikey",
          costNote: t`Has a limited free tier to try first; pay Google only if you use more.`,
        }
      : {
          value: recommendedEntry.value,
          name: recommendedEntry.label,
          signupUrl: "https://openrouter.ai/keys",
          costNote: t`Lets you try several free models first; pay the service directly if you add credit.`,
        }
    : undefined;

  return (
    <div className="min-h-full bg-background px-6 py-12" data-rakazo-surface="onboarding">
      <AccountMenu signingOut={signingOut} onLogOut={() => void logOut()} />
      <div className="mx-auto w-full max-w-[560px]">
        {step === "survey" && surveyUser ? (
          <SignupSurvey
            userId={surveyUser}
            onDone={(nextMode) => {
              setMode(nextMode);
              modeRef.current = nextMode;
              goTo("bot", nextMode);
            }}
          />
        ) : null}
        {step === "model" && surveyUser ? (
          <div hidden={showProviders && !connected}>
            <WakeYourBot
              key={surveyUser}
              userId={surveyUser}
              connected={connected}
              subscription={subscriptionName}
              recommended={recommended}
              onSubscription={() => {
                if (subscription) model.chooseProvider(subscription.value);
                setShowProviders(true);
              }}
              onRecommended={() => {
                if (recommended) model.chooseProvider(recommended.value);
                setShowProviders(true);
              }}
              onProviders={() => setShowProviders(true)}
              onContinue={() => goTo("survey")}
            />
          </div>
        ) : null}
        {step === "model" && !connected && (!guidedEligible || showProviders) ? (
          <ModelStep
            model={model}
            fieldId={fieldId}
            onBack={guidedEligible ? () => setShowProviders(false) : undefined}
            onSkip={guidedEligible ? undefined : mode === "skip" ? () => goTo("bot") : undefined}
            catalogStatus={Array.isArray(catalog) ? (catalog.length ? "ready" : "empty") : catalog}
            retryCatalog={() => {
              setCatalog("loading");
              setCatalogAttempt((attempt) => attempt + 1);
            }}
          />
        ) : null}
        {step === "bot" ? (
          <FirstBotRetry error={error} onRetry={() => void createFirstBot()} />
        ) : null}
      </div>
    </div>
  );
}
