import type { JobPublisher } from "@rakazo/adapter-kit";
import { customerActionJob } from "@rakazo/adapter-kit";
import type { Prisma } from "@rakazo/db";
import { createCustomerAction, customerCare, shopDayStart } from "@rakazo/db";

type Chat = {
  id: string;
  provider: string;
  workspaceId: string;
  spaceId: string;
  userId: string;
  botId: string;
};

/** One customer can keep this many things waiting; more is somebody playing with the bot. */
export const PENDING_PER_CHAT = 5;

/** Counting and taking a channel's allowance happen one at a time, whichever process does it. */
export async function lockChannelAllowance(
  tx: Prisma.TransactionClient,
  { provider, workspaceId }: Pick<Chat, "provider" | "workspaceId">,
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`shop:${provider}/${workspaceId}`}, 0))`;
}

/** Whether this channel's bot has started as many answers today as its owner lets it. */
export async function customerDaySpent(
  tx: Prisma.TransactionClient,
  chat: Pick<Chat, "provider" | "workspaceId" | "botId">,
  except?: string,
): Promise<number | false> {
  const { dailyReplies } = await customerCare(tx, chat);
  const started = await tx.run.count({
    where: {
      botId: chat.botId,
      createdAt: { gte: shopDayStart() },
      thread: {
        externalConversation: { provider: chat.provider, workspaceId: chat.workspaceId },
      },
      ...(except && { id: { not: except } }),
    },
  });
  return started >= dailyReplies && dailyReplies;
}

/** A shop's channel has answered as often today as its owner lets it. */
export class DaySpentError extends Error {
  constructor(readonly limit: number) {
    super("The channel's daily replies are used up");
  }
}

/** Counts `runId` against the day in the transaction that starts it, or undoes that. */
export async function takeDailyReply(
  tx: Prisma.TransactionClient,
  chat: Pick<Chat, "provider" | "workspaceId" | "botId">,
  runId: string,
) {
  await lockChannelAllowance(tx, chat);
  const limit = await customerDaySpent(tx, chat, runId);
  if (limit) throw new DaySpentError(limit);
}

/** The customer waits for a person, who hears of it once a day; the bot answers again tomorrow. */
export async function tellDaySpent(
  tx: Prisma.TransactionClient,
  jobs: Pick<JobPublisher, "enqueueIn">,
  { id: chatId, spaceId, userId, botId }: Chat,
  limit: number,
) {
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
