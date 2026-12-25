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
  const [mode, setMode] = useState<OnboardingMode | undefined>(urlMode);
  const interviewUser = useRef<string | undefined>(undefined);
  const step = creatingBot
    ? "bot"
    : linkedStep === "survey" && !surveyUser
      ? "loading"
      : (linkedStep ?? "loading");
  const [needsModel, setNeedsModel] = useState(false);
  const [billingEnabled, setBillingEnabled] = useState(false);
  const [catalog, setCatalog] = useState<ModelCatalogEntry[] | "loading" | "failed">("loading");
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const model = useOnboardingModel({
    catalog: Array.isArray(catalog) ? catalog : [],
    billingEnabled,
    onConnected: () => goTo("bot"),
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
        setNeedsModel(me.needsModel);
        interviewUser.current = me.userId;
        const pendingMode = urlMode ?? (me.userId ? pendingOnboardingMode(me.userId) : undefined);
        setMode(pendingMode);
        if (me.needsGuidedOnboarding) {
          setSurveyUser(me.userId);
          if (linkedStep !== "survey") goTo("survey", pendingMode);
        } else if (!linkedStep || linkedStep === "survey") {
          goTo(me.needsModel && pendingMode !== "guide" ? "model" : "bot", pendingMode);
        }
      })
      .catch(() => {
        if (signal.aborted) return;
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

  function goTo(next: "survey" | "model" | "bot", nextMode = mode) {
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
      const { botId } = await rpc.onboarding.firstBot();
      navigate(
        (mode === "guide" ? null : catalogNext) ?? {
          pathname: botId ? `/app/${botId}` : "/app",
          search: linkedPlanSearch(currentSearch.current),
        },
        mode === "guide" && botId ? { state: { startOnboardingGuide: botId } } : undefined,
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

  if (step === "loading" || (step === "bot" && !error)) return <PageLoading />;

  return (
    <div className="min-h-full bg-background px-6 py-12" data-rakazo-surface="onboarding">
      <AccountMenu signingOut={signingOut} onLogOut={() => void logOut()} />
      <div className="mx-auto w-full max-w-[560px]">
        {step === "survey" && surveyUser ? (
          <SignupSurvey
            userId={surveyUser}
            onDone={(nextMode) => {
              setMode(nextMode);
              goTo(nextMode === "explore" && needsModel ? "model" : "bot", nextMode);
            }}
          />
        ) : null}
        {step === "model" ? (
          <ModelStep
            model={model}
            fieldId={fieldId}
            onSkip={mode === "explore" ? () => goTo("bot") : undefined}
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
