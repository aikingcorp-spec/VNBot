import type { RpcInput } from "@rakazo/contracts";
import type { LiveThreadSnapshot } from "@rakazo/core";
import { suggestionTarget } from "@rakazo/core";
import { useEffect, useEffectEvent, useRef, useState } from "react";

type Feedback = RpcInput<"chatSuggestions/feedback">;
type Reply = Omit<Feedback, "used">;

export function useChatSuggestions({
  enabled,
  paused,
  foreground,
  snapshot,
  meId,
  canRequest,
  get,
  feedback,
  onDisabled,
}: {
  enabled: boolean;
  paused: boolean;
  foreground: boolean;
  snapshot: LiveThreadSnapshot | null;
  meId?: string;
  canRequest: () => boolean;
  get: (input: RpcInput<"chatSuggestions/get">, signal: AbortSignal) => Promise<string[]>;
  feedback: (input: Feedback) => Promise<{ disabled: boolean }>;
  onDisabled: () => void;
}) {
  const target = enabled ? suggestionTarget(snapshot, meId) : undefined;
  const threadId = target?.threadId;
  const messageId = target?.messageId;
  const botId = target?.botId;
  const groupId = target?.groupId;
  const allowed = !paused && foreground && Boolean(threadId && messageId);
  const [result, setResult] = useState<{ messageId: string; suggestions: string[] }>();
  const attempted = useRef<string | undefined>(undefined);
  const displayed = useRef<Reply | undefined>(undefined);
  const request = useEffectEvent(
    (input: RpcInput<"chatSuggestions/get">, controller: AbortController) => {
      if (controller.signal.aborted || !canRequest()) return;
      attempted.current = input.messageId;
      void get(input, controller.signal).then(
        (suggestions) => {
          if (!controller.signal.aborted && suggestions.length) {
            setResult({ messageId: input.messageId, suggestions });
          }
        },
        () => {},
      );
    },
  );

  useEffect(() => {
    if (!allowed || !threadId || !messageId || attempted.current === messageId) return;
    const controller = new AbortController();
    // A view that disappears before dispatch leaves this reply available to the visible client.
    queueMicrotask(() => request({ threadId, messageId, botId, groupId }, controller));
    return () => controller.abort();
  }, [allowed, threadId, messageId, botId, groupId]);

  const suggestions =
    !paused && result && result.messageId === messageId ? result.suggestions : undefined;
  const sendFeedback = (reply: Reply, used: boolean) => {
    void feedback({ ...reply, used }).then(
      ({ disabled }) => {
        if (disabled) onDisabled();
      },
      () => {},
    );
  };
  const noteIgnored = useEffectEvent(() => {
    const reply = displayed.current;
    displayed.current = undefined;
    if (enabled && reply) sendFeedback(reply, false);
  });
  const latestMessageId = snapshot?.messages.at(-1)?.id;
  useEffect(() => {
    if (displayed.current && displayed.current.messageId !== latestMessageId) noteIgnored();
  }, [latestMessageId]);
  useEffect(() => () => noteIgnored(), []);
  useEffect(() => {
    if (foreground && suggestions && threadId && messageId)
      displayed.current = { threadId, messageId };
  }, [foreground, suggestions, threadId, messageId]);

  return {
    suggestions,
    choose: () => {
      if (!threadId || !messageId) return;
      displayed.current = undefined;
      setResult(undefined);
      sendFeedback({ threadId, messageId }, true);
    },
  };
}
