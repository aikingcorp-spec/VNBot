import type { Actor, CustomerMessage } from "@rakazo/contracts";
import { ClientError, pollUntil } from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import {
  CUSTOMER_REPLY_KEY,
  createThreadMessageInTransaction,
  customerChatWhere,
  dropBotTurns,
  isUniqueViolation,
  listCustomerChats,
  markThreadReadFor,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@rakazo/db";
import type { RouterContext } from "../routes/context.js";
import { loadMessagePage } from "../threads/thread-message-pages.js";

const PAGE_SIZE = 60;
const notFound = () => new ClientError("NOT_FOUND", "Chat not found");

/** A send already handed to Zalo cannot be called back, so taking over waits for it this long. */
const HANDED_OVER_WAIT_MS = 12_000;

async function ownChat(prisma: PrismaClient, actor: Actor, id: string) {
  const row = await prisma.externalConversation.findFirst({
    where: { ...customerChatWhere(actor), id },
    select: {
      id: true,
      botId: true,
      provider: true,
      conversationId: true,
      externalKey: true,
      thread: { select: { id: true } },
    },
  });
  if (!row?.thread) throw notFound();
  return { ...row, threadId: row.thread.id };
}

type Chat = Awaited<ReturnType<typeof ownChat>>;

/** A page of the chat as people wrote it, without the prompts the bot's runs were given. */
async function readPage(prisma: PrismaClient, chat: Chat, before: number | undefined) {
  const page = await loadMessagePage(prisma, chat.threadId, before, PAGE_SIZE);
  const ids = page.messages.map(({ id }) => id);
  const [stored, written, sends] = await Promise.all([
    prisma.message.findMany({
      where: { id: { in: ids } },
      select: { id: true, clientNonce: true },
    }),
    prisma.externalMessage.findMany({
      where: { externalConversationId: chat.id, threadMessageId: { in: ids } },
      select: { threadMessageId: true, senderId: true, senderName: true },
    }),
    deliveries(prisma, chat, ids),
  ]);
  const nonces = new Map(stored.map((row) => [row.id, row.clientNonce ?? ""]));
  const senders = new Map(written.map((row) => [row.threadMessageId, row]));
  const [kind, customer] = chat.externalKey.split(":").slice(-2);
  const messages = page.messages.flatMap(
    ({ id, seq, role, blocks, createdAt }): CustomerMessage[] => {
      const delivery = sends.get(id);
      // Notes on the way to an answer, and answers a person cut off, never went to the customer.
      if (role === "bot" && !delivery) return [];
      if (role === "bot") return [{ id, seq, from: "bot", delivery, blocks, createdAt }];
      if (nonces.get(id)?.startsWith(CUSTOMER_REPLY_KEY))
        return [{ id, seq, from: "shop", delivery, blocks, createdAt }];
      const sender = senders.get(id);
      if (!sender) return [];
      const group = kind === "group";
      return [
        {
          id,
          seq,
          from: group || sender.senderId === customer ? "customer" : "shop",
          ...(group && { sender: sender.senderName }),
          blocks,
          createdAt,
        },
      ];
    },
  );
  return { messages, olderCursor: page.olderCursor, newestSeq: page.messages.at(-1)?.seq };
}

/** Gives the chat to a person or back to the bot. What waited for the bot is the person's now. */
async function hand(tx: Prisma.TransactionClient, actor: Actor, chat: Chat, paused: boolean) {
  const changed = await tx.externalConversation.updateMany({
    where: { ...customerChatWhere(actor), id: chat.id },
    data: { channelPaused: paused },
  });
  if (changed.count !== 1) throw notFound();
  if (paused) await dropBotTurns(tx, chat);
}

async function handedOverSettled(prisma: PrismaClient, chat: Chat) {
  const inFlight = {
    threadId: chat.conversationId,
    kind: "team",
    status: "sent",
    providerHandle: null,
    claimedAt: { not: null },
  };
  await pollUntil(async () => (await prisma.messagingOutbound.count({ where: inFlight })) === 0, {
    intervalMs: 250,
    timeoutMs: HANDED_OVER_WAIT_MS,
    onTimeout: () => undefined,
  });
}

type Delivery = NonNullable<CustomerMessage["delivery"]>;

/** How far each message got, from every piece of it in the outbox. */
async function deliveries(prisma: PrismaClient, chat: Chat, ids: string[]) {
  const rows = await prisma.messagingOutbound.findMany({
    where: { threadId: chat.conversationId, kind: "team", sourceMessageId: { in: ids } },
    select: { sourceMessageId: true, status: true, providerHandle: true, deliveryStatus: true },
  });
  const worst: Delivery[] = ["sent", "sending", "unknown", "failed"];
  const result = new Map<string, Delivery>();
  for (const row of rows) {
    const state: Delivery = row.providerHandle
      ? "sent"
      : row.status !== "failed"
        ? "sending"
        : row.deliveryStatus === "unknown"
          ? "unknown"
          : "failed";
    const known = result.get(row.sourceMessageId!) ?? "sent";
    result.set(row.sourceMessageId!, worst.indexOf(state) > worst.indexOf(known) ? state : known);
  }
  return result;
}

export function customerChatRoutes({ deps, authed }: RouterContext) {
  const { prisma } = deps;
  const { customers } = authed.messaging;
  const changed = async (actor: Actor, kind: "runs" | "integrations") => {
    await deps.events.publishSpaceChange?.(actor.spaceId, kind);
  };
  const one = async (actor: Actor, id: string) => {
    const [chat] = await listCustomerChats(prisma, actor, id);
    if (!chat) throw notFound();
    return chat;
  };
  return {
    list: customers.list.handler(({ context }) => listCustomerChats(prisma, context.actor)),
    messages: customers.messages.handler(async ({ context, input }) => {
      const chat = await ownChat(prisma, context.actor, input.chatId);
      const { newestSeq, ...page } = await readPage(prisma, chat, input.before);
      if (input.before === undefined && newestSeq !== undefined) {
        const read = await markThreadReadFor(
          prisma,
          { threadId: chat.threadId, spaceId: context.actor.spaceId, userId: context.actor.userId },
          { displayedSeq: newestSeq },
        );
        if (read.unreadAfterSeq !== null) await changed(context.actor, "runs");
      }
      return page;
    }),
    reply: customers.reply.handler(async ({ context, input }) => {
      const { actor } = context;
      const delivery = deps.messagingDelivery;
      if (!delivery) throw new ClientError("SERVICE_UNAVAILABLE", "Connection unavailable");
      const chat = await ownChat(prisma, actor, input.chatId);
      const clientNonce = `${CUSTOMER_REPLY_KEY}${actor.userId}:${input.nonce}`;
      const parts = await delivery.split(chat.provider, input.text);
      const lane = { identityId: null, threadId: chat.conversationId };
      await prisma
        .$transaction(async (tx) => {
          await hand(tx, actor, chat, true);
          const message = await createThreadMessageInTransaction(tx, {
            threadId: chat.threadId,
            role: "user",
            botId: chat.botId,
            authorUserId: actor.userId,
            clientNonce,
            blocks: [{ kind: "text", text: input.text }],
          });
          await delivery.recordIn(
            tx,
            lane,
            parts.map((body, index) => ({
              idempotencyKey: `${CUSTOMER_REPLY_KEY}${message.id}:${index}`,
              kind: "team",
              threadId: chat.conversationId,
              body,
              sourceMessageId: message.id,
            })),
          );
        }, THREAD_LOCK_TRANSACTION_OPTIONS)
        .catch((error: unknown) => {
          // The same words sent again after a lost answer are already on their way.
          if (!isUniqueViolation(error)) throw error;
        });
      await delivery.send([lane]);
      await changed(actor, "integrations");
      return one(actor, chat.id);
    }),
    setPaused: customers.setPaused.handler(async ({ context, input }) => {
      const chat = await ownChat(prisma, context.actor, input.chatId);
      await prisma.$transaction((tx) => hand(tx, context.actor, chat, input.paused));
      if (input.paused) await handedOverSettled(prisma, chat);
      await changed(context.actor, "integrations");
      return one(context.actor, chat.id);
    }),
  };
}
