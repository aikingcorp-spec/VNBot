import type { Actor, CustomerChat } from "@rakazo/contracts";
import { visibleBotWhere } from "../bots/bot-access.js";
import type { Prisma, PrismaClient } from "../database/client.js";
import { withNewestThreadMessages } from "../threads/preview-messages.js";
import { previewFromBlocks } from "../threads/thread-listing.js";
import { readStateFor, unreadFor } from "../threads/thread-reads.js";
import { customerNotes } from "./customer-care.js";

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
  const [threads, notes] = await Promise.all([
    withNewestThreadMessages(prisma, rows, 1),
    customerNotes(
      prisma,
      rows.map((row) => row.id),
    ),
  ]);
  return threads.flatMap((row) =>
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
          note: notes.get(row.id) ?? null,
          updatedAt: row.updatedAt.toISOString(),
        }
      : [],
  );
}

/** Marks what a person of the shop wrote in Customers, on the message and in the outbox. */
export const CUSTOMER_REPLY_KEY = "customer-reply:";

/**
 * A person answers from here on. What waited for the bot, what it is still working on and what it
 * has queued are the person's now, so giving the chat back later releases none of it. The caller
 * has already locked the conversation by pausing it.
 */
export async function dropBotTurns(
  tx: Prisma.TransactionClient,
  chat: { id: string; conversationId: string },
) {
  await tx.externalMessage.updateMany({
    where: { externalConversationId: chat.id, status: { in: ["observed", "received", "running"] } },
    data: { status: "ignored" },
  });
  await tx.messagingOutbound.updateMany({
    where: {
      threadId: chat.conversationId,
      kind: "team",
      NOT: { idempotencyKey: { startsWith: CUSTOMER_REPLY_KEY } },
      OR: [
        { status: { in: ["pending", "retry"] } },
        // Claimed, but not yet handed to the provider.
        { status: "sent", providerHandle: null, deliveryStatus: null, claimedAt: { not: null } },
      ],
    },
    data: { status: "failed", claimedAt: null },
  });
}
