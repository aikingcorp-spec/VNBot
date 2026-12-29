import type { Actor, CustomerChat } from "@rakazo/contracts";
import { visibleBotWhere } from "../bots/bot-access.js";
import type { Prisma, PrismaClient } from "../database/client.js";
import { withNewestThreadMessages } from "../threads/preview-messages.js";
import { previewFromBlocks } from "../threads/thread-listing.js";
import { readStateFor, unreadFor } from "../threads/thread-reads.js";

const LIST_SIZE = 200;

/**
 * Chats that customers started with the shop. They belong to the person who connected the
 * account, whatever anyone's role in the Space.
 */
export const customerChatWhere = (actor: Actor) =>
  ({
    spaceId: actor.spaceId,
    userId: actor.userId,
    channelPaused: { not: null },
    thread: { isNot: null },
    bot: { archivedAt: null, AND: [visibleBotWhere(actor.userId, false)] },
  }) satisfies Prisma.ExternalConversationWhereInput;

export async function listCustomerChats(
  prisma: PrismaClient,
  actor: Actor,
  id?: string,
): Promise<CustomerChat[]> {
  const rows = await prisma.externalConversation.findMany({
    where: { ...customerChatWhere(actor), ...(id && { id }) },
    select: {
      id: true,
      provider: true,
      displayName: true,
      participantNames: true,
      channelPaused: true,
      updatedAt: true,
      botId: true,
      bot: { select: { name: true } },
      thread: { select: { id: true, reads: readStateFor(actor.userId) } },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    take: LIST_SIZE,
  });
  return (await withNewestThreadMessages(prisma, rows, 1)).flatMap((row) =>
    row.thread
      ? {
          id: row.id,
          provider: row.provider,
          name: row.displayName ?? row.participantNames[0] ?? "",
          botId: row.botId,
          botName: row.bot.name,
          preview: previewFromBlocks(row.thread.messages[0]?.blocks),
          unread: unreadFor(row.thread),
          paused: Boolean(row.channelPaused),
          updatedAt: row.updatedAt.toISOString(),
        }
      : [],
  );
}
