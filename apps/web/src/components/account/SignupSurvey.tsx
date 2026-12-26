import { Trans, useLingui } from "@lingui/react/macro";
import type { SignupSurvey as SignupSurveyAnswers, SignupSurveyRole } from "@rakazo/contracts";
import {
  SIGNUP_SURVEY_BUSINESS_URL_MAX,
  SIGNUP_SURVEY_REASON_MAX,
  SIGNUP_SURVEY_SOURCE_MAX,
  SignupSurveySchema,
  validateFirstDayUrl,
} from "@rakazo/contracts";
import {
  BotAvatar,
  Button,
  Disclosure,
  Field,
  FieldError,
  FieldLabel,
  Input,
  SectionHeading,
  Textarea,
} from "@rakazo/ui-web";
import { FileText, GraduationCap, Home, PenLine, ShoppingBag, Wrench } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { FIRST_BOT_ONBOARDING_COLOR } from "../../pages/onboarding/wake-your-bot";

const steps = ["role", "source"] as const;
type Step = (typeof steps)[number];
export type OnboardingMode = "first-day" | "skip";
type Draft = {
  step: Step;
  answers: SignupSurveyAnswers;
  otherSource?: boolean;
  linkOpen?: boolean;
  mode?: OnboardingMode;
};

const initialDraft: Draft = { step: "role", answers: {} };
const draftKey = (userId: string) => `rakazo:signup-interview:${userId}`;

export function parseOnboardingMode(value: unknown): OnboardingMode | undefined {
  return value === "first-day" || value === "skip" ? value : undefined;
}

function readDraft(userId: string): Draft {
  try {
    const value = JSON.parse(
      localStorage.getItem(draftKey(userId)) ?? sessionStorage.getItem(draftKey(userId)) ?? "null",
    );
    const answers = SignupSurveySchema.safeParse(value?.answers);
    if (answers.success && (steps.includes(value.step) || value.step === "link")) {
      return {
        step: value.step === "link" ? "source" : value.step,
        answers: answers.data,
        otherSource: Boolean(value.otherSource),
        linkOpen:
          value.linkOpen === true ||
          (value.linkOpen === undefined && Boolean(answers.data.businessUrl)),
        mode: parseOnboardingMode(value.mode),
      };
    }
  } catch {
    // The interview also works when browser storage is unavailable.
  }
  return initialDraft;
}

export function pendingOnboardingMode(userId: string): OnboardingMode | undefined {
  return readDraft(userId).mode;
}

export function clearSignupInterview(userId: string) {
  try {
    localStorage.removeItem(draftKey(userId));
    sessionStorage.removeItem(draftKey(userId));
  } catch {
    // Browser storage can be unavailable.
  }
}

export function SignupSurvey({
  userId,
  canResearch,
  onDone,
}: {
  userId: string;
  canResearch: boolean;
  onDone: (mode: OnboardingMode) => void;
}) {
  return (
    <WalkthroughSignupSurvey
      key={userId}
      userId={userId}
      canResearch={canResearch}
      onDone={onDone}
    />
  );
}

function WalkthroughSignupSurvey({
  userId,
  canResearch,
  onDone,
}: {
  userId: string;
  canResearch: boolean;
  onDone: (mode: OnboardingMode) => void;
}) {
  const { t } = useLingui();
  const sourceId = useId();
  const linkId = useId();
  const reasonId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const avatarWrap = useRef<HTMLDivElement>(null);
  const [lookIndex, setLookIndex] = useState<number | null>(null);
  const [draft, setDraft] = useState(() => {
    const saved = readDraft(userId);
    return canResearch
      ? saved
      : { ...saved, answers: { ...saved.answers, businessUrl: undefined } };
  });
  const [linkError, setLinkError] = useState<string | null>(null);
  const linkOpen = canResearch && Boolean(draft.linkOpen);
  const { step, answers, otherSource } = draft;
  const link = linkOpen ? answers.businessUrl?.trim() : undefined;
  const hasCustomInput = Boolean(answers.reason?.trim() || link);
  const queries = useSpaceQueries();
  const survey = useSave<{ answers: SignupSurveyAnswers; mode: OnboardingMode }>({
    save: (input, rpc) => rpc.onboarding.signupSurvey(input.answers),
    closesScreen: true,
    stale: [queries.me.queryKey(), queries.bootstrap.queryKey({ input: {} })],
    onSaved: (_, input) => onDone(input.mode),
  });
  useLayoutEffect(() => heading.current?.focus({ preventScroll: true }), [step]);

  // Turn the bot's eyes toward the card currently hovered, focused or touched.
  useEffect(() => {
    const el = avatarWrap.current;
    if (!el) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const eyes = el.querySelector<SVGElement>('[data-avatar-gaze="eyes"]');
    const head = el.querySelector<SVGElement>('[data-avatar-gaze="head"]');
    if (reduced || lookIndex === null) {
      if (eyes) eyes.style.transform = "";
      if (head) head.style.transform = "";
      return;
    }
    const col = lookIndex % 2 === 0 ? -1 : 1;
    const row = Math.floor(lookIndex / 2);
    if (eyes) eyes.style.transform = `translate(${col * 11}px, ${4 + row * 4}px)`;
    if (head) head.style.transform = `translate(${col * 4}px, ${1 + row * 1.5}px)`;
  }, [lookIndex]);

  const roles = [
    {
      role: "office",
      label: t`Office work`,
      example: t`meeting summaries, draft emails`,
      Icon: FileText,
    },
    {
      role: "sales",
      label: t`Selling and helping customers`,
      example: t`price replies, order notes`,
      Icon: ShoppingBag,
    },
    {
      role: "marketing",
      label: t`Creating content`,
      example: t`weekly posts, photo ideas`,
      Icon: PenLine,
    },
    {
      role: "study",
      label: t`Study and research`,
      example: t`study plans, comparing sources`,
      Icon: GraduationCap,
    },
    {
      role: "personal",
      label: t`Personal and family`,
      example: t`weekly meal plan, outing schedule`,
      Icon: Home,
    },
    {
      role: "technical",
      label: t`Technical work`,
      example: t`error explanations, test checklists`,
      Icon: Wrench,
    },
  ] as const;

  const sourceChannels = [
    ["Facebook", "Facebook"],
    ["Zalo", "Zalo"],
    ["TikTok", "TikTok"],
    ["YouTube", "YouTube"],
    ["Google", "Google"],
    ["Bạn bè giới thiệu", t`Referred by a friend`],
  ] as const;

  function update(next: Draft) {
    setDraft(next);
    try {
      localStorage.setItem(draftKey(userId), JSON.stringify(next));
    } catch {
      // Browser storage can be unavailable.
    }
  }

  function selectRole(role: SignupSurveyRole) {
    if (link) {
      const checked = validateFirstDayUrl(link);
      if (!checked.ok) {
        setLinkError(t`Enter a public link that starts with http:// or https://.`);
        return;
      }
      update({ ...draft, step: "source", answers: { ...answers, role, businessUrl: checked.url } });
      return;
    }
    update({ ...draft, step: "source", answers: { ...answers, role, businessUrl: undefined } });
  }

  function submit(source?: string) {
    const mode = answers.businessUrl ? "first-day" : "skip";
    const next = {
      role: answers.role ?? "unspecified",
      reason: answers.reason?.trim() || undefined,
      source: source?.trim() || undefined,
      businessUrl: answers.businessUrl,
    } satisfies SignupSurveyAnswers;
    update({ ...draft, answers: next, mode });
    survey.run({ answers: next, mode });
  }

  return (
    <section
      data-testid="signup-interview"
      className="mx-auto flex min-h-[70dvh] max-w-[520px] flex-col justify-center gap-4 py-6"
    >
      <div ref={avatarWrap} className="mx-auto mb-1">
        <BotAvatar
          identity="chief"
          avatarSet="vnbot"
          color={FIRST_BOT_ONBOARDING_COLOR}
          size={84}
          activity="idle"
        />
      </div>
      <SectionHeading
        as="h1"
        variant="heading"
        ref={heading}
        tabIndex={-1}
        className="text-center outline-none"
      >
        {step === "role" ? (
          <Trans>What’s taking most of your time these days?</Trans>
        ) : (
          <Trans>Where did you hear about VNBot?</Trans>
        )}
      </SectionHeading>
      {step === "role" ? (
        <>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {roles.map(({ role, label, example, Icon }, index) => (
              <button
                key={role}
                type="button"
                onPointerEnter={() => setLookIndex(index)}
                onPointerLeave={() => setLookIndex(null)}
                onFocus={() => setLookIndex(index)}
                onBlur={() => setLookIndex(null)}
                onTouchStart={() => setLookIndex(index)}
                onClick={() => selectRole(role)}
                className="group flex items-start gap-3 rounded-2xl border border-border bg-card p-3 text-left transition-colors hover:border-foreground/30 hover:bg-accent/50 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span
                  aria-hidden="true"
                  className="grid size-9 shrink-0 place-items-center rounded-xl border border-border/60 bg-background text-foreground/80 transition-colors group-hover:border-primary/30 group-hover:bg-primary/15 group-hover:text-primary group-focus-visible:border-primary/30 group-focus-visible:bg-primary/15 group-focus-visible:text-primary"
                >
                  <Icon className="size-4" strokeWidth={1.85} />
                </span>
                <span className="min-w-0">
                  <span className="block text-body font-medium text-foreground">{label}</span>
                  <span className="mt-0.5 block text-body-sm text-muted-foreground">{example}</span>
                </span>
              </button>
            ))}
          </div>
          <Field>
            <FieldLabel htmlFor={reasonId}>
              <Trans>Or tell your bot in your own words</Trans>
            </FieldLabel>
            <Textarea
              id={reasonId}
              rows={2}
              value={answers.reason ?? ""}
              maxLength={SIGNUP_SURVEY_REASON_MAX}
              onChange={(event) =>
                update({ ...draft, answers: { ...answers, reason: event.target.value } })
              }
            />
          </Field>
          {canResearch ? (
            <Disclosure
              summary={t`Start from a link`}
              open={linkOpen}
              onOpenChange={(open) => {
                setLinkError(null);
                update({ ...draft, linkOpen: open, mode: undefined });
              }}
            >
              <Field>
                <FieldLabel htmlFor={linkId}>
                  <Trans>Public link to a site, shop or profile</Trans>
                </FieldLabel>
                <Input
                  id={linkId}
                  type="url"
                  inputMode="url"
                  value={answers.businessUrl ?? ""}
                  maxLength={SIGNUP_SURVEY_BUSINESS_URL_MAX}
                  onChange={(event) => {
                    setLinkError(null);
                    update({ ...draft, answers: { ...answers, businessUrl: event.target.value } });
                  }}
                />
              </Field>
              <p className="mt-2 text-body-sm text-muted-foreground">
                <Trans>
                  Your bot uses your AI account to read the link and asks you to confirm what it
                  finds.
                </Trans>
              </p>
            </Disclosure>
          ) : null}
          {linkError ? <FieldError>{linkError}</FieldError> : null}
          <Button
            variant={hasCustomInput ? "default" : "ghost"}
            onClick={() => selectRole(answers.reason?.trim() ? "other" : "unspecified")}
          >
            {hasCustomInput ? <Trans>Continue</Trans> : <Trans>Skip</Trans>}
          </Button>
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2.5">
            {sourceChannels.map(([source, label], index) => (
              <Button
                key={source}
                variant="outline"
                disabled={survey.pending}
                onPointerEnter={() => setLookIndex(index)}
                onPointerLeave={() => setLookIndex(null)}
                onFocus={() => setLookIndex(index)}
                onBlur={() => setLookIndex(null)}
                onClick={() => submit(source)}
              >
                {label}
              </Button>
            ))}
          </div>
          {otherSource ? (
            <>
              <Field>
                <FieldLabel htmlFor={sourceId}>
                  <Trans>Tell us where you heard about VNBot</Trans>
                </FieldLabel>
                <Input
                  id={sourceId}
                  value={answers.source ?? ""}
                  maxLength={SIGNUP_SURVEY_SOURCE_MAX}
                  onChange={(event) =>
                    update({ ...draft, answers: { ...answers, source: event.target.value } })
                  }
                />
              </Field>
              <Button
                disabled={survey.pending || !answers.source?.trim()}
                onClick={() => submit(answers.source)}
              >
                <Trans>Continue</Trans>
              </Button>
            </>
          ) : (
            <Button
              variant="outline"
              disabled={survey.pending}
              onClick={() =>
                update({ ...draft, otherSource: true, answers: { ...answers, source: undefined } })
              }
            >
              <Trans>Something else</Trans>
            </Button>
          )}
          {survey.error ? (
            <FieldError>{errorText(survey.error, t`Could not save that choice`)}</FieldError>
          ) : null}
          <div className="flex justify-between">
            <Button
              variant="ghost"
              disabled={survey.pending}
              onClick={() => update({ ...draft, step: "role", mode: undefined })}
            >
              <Trans>Back</Trans>
            </Button>
            <Button variant="ghost" disabled={survey.pending} onClick={() => submit()}>
              <Trans>Skip</Trans>
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
