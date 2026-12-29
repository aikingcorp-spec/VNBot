import { Trans, useLingui } from "@lingui/react/macro";
import type { MessageBlock } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import { Button, FieldError } from "@rakazo/ui-web";
import { X } from "lucide-react";
import { useState } from "react";
import { BuiCard } from "../../../components/ai/primitives";
import { OptionRow } from "../../../components/messages/OptionRow";
import { offerComposerText } from "../../../lib/composer/composer-draft";
import { useSave } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";

type ChoiceInput =
  | { optionId: string }
  | { sendOptionId: string; text: string }
  | { dismiss: true };

export function ChoiceCard({
  botId,
  messageId,
  block,
  onBotChanged,
  draftKey,
}: {
  draftKey?: string;
  botId: string;
  messageId?: string;
  block: Extract<MessageBlock, { kind: "choice" }>;
  onBotChanged: () => Promise<void>;
}) {
  const { t } = useLingui();
  const [locallyDismissed, setLocallyDismissed] = useState(false);
  const [localSentIds, setLocalSentIds] = useState<ReadonlySet<string>>(() => new Set());
  const dismissed = locallyDismissed || block.answerId === "_dismissed";
  const sentIds = new Set([...(block.sentOptionIds ?? []), ...localSentIds]);
  const answer = useSave<ChoiceInput>({
    save: (input, rpc) =>
      "sendOptionId" in input
        ? messageId
          ? rpc.threads.sendChoice({
              botId,
              messageId,
              optionId: input.sendOptionId,
            })
          : rpc.threads.send({
              botId,
              text: input.text,
              clientNonce: `first-day-action:${botId}:${input.sendOptionId}`,
            })
        : "optionId" in input
          ? rpc.onboarding.choose({ botId, optionId: input.optionId })
          : rpc.onboarding.dismissFocus({ botId }),
    // An answered card takes no second answer; click-to-send cards let each button run once.
    closesScreen: !block.sendOnClick,
    onSaved: async (_saved, input) => {
      if ("sendOptionId" in input) {
        setLocalSentIds((current) => new Set([...current, input.sendOptionId]));
        return onBotChanged();
      }
      if ("optionId" in input) return onBotChanged();
      setLocallyDismissed(true);
      void bestEffort("refresh bot after dismissing choice", onBotChanged());
    },
  });
  const pending = answer.pending;
  const error = answer.error
    ? errorText(
        answer.error,
        answer.input && "dismiss" in answer.input
          ? t`Could not dismiss`
          : t`Could not save this choice`,
      )
    : null;

  if (dismissed) return null;

  return (
    <div className="flex justify-start">
      <BuiCard className="relative w-[420px] max-w-full px-[18px] py-[14px]">
        {!block.answerId && !block.sendOnClick ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t`Dismiss`}
            disabled={pending}
            onClick={() => answer.run({ dismiss: true })}
            className="absolute end-2 top-2 text-muted-foreground"
          >
            <X size={16} strokeWidth={1.8} />
          </Button>
        ) : null}
        <div className="pe-8 text-body-lg text-foreground/90">
          <OnboardingFocusQuestion question={block.question} />
        </div>
        {block.subtitle ? (
          <div className="mt-0.5 text-body-sm text-foreground/75">{block.subtitle}</div>
        ) : null}
        <div
          className="mt-2.5 space-y-0.5 rounded-lg"
          data-onboarding-target={block.draft ? "starters" : undefined}
        >
          {block.options.map((option) => (
            <OptionRow
              key={option.id}
              letter={option.letter}
              selected={
                block.sendOnClick
                  ? sentIds.has(option.id) || undefined
                  : block.answerId
                    ? block.answerId === option.id
                    : undefined
              }
              disabled={
                block.sendOnClick
                  ? Boolean(block.answerId) || sentIds.has(option.id) || pending
                  : Boolean(block.answerId) || pending
              }
              onboardingTarget={block.draft ? "starter" : undefined}
              onClick={() => {
                if (block.sendOnClick) {
                  if (sentIds.has(option.id) || pending) return;
                  answer.run({
                    sendOptionId: option.id,
                    text: option.prompt ?? option.label,
                  });
                } else if (block.draft && draftKey) {
                  offerComposerText(draftKey, option.prompt ?? option.label);
                } else {
                  answer.run({ optionId: option.id });
                }
              }}
            >
              <OnboardingFocusOptionLabel
                id={option.id}
                label={option.label}
                question={block.question}
              />
            </OptionRow>
          ))}
        </div>
        {error ? <FieldError className="mt-2">{error}</FieldError> : null}
      </BuiCard>
    </div>
  );
}

const FOCUS_QUESTION = "What do you want me on first?";

/** First-run Chief focus card: API stores English; UI locale catalogs translate it. */
function OnboardingFocusQuestion({ question }: { question: string }) {
  if (question === FOCUS_QUESTION) {
    return <Trans>What do you want me on first?</Trans>;
  }
  return question;
}

function OnboardingFocusOptionLabel({
  id,
  label,
  question,
}: {
  id: string;
  label: string;
  question: string;
}) {
  if (question !== FOCUS_QUESTION) return label;
  switch (id) {
    case "day":
      return <Trans>Day-to-day work</Trans>;
    case "inbox":
      return <Trans>Inbox & email</Trans>;
    case "research":
      return <Trans>Research & writing</Trans>;
    case "everything":
      return <Trans>A bit of everything</Trans>;
    default:
      return label;
  }
}
