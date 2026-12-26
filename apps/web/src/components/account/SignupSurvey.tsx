import { Trans, useLingui } from "@lingui/react/macro";
import type { SignupSurvey as SignupSurveyAnswers, SignupSurveyRole } from "@rakazo/contracts";
import {
  SIGNUP_SURVEY_BUSINESS_URL_MAX,
  SIGNUP_SURVEY_SOURCE_MAX,
  SIGNUP_SURVEY_REASON_MAX,
  SignupSurveySchema,
  validateFirstDayUrl,
} from "@rakazo/contracts";
import {
  Button,
  Disclosure,
  Field,
  FieldError,
  FieldLabel,
  Input,
  SectionHeading,
  Textarea,
} from "@rakazo/ui-web";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";

const steps = ["role", "source"] as const;
type Step = (typeof steps)[number];
export type OnboardingMode = "first-day" | "skip";
type Draft = {
  step: Step;
  answers: SignupSurveyAnswers;
  otherSource?: boolean;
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
  onDone,
}: {
  userId: string;
  onDone: (mode: OnboardingMode) => void;
}) {
  return <WalkthroughSignupSurvey key={userId} userId={userId} onDone={onDone} />;
}

function WalkthroughSignupSurvey({
  userId,
  onDone,
}: {
  userId: string;
  onDone: (mode: OnboardingMode) => void;
}) {
  const { t } = useLingui();
  const sourceId = useId();
  const linkId = useId();
  const reasonId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [draft, setDraft] = useState(() => readDraft(userId));
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkOpen, setLinkOpen] = useState(() => Boolean(draft.answers.businessUrl));
  const { step, answers, otherSource } = draft;
  const queries = useSpaceQueries();
  const survey = useSave<{ answers: SignupSurveyAnswers; mode: OnboardingMode }>({
    save: (input, rpc) => rpc.onboarding.signupSurvey(input.answers),
    closesScreen: true,
    stale: [queries.me.queryKey(), queries.bootstrap.queryKey({ input: {} })],
    onSaved: (_, input) => onDone(input.mode),
  });
  useLayoutEffect(() => heading.current?.focus(), [step]);

  const roles = [
    ["office", t`Office work`],
    ["sales", t`Selling and helping customers`],
    ["marketing", t`Creating content`],
    ["study", t`Study and research`],
    ["personal", t`Personal and family`],
    ["technical", t`Technical work`],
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
    const raw = answers.businessUrl?.trim();
    if (raw) {
      const checked = validateFirstDayUrl(raw);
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
      className="mx-auto flex min-h-[65dvh] max-w-[440px] flex-col justify-center gap-4 py-8"
    >
      <SectionHeading as="h1" variant="heading" ref={heading} tabIndex={-1}>
        {step === "role" ? (
          <Trans>What’s taking most of your time these days?</Trans>
        ) : (
          <Trans>Where did you hear about VNBot?</Trans>
        )}
      </SectionHeading>
      {step === "role" ? (
        <>
          <div className="grid grid-cols-2 gap-2">
            {roles.map(([role, label]) => (
              <Button
                key={role}
                variant="outline"
                className="h-auto min-h-10 whitespace-normal"
                onClick={() => selectRole(role)}
              >
                {label}
              </Button>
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
          <Disclosure summary={t`Start from a link`} open={linkOpen} onOpenChange={setLinkOpen}>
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
          {linkError ? <FieldError>{linkError}</FieldError> : null}
          <Button
            variant={answers.reason?.trim() || answers.businessUrl?.trim() ? "default" : "ghost"}
            onClick={() => selectRole(answers.reason?.trim() ? "other" : "unspecified")}
          >
            {answers.reason?.trim() || answers.businessUrl?.trim() ? (
              <Trans>Continue</Trans>
            ) : (
              <Trans>Skip</Trans>
            )}
          </Button>
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            {sourceChannels.map(([source, label]) => (
              <Button
                key={source}
                variant="outline"
                disabled={survey.pending}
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
              onClick={() => update({ ...draft, step: "role" })}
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
