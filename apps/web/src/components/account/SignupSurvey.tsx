import { Trans, useLingui } from "@lingui/react/macro";
import type { SignupSurvey as SignupSurveyAnswers } from "@rakazo/contracts";
import {
  SIGNUP_SURVEY_BUSINESS_NOTE_MAX,
  SIGNUP_SURVEY_BUSINESS_URL_MAX,
  SIGNUP_SURVEY_SOURCE_MAX,
  SignupSurveySchema,
  validateFirstDayUrl,
} from "@rakazo/contracts";
import { Button, Field, FieldLabel, Input, Textarea } from "@rakazo/ui-web";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";

const steps = ["role", "source", "link"] as const;
type Step = (typeof steps)[number];
export type OnboardingMode = "first-day" | "skip";
type Draft = {
  step: Step;
  answers: SignupSurveyAnswers;
  otherSource?: boolean;
  noLink?: boolean;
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
    if (answers.success && steps.includes(value.step)) {
      return {
        step: value.step,
        answers: answers.data,
        otherSource: Boolean(value.otherSource),
        noLink: Boolean(value.noLink),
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
  const noteId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [draft, setDraft] = useState(() => readDraft(userId));
  const [linkError, setLinkError] = useState<string | null>(null);
  const { step, answers, otherSource = false, noLink = false } = draft;
  const question = steps.indexOf(step) + 1;
  const queries = useSpaceQueries();
  const survey = useSave<{ answers: SignupSurveyAnswers; mode: OnboardingMode }>({
    save: (input, rpc) => rpc.onboarding.signupSurvey(input.answers),
    closesScreen: true,
    stale: [queries.me.queryKey(), queries.bootstrap.queryKey({ input: {} })],
    onSaved: (_, input) => onDone(input.mode),
  });

  useLayoutEffect(() => heading.current?.focus(), [step]);

  const roles = [
    ["shop", t`Shop owner`],
    ["sales", t`Sales or customer care`],
    ["marketing", t`Marketing or content`],
    ["office", t`Office work or accounting`],
    ["other", t`Something else`],
  ] as const;

  const sourceChannels = [
    ["Facebook", "Facebook"],
    ["Zalo", "Zalo"],
    ["TikTok", "TikTok"],
    ["YouTube", "YouTube"],
    ["Google", "Google"],
    ["Bạn bè giới thiệu", t`Referred by a friend`],
  ] as const;

  const titles: Record<Step, string> = {
    role: t`What would you like VNBot to help with?`,
    source: t`Where did you hear about VNBot?`,
    link: t`Share a link to your shop or company.`,
  };

  function urlErrorMessage(code: "invalid" | "protocol" | "private" | "too_long"): string {
    switch (code) {
      case "protocol":
        return t`The link must start with http:// or https://.`;
      case "private":
        return t`That link points to a private address. Please enter a public internet link.`;
      case "too_long":
        return t`That link is too long. Please paste a shorter link.`;
      default:
        return t`That link doesn't look right. Please check it (for example: https://example.com).`;
    }
  }

  function update(next: Draft) {
    setDraft(next);
    try {
      localStorage.setItem(draftKey(userId), JSON.stringify(next));
    } catch {
      // Browser storage can be unavailable.
    }
  }

  function submitSkip() {
    setLinkError(null);
    update({ step, answers, otherSource, noLink, mode: "skip" });
    survey.run({
      answers: {
        role: answers.role ?? "unspecified",
        ...(answers.source?.trim() ? { source: answers.source.trim() } : {}),
      },
      mode: "skip",
    });
  }

  function submitFirstDay() {
    setLinkError(null);
    const trimmedUrl = answers.businessUrl?.trim() ?? "";
    const trimmedNote = answers.businessNote?.trim() ?? "";
    if (!noLink) {
      const checked = validateFirstDayUrl(trimmedUrl);
      if (!checked.ok) {
        setLinkError(urlErrorMessage(checked.code));
        return;
      }
      update({
        step,
        answers: { ...answers, businessUrl: checked.url, businessNote: undefined },
        otherSource,
        noLink: false,
        mode: "first-day",
      });
      survey.run({
        answers: {
          role: answers.role ?? "unspecified",
          ...(answers.source?.trim() ? { source: answers.source.trim() } : {}),
          businessUrl: checked.url,
        },
        mode: "first-day",
      });
      return;
    }
    if (!trimmedNote) {
      setLinkError(t`Tell us briefly what your business does so Chief can get started.`);
      return;
    }
    update({
      step,
      answers: { ...answers, businessUrl: undefined, businessNote: trimmedNote },
      otherSource,
      noLink: true,
      mode: "first-day",
    });
    survey.run({
      answers: {
        role: answers.role ?? "unspecified",
        ...(answers.source?.trim() ? { source: answers.source.trim() } : {}),
        businessNote: trimmedNote,
      },
      mode: "first-day",
    });
  }

  return (
    <div
      data-testid="signup-interview"
      className="mx-auto flex min-h-[70dvh] max-w-[440px] flex-col justify-center gap-5 py-8"
    >
      {step === "role" ? (
        <p className="text-body text-muted-foreground">
          <Trans>
            Welcome to VNBot! These questions take under a minute and you can skip any of them.
          </Trans>
        </p>
      ) : null}
      <p className="text-label text-muted-foreground">
        <Trans>Question {question} of 3</Trans>
      </p>
      <h1 ref={heading} tabIndex={-1} className="text-heading1 font-semibold outline-none">
        {titles[step]}
      </h1>
      {step === "role" &&
        roles.map(([role, label]) => (
          <Button
            key={role}
            variant="outline"
            onClick={() =>
              update({
                step: "source",
                otherSource,
                noLink,
                answers: { ...answers, role },
              })
            }
          >
            {label}
          </Button>
        ))}
      {step === "source" ? (
        <>
          {sourceChannels.map(([value, label]) => (
            <Button
              key={value}
              variant={answers.source === value && !otherSource ? "secondary" : "outline"}
              onClick={() =>
                update({
                  step: "link",
                  otherSource: false,
                  noLink,
                  answers: { ...answers, source: value },
                })
              }
            >
              {label}
            </Button>
          ))}
          <Button
            variant={otherSource ? "secondary" : "outline"}
            onClick={() =>
              update({
                step,
                otherSource: true,
                noLink,
                answers: {
                  ...answers,
                  source: sourceChannels.some(([value]) => value === answers.source)
                    ? ""
                    : (answers.source ?? ""),
                },
              })
            }
          >
            <Trans>Other</Trans>
          </Button>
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
                    update({
                      step,
                      otherSource: true,
                      noLink,
                      answers: { ...answers, source: event.target.value },
                    })
                  }
                />
              </Field>
              <Button
                disabled={!answers.source?.trim()}
                onClick={() =>
                  update({
                    step: "link",
                    otherSource: true,
                    noLink,
                    answers: { ...answers, source: answers.source?.trim() },
                  })
                }
              >
                <Trans>Continue</Trans>
              </Button>
            </>
          ) : null}
        </>
      ) : null}
      {step === "link" ? (
        <>
          {!noLink ? (
            <Field>
              <FieldLabel htmlFor={linkId}>
                <Trans>Website, Facebook, Google Maps, Shopee, or TikTok link</Trans>
              </FieldLabel>
              <Input
                id={linkId}
                type="url"
                inputMode="url"
                placeholder="https://..."
                value={answers.businessUrl ?? ""}
                maxLength={SIGNUP_SURVEY_BUSINESS_URL_MAX}
                onChange={(event) => {
                  setLinkError(null);
                  update({
                    step,
                    otherSource,
                    noLink: false,
                    answers: { ...answers, businessUrl: event.target.value },
                  });
                }}
              />
            </Field>
          ) : (
            <Field>
              <FieldLabel htmlFor={noteId}>
                <Trans>Tell us briefly what you do</Trans>
              </FieldLabel>
              <Textarea
                id={noteId}
                rows={4}
                value={answers.businessNote ?? ""}
                maxLength={SIGNUP_SURVEY_BUSINESS_NOTE_MAX}
                onChange={(event) => {
                  setLinkError(null);
                  update({
                    step,
                    otherSource,
                    noLink: true,
                    answers: { ...answers, businessNote: event.target.value },
                  });
                }}
              />
            </Field>
          )}
          <p className="text-body-sm text-muted-foreground">
            <Trans>
              Chief only views public information, uses your AI account, and takes about 8 minutes.
            </Trans>
          </p>
          {linkError ? (
            <p role="alert" className="text-body-sm text-destructive">
              {linkError}
            </p>
          ) : null}
          {survey.error ? (
            <p role="alert" className="text-body-sm text-destructive">
              {errorText(survey.error, t`Could not save that choice`)}
            </p>
          ) : null}
          <Button data-testid="first-day-start" disabled={survey.pending} onClick={submitFirstDay}>
            <Trans>Let Chief look around</Trans>
          </Button>
          <Button
            variant="outline"
            data-testid="first-day-no-link"
            disabled={survey.pending}
            onClick={() => {
              setLinkError(null);
              update({
                step,
                otherSource,
                noLink: !noLink,
                answers,
              });
            }}
          >
            {noLink ? <Trans>I have a link</Trans> : <Trans>I don't have a link yet</Trans>}
          </Button>
        </>
      ) : null}
      <div className="flex justify-between">
        {step !== "role" ? (
          <Button
            variant="ghost"
            disabled={survey.pending}
            onClick={() => {
              setLinkError(null);
              const previous = steps[steps.indexOf(step) - 1];
              if (previous) update({ step: previous, otherSource, noLink, answers });
            }}
          >
            <Trans>Back</Trans>
          </Button>
        ) : (
          <span />
        )}
        {step !== "link" ? (
          <Button
            variant="ghost"
            data-testid="signup-skip"
            onClick={() => {
              if (step === "role")
                update({
                  step: "source",
                  otherSource,
                  noLink,
                  answers: { ...answers, role: undefined },
                });
              if (step === "source")
                update({
                  step: "link",
                  otherSource: false,
                  noLink,
                  answers: { ...answers, source: undefined },
                });
            }}
          >
            <Trans>Skip</Trans>
          </Button>
        ) : (
          <Button
            variant="ghost"
            data-testid="first-day-skip"
            disabled={survey.pending}
            onClick={submitSkip}
          >
            <Trans>Later</Trans>
          </Button>
        )}
      </div>
    </div>
  );
}
