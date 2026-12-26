import { useLingui } from "@lingui/react/macro";
import { Button, FieldError } from "@rakazo/ui-web";
import { Sparkles } from "lucide-react";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { ASK_FOR_IDEAS } from "./ask-for-ideas.prompt";

export function AskForIdeas({
  target,
  threadId,
  disabled,
}: {
  target: { botId: string; sideThreadId?: string } | { groupId: string };
  threadId?: string;
  disabled: boolean;
}) {
  const { i18n, t } = useLingui();
  const queries = useSpaceQueries();
  const suggestion = useSave({
    save: (clientNonce: string, rpc) =>
      rpc.threads.send({
        ...target,
        expectedThreadId: threadId,
        text: i18n._(ASK_FOR_IDEAS),
        clientNonce,
      }),
    stale: [queries.threads.get.queryKey({ input: target })],
  });
  return (
    <div className="pointer-events-auto flex flex-col items-start gap-1 px-3 pb-2">
      <Button
        data-onboarding-target="suggest"
        variant="outline"
        size="sm"
        disabled={disabled || suggestion.pending}
        onClick={() => suggestion.run(crypto.randomUUID())}
      >
        <Sparkles aria-hidden="true" />
        {t`Suggest something for me`}
      </Button>
      {suggestion.error ? (
        <FieldError>{errorText(suggestion.error, t`Could not ask your bot for ideas`)}</FieldError>
      ) : null}
    </div>
  );
}
