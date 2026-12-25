import { Trans, useLingui } from "@lingui/react/macro";
import type { SignupSurvey as SignupSurveyAnswers, SignupSurveyRole } from "@rakazo/contracts";
import { SIGNUP_SURVEY_REASON_MAX, SignupSurveySchema } from "@rakazo/contracts";
import { Button, Field, FieldLabel, Textarea } from "@rakazo/ui-web";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";

const steps = ["role", "team", "goal", "mode"] as const;
type Step = (typeof steps)[number];
export type OnboardingMode = "guide" | "explore";
type Draft = { step: Step; answers: SignupSurveyAnswers; mode?: OnboardingMode };

const initialDraft: Draft = { step: "role", answers: {} };
const draftKey = (userId: string) => `rakazo:signup-interview:${userId}`;

export function parseOnboardingMode(value: unknown): OnboardingMode | undefined {
  return value === "guide" || value === "explore" ? value : undefined;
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
  const reasonId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [draft, setDraft] = useState(() => readDraft(userId));
  const { step, answers } = draft;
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
  const teams = [
    ["1", t`I work alone`],
    ["2-10", t`I work with a small team`],
    ["11-50", t`I work at a company`],
  ] as const;
  const goals: Partial<Record<SignupSurveyRole, readonly string[]>> = {
    shop: [t`Draft answers to customer questions`, t`Make an order checklist`],
    sales: [t`Draft a message to follow up with a customer`, t`Make a customer care checklist`],
    marketing: [t`Plan a week of posts`, t`Draft a product post`],
    office: [t`Summarize meeting notes`, t`Make an expense tracking template`],
  };
  const suggestions = goals[answers.role ?? "unspecified"] ?? [
    t`Plan my week`,
    t`Draft a reply to an email`,
  ];
  const titles: Record<Step, string> = {
    role: t`Which best describes your work?`,
    team: t`How do you work?`,
    goal: t`What do you most want VNBot to help with?`,
    mode: t`How would you like to get started?`,
  };

  function update(next: Draft) {
    setDraft(next);
    try {
      localStorage.setItem(draftKey(userId), JSON.stringify(next));
    } catch {
      // Browser storage can be unavailable.
    }
  }

  function chooseMode(mode: OnboardingMode) {
    update({ step, answers, mode });
    survey.run({ answers: { ...answers, role: answers.role ?? "unspecified" }, mode });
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
      {step !== "mode" ? (
        <p className="text-label text-muted-foreground">
          <Trans>Question {question} of 3</Trans>
        </p>
      ) : null}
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
                step: "team",
                answers: {
                  ...answers,
                  role,
                  reason: answers.role === role ? answers.reason : undefined,
                },
              })
            }
          >
            {label}
          </Button>
        ))}
      {step === "team" &&
        teams.map(([teamSize, label]) => (
          <Button
            key={teamSize}
            variant="outline"
            onClick={() =>
              update({
                step: "goal",
                answers: { ...answers, teamSize },
              })
            }
          >
            {label}
          </Button>
        ))}
      {step === "goal" ? (
        <>
          {suggestions.map((reason) => (
            <Button
              key={reason}
              variant="outline"
              className="h-auto min-h-9 whitespace-normal"
              onClick={() => update({ step: "mode", answers: { ...answers, reason } })}
            >
              {reason}
            </Button>
          ))}
          <Field>
            <FieldLabel htmlFor={reasonId}>
              <Trans>Something else you want help with</Trans>
            </FieldLabel>
            <Textarea
              id={reasonId}
              value={answers.reason ?? ""}
              maxLength={SIGNUP_SURVEY_REASON_MAX}
              onChange={(event) =>
                update({ step, answers: { ...answers, reason: event.target.value } })
              }
              rows={3}
            />
          </Field>
          <Button
            disabled={!answers.reason?.trim()}
            onClick={() => update({ step: "mode", answers })}
          >
            <Trans>Continue</Trans>
          </Button>
        </>
      ) : null}
      {step === "mode" ? (
        <>
          <Button disabled={survey.pending} onClick={() => chooseMode("guide")}>
            <Trans>Guide me step by step</Trans>
          </Button>
          <Button
            data-testid="signup-explore"
            variant="outline"
            disabled={survey.pending}
            onClick={() => chooseMode("explore")}
          >
            <Trans>Explore on my own</Trans>
          </Button>
          {survey.error ? (
            <p role="alert">{errorText(survey.error, t`Could not save that choice`)}</p>
          ) : null}
        </>
      ) : null}
      <div className="flex justify-between">
        {step !== "role" ? (
          <Button
            variant="ghost"
            disabled={survey.pending}
            onClick={() => {
              const previous = steps[steps.indexOf(step) - 1];
              if (previous) update({ step: previous, answers });
            }}
          >
            <Trans>Back</Trans>
          </Button>
        ) : (
          <span />
        )}
        {step !== "mode" ? (
          <Button
            variant="ghost"
            data-testid="signup-skip"
            onClick={() => {
              if (step === "role")
                update({
                  step: "team",
                  answers: { ...answers, role: undefined, reason: undefined },
                });
              if (step === "team")
                update({ step: "goal", answers: { ...answers, teamSize: undefined } });
              if (step === "goal")
                update({ step: "mode", answers: { ...answers, reason: undefined } });
            }}
          >
            <Trans>Skip</Trans>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
