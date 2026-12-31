import { bestEffort } from "@rakazo/logging/best-effort";
import type { RefObject } from "react";
import { useEffect, useRef } from "react";
import { scheduleFocusPrompt } from "../../../lib/composer/focus-prompt";
import type { RpcClient } from "../../../lib/query/rpc";
import { takeFocusPrompt } from "../bots/create-bot-in-space";
export function useFocusPrompt({
  rpc,
  activeId,
  activeBotId,
  sendingThreadsRef,
  stoppingThreadsRef,
}: {
  rpc: RpcClient;
  activeId: string | undefined;
  activeBotId: RefObject<string | undefined>;
  sendingThreadsRef: RefObject<ReadonlyMap<string, readonly string[]>>;
  stoppingThreadsRef: RefObject<ReadonlySet<string>>;
}) {
  const focusPromptAbortRef = useRef<AbortController | null>(null);
  const focusPromptBotIdRef = useRef<string | null>(null);
  function cancelFocusPrompt() {
    focusPromptAbortRef.current?.abort();
    focusPromptAbortRef.current = null;
    focusPromptBotIdRef.current = null;
  }

  /** Starts a new bot's onboarding, then offers its focus card unless the user engages first. */
  async function startFocusPrompt(botId: string) {
    // Register cancellation before awaiting start so leaving the bot during
    // startup cannot miss the abort and still schedule a late focus card.
    cancelFocusPrompt();
    const controller = new AbortController();
    focusPromptAbortRef.current = controller;
    focusPromptBotIdRef.current = botId;
    const started = await bestEffort("start bot onboarding", rpc.onboarding.start({ botId }));
    if (!started || controller.signal.aborted || focusPromptBotIdRef.current !== botId) {
      if (focusPromptAbortRef.current === controller) {
        focusPromptAbortRef.current = null;
        focusPromptBotIdRef.current = null;
      }
      return;
    }
    void scheduleFocusPrompt({
      immediate: started.firstBot,
      signal: controller.signal,
      shouldSkip: () =>
        sendingThreadsRef.current.has(botId) || stoppingThreadsRef.current.has(botId),
      prompt: async () => {
        if (focusPromptBotIdRef.current !== botId || activeBotId.current !== botId) return;
        await bestEffort("prompt bot focus", rpc.onboarding.promptFocus({ botId }));
      },
    }).finally(() => {
      if (focusPromptAbortRef.current === controller) {
        focusPromptAbortRef.current = null;
        focusPromptBotIdRef.current = null;
      }
    });
  }

  useEffect(() => {
    if (focusPromptBotIdRef.current && focusPromptBotIdRef.current !== activeId) {
      cancelFocusPrompt();
    }
  }, [activeId]);

  useEffect(() => {
    if (activeId && takeFocusPrompt(activeId)) void startFocusPrompt(activeId);
  }, [activeId]);

  useEffect(() => () => cancelFocusPrompt(), []);

  return { startFocusPrompt, focusPromptBotIdRef, cancelFocusPrompt };
}
