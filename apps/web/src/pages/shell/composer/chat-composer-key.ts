import type { Bot, ThreadSnapshot } from "@rakazo/contracts";
import { chatThreadKey, shownBotThreadId } from "@rakazo/core";

export function chatComposerKeys(
  inGroup: boolean,
  groupId: string | undefined,
  bot: Bot | undefined,
  snapshot: ThreadSnapshot | null,
) {
  const chatKey = inGroup ? `group:${groupId}` : `bot:${bot?.id}`;
  // Keep private and shared drafts separate when a bot moves between chats.
  const draftKey = inGroup
    ? chatKey
    : chatThreadKey(chatKey, shownBotThreadId(bot?.id, snapshot, bot?.threadId));
  return { chatKey, draftKey };
}
