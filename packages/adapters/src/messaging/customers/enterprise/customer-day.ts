// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { JobPublisher } from "@rakazo/adapter-kit";
import { customerActionJob } from "@rakazo/adapter-kit";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { createCustomerAction, customerCare, lockCustomerChannel, shopDayStart } from "@rakazo/db";

type Chat = {
  id: string;
  provider: string;
  workspaceId: string;
  spaceId: string;
  userId: string;
  botId: string;
};

/** One customer can keep this many things waiting; more is somebody playing with the bot. */
const PENDING_PER_CHAT = 5;

/** How long a picture may take before its place in the queue is given back. */
const MAKING_MS = 15 * 60_000;

/** Whether this customer already keeps the owner as busy as one may. */
export async function tooManyWaiting(tx: Prisma.TransactionClient, chatId: string) {
  const waiting = await tx.customerAction.count({
    where: {
      externalConversationId: chatId,
      OR: [
        { status: "pending" },
        { status: "making", createdAt: { gt: new Date(Date.now() - MAKING_MS) } },
      ],
    },
  });
  return waiting >= PENDING_PER_CHAT;
}

/** One customer gets at most this share of the day, so nobody alone uses up the shop's. */
const CUSTOMER_SHARE = 5;
const CUSTOMER_AT_LEAST = 20;

/**
 * What stops one more answer now: the owner switched the bot off, or the day's limit is reached,
 * the channel's or this customer's part of it. False when nothing does.
 */
export async function customerDaySpent(
  tx: Prisma.TransactionClient,
  { id, provider, workspaceId, botId }: Pick<Chat, "id" | "provider" | "workspaceId" | "botId">,
  except?: string,
): Promise<number | "off" | false> {
  const { dailyReplies, replies } = await customerCare(tx, { provider, workspaceId });
  if (replies === "off") return "off";
  const today = {
    botId,
    createdAt: { gte: shopDayStart() },
    ...(except && { id: { not: except } }),
  };
  const [channel, customer] = await Promise.all([
    tx.run.count({
      where: { ...today, thread: { externalConversation: { provider, workspaceId } } },
    }),
    tx.run.count({ where: { ...today, thread: { externalConversationId: id } } }),
  ]);
  if (channel >= dailyReplies) return dailyReplies;
  const share = Math.max(CUSTOMER_AT_LEAST, Math.floor(dailyReplies / CUSTOMER_SHARE));
  return customer >= share && share;
}

/** A shop's channel has answered as often today as its owner lets it. */
export class DaySpentError extends Error {
  constructor(readonly limit: number | "off") {
    super("The channel answers no more today");
  }
}

/** Counts `runId` against the day in the transaction that starts it, or undoes that. */
export async function takeDailyReply(
  tx: Prisma.TransactionClient,
  chat: Pick<Chat, "id" | "provider" | "workspaceId" | "botId">,
  runId: string,
) {
  await lockCustomerChannel(tx, chat);
  const limit = await customerDaySpent(tx, chat, runId);
  if (limit) throw new DaySpentError(limit);
}

/** The customer waits for a person, who hears of it once a day; the bot answers again tomorrow. */
export async function tellDaySpent(
  tx: Prisma.TransactionClient,
  jobs: Pick<JobPublisher, "enqueueIn">,
  chat: Chat,
  limit: number | "off",
) {
  // They switched it off themselves.
  if (limit === "off") return;
  const { id: chatId, spaceId, userId, botId } = chat;
  await lockCustomerChannel(tx, chat);
  const told = await tx.customerAction.findFirst({
    where: {
      externalConversationId: chatId,
      reason: "daily_limit",
      createdAt: { gte: shopDayStart() },
    },
    select: { id: true },
  });
  if (told) return;
  const { id } = await createCustomerAction(
    tx,
    { id: chatId, spaceId, userId, botId },
    { kind: "other", status: "refused", reason: "daily_limit", summary: String(limit) },
  );
  await jobs.enqueueIn(tx, customerActionJob(id));
}

const ANSWER_WAIT_MS = 3 * 60_000;

/** Whether the bot is still writing this customer's last answer; one that hangs is not waited for. */
export async function stillAnswering(
  prisma: PrismaClient,
  chat: { id: string; channelPaused?: boolean | null },
): Promise<boolean> {
  if (chat.channelPaused !== false) return false;
  const running = await prisma.externalMessage.findFirst({
    where: {
      externalConversationId: chat.id,
      status: "running",
      updatedAt: { gt: new Date(Date.now() - ANSWER_WAIT_MS) },
    },
    select: { id: true },
  });
  return running !== null;
}
