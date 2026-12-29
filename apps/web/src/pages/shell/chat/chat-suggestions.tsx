import { useLingui } from "@lingui/react/macro";
import { useChatSuggestions } from "@rakazo/chat-ui/hooks";
import type { ThreadSnapshot } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { useState, useSyncExternalStore } from "react";
import {
  composerDraftStorageKey,
  offerComposerText,
  readComposerDraft,
  subscribeComposerDraftText,
} from "../../../lib/composer/composer-draft";
import type { RpcClient } from "../../../lib/query/rpc";
import { useEventListener } from "../../../lib/use-event-listener";

export function ChatSuggestions({
  enabled,
  paused,
  snapshot,
  meId,
  rpc,
  draftKey,
  onDisabled,
}: {
  enabled: boolean;
  paused: boolean;
  snapshot: ThreadSnapshot | null;
  meId?: string;
  rpc: RpcClient;
  draftKey: string;
  onDisabled: () => void;
}) {
  const { t } = useLingui();
  const [focused, setFocused] = useState(watchingChat);
  useEventListener(window, "focus", () => setFocused(watchingChat()));
  useEventListener(window, "blur", () => setFocused(false));
  useEventListener(document, "visibilitychange", () => setFocused(watchingChat()));
  const [, reviseDraft] = useState(0);
  useEventListener(window, "storage", (event) => {
    if (event.key === composerDraftStorageKey(draftKey) || event.key === null) {
      reviseDraft((revision) => revision + 1);
    }
  });
  const draft = useSyncExternalStore(
    (changed) => subscribeComposerDraftText(draftKey, changed),
    () => readComposerDraft(draftKey),
    () => "",
  );
  const { suggestions, choose } = useChatSuggestions({
    enabled,
    paused: paused || Boolean(draft),
    foreground: focused,
    snapshot,
    meId,
    canRequest: () => watchingChat() && !readComposerDraft(draftKey),
    get: (input, signal) => rpc.chatSuggestions.get(input, { signal }),
    feedback: (input) => rpc.chatSuggestions.feedback(input),
    onDisabled,
  });
  if (!suggestions) return null;
  return (
    <fieldset
      aria-label={t`Suggested next messages`}
      className="flex min-w-0 flex-wrap gap-2 px-3 pb-2 md:px-[max(1.5rem,calc((100%_-_60rem)/2))]"
    >
      {suggestions.map((suggestion) => (
        <Button
          key={suggestion}
          type="button"
          variant="outline"
          size="sm"
          className="h-auto min-h-9 max-w-full whitespace-normal py-1 rounded-full text-left"
          onClick={() => {
            if (readComposerDraft(draftKey)) return;
            offerComposerText(draftKey, suggestion);
            choose();
          }}
        >
          {suggestion}
        </Button>
      ))}
    </fieldset>
  );
}

function watchingChat() {
  return document.visibilityState === "visible" && document.hasFocus();
}
