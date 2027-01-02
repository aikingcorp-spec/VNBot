// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { ClientError, messageBlockForArtifact, messagingProviderName } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  CUSTOMER_REPLY_KEY,
  createThreadMessageInTransaction,
  customerCare,
  notFromCustomers,
  runAsTenant,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@rakazo/db";
import type { ExecutorDeps } from "../../../runs/executor/executor-deps.js";
import { notifyRun } from "../../../runs/lifecycle/run-notifications.js";
import type { MessagingDelivery } from "../../messaging-delivery.js";

const ACTION = {
  id: true,
  status: true,
  reason: true,
  kind: true,
  summary: true,
  text: true,
  artifactId: true,
  dueAt: true,
  decidedAt: true,
  replyAuthorUserId: true,
  spaceId: true,
  userId: true,
  botId: true,
  runId: true,
  externalConversationId: true,
  bot: { select: { name: true } },
  externalConversation: {
    select: {
      provider: true,
      workspaceId: true,
      conversationId: true,
      displayName: true,
      thread: { select: { id: true } },
    },
  },
} as const;

const load = (prisma: PrismaClient, id: string) =>
  prisma.customerAction.findUnique({ where: { id }, select: ACTION });

/**
 * Sends what the owner agreed to: their words or the bot's, and the file. The status moves from
 * `from` in the transaction that records the message, so it goes out once however often it is asked.
 */
export async function sendCustomerAction(
  { prisma, delivery }: { prisma: PrismaClient; delivery: MessagingDelivery },
  id: string,
  from: "pending" | "scheduled",
  text?: string,
  replyAuthorUserId?: string,
): Promise<boolean> {
  const action = await load(prisma, id);
  const chat = action?.externalConversation;
  if (!action || !chat?.thread) return false;
  const writer = replyAuthorUserId ?? action.replyAuthorUserId;
  const body = text ?? action.text ?? "";
  const { artifactId } = action;
  const care = await runAsTenant(action, () => customerCare(prisma, chat));
  const artifact =
    artifactId &&
    (await prisma.artifact.findFirst({
      where: {
        id: artifactId,
        spaceId: action.spaceId,
        ...(action.kind === "image" ? { userId: action.userId } : notFromCustomers),
      },
      select: { id: true, name: true, mimeType: true, size: true },
    }));
  if (artifactId && !artifact && from === "pending" && action.status === from)
    throw new ClientError("NOT_FOUND", "This file was deleted.");
  if (!body && !artifact) return false;
  // Taken off the list since the bot asked: the owner no longer gives it to customers.
  if (
    artifact &&
    action.kind !== "image" &&
    !care.files.some((file) => file.artifactId === artifact.id)
  )
    throw new ClientError("CONFLICT", "This file is no longer on your list for customers.");
  const parts = body ? await delivery.split(chat.provider, body) : [];
  const lane = { identityId: null, threadId: chat.conversationId };
  const sent = await prisma.$transaction(async (tx) => {
    if (from === "scheduled") {
      // Under the chat's lock, so a customer's message or a takeover comes before it or after it.
      const now = await tx.externalConversation.update({
        where: { id: action.externalConversationId },
        data: { updatedAt: new Date() },
        select: { channelPaused: true, channelInboundAt: true },
      });
      const wrote =
        now.channelInboundAt && action.decidedAt && now.channelInboundAt > action.decidedAt;
      const stopped = now.channelPaused || care.replies === "off" || !care.followUps;
      if (wrote || stopped) {
        await tx.customerAction.updateMany({
          where: { id, status: "scheduled" },
          data: { status: "skipped", reason: wrote ? "customer_wrote" : "taken_over" },
        });
        return false;
      }
    }
    const claimed = await tx.customerAction.updateMany({
      where: { id, status: from },
      data: { status: "sent", text: body || null, decidedAt: action.decidedAt ?? new Date() },
    });
    if (claimed.count !== 1) return false;
    const message = await createThreadMessageInTransaction(tx, {
      threadId: chat.thread!.id,
      role: "bot",
      botId: action.botId,
      // The owner agreed to it, so it goes out even while they answer this customer themselves.
      authorUserId: writer ?? action.userId,
      clientNonce: `${CUSTOMER_REPLY_KEY}${writer ? `${writer}:` : ""}action:${id}`,
      markUnread: false,
      blocks: [
        ...(body ? [{ kind: "text" as const, text: body }] : []),
        ...(artifact ? [messageBlockForArtifact(artifact)] : []),
      ],
    });
    await tx.customerAction.update({ where: { id }, data: { messageId: message.id } });
    const row = { kind: "team", threadId: chat.conversationId, sourceMessageId: message.id };
    await delivery.recordIn(tx, lane, [
      ...parts.map((part, index) => ({
        ...row,
        idempotencyKey: `${CUSTOMER_REPLY_KEY}${message.id}:${index}`,
        body: part,
      })),
      ...(artifact
        ? [{ ...row, idempotencyKey: `customer-reply:${message.id}:file:${artifact.id}`, body: "" }]
        : []),
    ]);
    return true;
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  if (sent) await delivery.send([lane]);
  return sent;
}

const CLOCKS_APART_MS = 60_000;

/** Tells the owner something waits for them, or sends a follow-up whose time has come. */
export async function customerActionDue(
  deps: Pick<ExecutorDeps, "prisma" | "events" | "notifications" | "messagingDelivery">,
  id: string,
): Promise<void> {
  const action = await load(deps.prisma, id);
  const chat = action?.externalConversation;
  if (!action || !chat?.thread) return;
  const spent = action.reason === "daily_limit";
  if (action.status === "pending" || spent) {
    await deps.events.publishSpaceChange?.(action.spaceId, "integrations");
    await notifyRun(
      deps,
      {
        spaceId: action.spaceId,
        userId: action.userId,
        botId: action.botId,
        threadId: chat.thread.id,
        trigger: "messaging",
      },
      {
        kind: "help",
        title: `${chat.displayName ?? action.bot.name} (${messagingProviderName(chat.provider)})`,
        body: spent
          ? `Bot đã trả lời đủ ${action.summary} lượt hôm nay. Khách đang chờ bạn.`
          : action.summary.split("\n")[0]!.slice(0, 180),
        botId: action.botId,
        threadId: chat.thread.id,
      },
      // The job runs again: a customer waiting unseen is worse than a second look.
      { retryOnFailure: true },
    );
    return;
  }
  if (action.status !== "scheduled" || !deps.messagingDelivery) return;
  // The job that announced it can still run right after the owner schedules it. The one that sends
  // it may be a little early by this machine's clock, and does not come twice.
  if (action.dueAt && action.dueAt.getTime() > Date.now() + CLOCKS_APART_MS) return;
  // A customer who wrote again, or whom the owner now answers, no longer needs a nudge.
  await sendCustomerAction(
    { prisma: deps.prisma, delivery: deps.messagingDelivery },
    id,
    "scheduled",
  );
  await deps.events.publishSpaceChange?.(action.spaceId, "integrations");
}
