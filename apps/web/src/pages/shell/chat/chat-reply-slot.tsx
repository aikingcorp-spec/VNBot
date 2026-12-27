import { replySlotReserved } from "@rakazo/core";
import { useQuery } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { chatPreferencesQuery } from "../../../lib/preferences/chat-preferences";
import { queryClient, useSpaceQueries } from "../../../lib/query/query";
import type { ChatComposerArea } from "../composer/chat-composer-area";
import { chatComposerKeys } from "../composer/chat-composer-key";
import { ChatSuggestions } from "./chat-suggestions";

type ChatReplySlotProps = Pick<
  ComponentProps<typeof ChatComposerArea>,
  | "composer"
  | "inGroup"
  | "groupId"
  | "active"
  | "activeSnapshot"
  | "meId"
  | "recordingSkill"
  | "running"
  | "voiceCall"
> & {
  paused: boolean;
  guide: (otherwise: (paused: boolean) => ReactNode) => ReactNode;
};

/** A bot question wins the slot, then the next step or guide, then suggested messages. */
export function ChatReplySlot({
  composer,
  inGroup,
  groupId,
  active,
  activeSnapshot,
  meId,
  recordingSkill,
  running,
  voiceCall,
  paused,
  guide,
}: ChatReplySlotProps) {
  const queries = useSpaceQueries();
  const accountRead = chatPreferencesQuery(queries, meId);
  const { data: me } = useQuery(accountRead);
  if (replySlotReserved(activeSnapshot)) return null;
  const { draftKey } = chatComposerKeys(inGroup, groupId, active, activeSnapshot);
  return guide((guidePaused) => (
    <ChatSuggestions
      enabled={me?.chatPreferences?.chatSuggestions === true}
      paused={Boolean(
        paused ||
          guidePaused ||
          composer.pointAsk ||
          composer.sideThreadId ||
          voiceCall?.active ||
          composer.sending ||
          composer.stopping ||
          running ||
          recordingSkill ||
          composer.activePendingAttachments.length ||
          composer.replyTarget ||
          composer.replyQuotes.length,
      )}
      snapshot={activeSnapshot}
      meId={meId}
      draftKey={draftKey}
      rpc={composer.transcriptProps.rpc}
      onDisabled={() => void queryClient.invalidateQueries({ queryKey: accountRead.queryKey })}
    />
  ));
}
