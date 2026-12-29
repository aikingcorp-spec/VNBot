import { teamChatAmbientJob } from "@rakazo/adapter-kit";
import type { Actor, CustomerMessage } from "@rakazo/contracts";
import { ClientError, pollUntil } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  CUSTOMER_REPLY_KEY,
  createThreadMessageInTransaction,
  customerChatWhere,
  customerDeliveries,
  handCustomerChat,
  isUniqueViolation,
  listCustomerChats,
  markThreadReadFor,
  setAboutCustomer,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@rakazo/db";
import type { RouterContext } from "../routes/context.js";
import { loadMessagePage } from "../threads/thread-message-pages.js";
import { customerCareRoutes } from "./customer-care.js";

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
    customerDeliveries(prisma, ids),
  ]);
  const nonces = new Map(stored.map((row) => [row.id, row.clientNonce ?? ""]));
  const senders = new Map(written.map((row) => [row.threadMessageId, row]));
  // `group:<id>` and `user:<id>`, or the bare id where a channel has no groups.
  const [customer, kind] = chat.externalKey.split(":").toReversed();
  const messages = page.messages.flatMap(
    ({ id, seq, role, blocks, createdAt }): CustomerMessage[] => {
      const delivery = sends.get(id);
      // Notes on the way to an answer, and answers a person cut off, never went to the customer.
      const nonce = nonces.get(id) ?? "";
      const own =
        nonce.startsWith(CUSTOMER_REPLY_KEY) && !nonce.startsWith(`${CUSTOMER_REPLY_KEY}action:`);
      if (own) return [{ id, seq, from: "shop", delivery, blocks, createdAt }];
      if (role === "bot" && !delivery) return [];
      if (role === "bot") return [{ id, seq, from: "bot", delivery, blocks, createdAt }];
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
    ...customerCareRoutes({ deps, authed }),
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
          await handCustomerChat(tx, actor, chat.id, true);
          const message = await createThreadMessageInTransaction(tx, {
            threadId: chat.threadId,
            // What the shop said is part of what its bot has said once it answers again.
            role: "bot",
            markUnread: false,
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
    setAbout: customers.setAbout.handler(async ({ context, input }) => {
      await prisma.$transaction((tx) =>
        setAboutCustomer(tx, context.actor, input.chatId, input.about),
      );
      await changed(context.actor, "integrations");
      return one(context.actor, input.chatId);
    }),
    setPaused: customers.setPaused.handler(async ({ context, input }) => {
      const chat = await ownChat(prisma, context.actor, input.chatId);
      await prisma.$transaction(async (tx) => {
        if (await handCustomerChat(tx, context.actor, chat.id, input.paused))
          await deps.jobs.enqueueIn(tx, teamChatAmbientJob(chat.id, new Date()));
      });
      if (input.paused) await handedOverSettled(prisma, chat);
      await changed(context.actor, "integrations");
      return one(context.actor, chat.id);
    }),
  };
}
