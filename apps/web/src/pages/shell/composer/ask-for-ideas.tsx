import { useLingui } from "@lingui/react/macro";
import { Button, toast } from "@rakazo/ui-web";
import { Sparkles } from "lucide-react";
import { IconTooltip } from "../../../components/IconTooltip";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { ASK_FOR_GROUP_IDEAS, ASK_FOR_IDEAS } from "./ask-for-ideas.prompt";

export function AskForIdeas({
  target,
  threadId,
  disabled,
}: {
  target: { botId: string; sideThreadId?: string } | { groupId: string; mentions: [string] };
  threadId?: string;
  disabled: boolean;
}) {
  const { i18n, t } = useLingui();
  const queries = useSpaceQueries();
  const label = t`Suggest something for me`;
  const suggestion = useSave({
    save: (clientNonce: string, rpc) =>
      rpc.threads.send({
        ...target,
        expectedThreadId: threadId,
        text: i18n._("groupId" in target ? ASK_FOR_GROUP_IDEAS : ASK_FOR_IDEAS),
        clientNonce,
      }),
    stale: [queries.threads.get.queryKey({ input: target })],
    onFailed: (error) => {
      toast.error(errorText(error, t`Could not ask your bot for ideas`));
    },
  });
  return (
    <IconTooltip label={label}>
      <Button
        data-onboarding-target="suggest"
        variant="outline"
        size="touch"
        aria-label={label}
        disabled={disabled || suggestion.pending}
        onClick={() => suggestion.run(crypto.randomUUID())}
        className="pointer-events-auto mb-1 min-w-11 shrink-0 rounded-full border-border bg-background/95 px-3 text-body-sm font-medium text-foreground shadow-none backdrop-blur hover:bg-accent dark:bg-card/95 sm:gap-1.5 sm:px-3.5"
      >
        <Sparkles aria-hidden="true" className="size-4 shrink-0" />
        <span className="hidden whitespace-nowrap sm:inline">{label}</span>
      </Button>
    </IconTooltip>
  );
}
