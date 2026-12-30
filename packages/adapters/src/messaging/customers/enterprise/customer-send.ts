// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { Actor } from "@rakazo/contracts";
import { ClientError, messageBlockForArtifact } from "@rakazo/core";
import type { PrismaClient, Run } from "@rakazo/db";
import {
  CUSTOMER_REPLY_KEY,
  createCustomerAction,
  createThreadMessageInTransaction,
  customerChatWhere,
  handCustomerChat,
  isUniqueViolation,
  listCustomerChannels,
  notFromCustomers,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@rakazo/db";
import { GROUP_POST_KEY } from "../../../routines/group-post-outbox.js";
import {
  GROUP_POST_INTERVAL,
  groupPostFailure,
  groupPostsApart,
  scheduledGroup,
} from "../../../routines/routine-group.js";
import type { MessagingDelivery } from "../../messaging-delivery.js";
import { lockLane } from "../../outbound-lane.js";

type CustomerWords = {
  chatId: string;
  text: string;
  artifactIds: readonly string[];
  /** The same one again sends nothing more. */
  nonce: string;
  timer?: Run;
  /**
   * "person": the owner typed it, and answers this customer from here on. "bot": the owner had
   * their bot send it, which leaves who answers as it is.
   */
  by: "person" | "bot";
};

/** Sends a customer what their shop's owner decided to say or show, once. */
export async function writeToCustomer(
  { prisma, delivery }: { prisma: PrismaClient; delivery: MessagingDelivery },
  actor: Actor,
  { chatId, text, artifactIds, nonce, by, timer }: CustomerWords,
): Promise<undefined | "queued"> {
  const chat = await prisma.externalConversation.findFirst({
    where: { ...(await customerChatWhere(prisma, actor)), id: chatId },
    select: {
      id: true,
      spaceId: true,
      userId: true,
      botId: true,
      provider: true,
      workspaceId: true,
      conversationId: true,
      thread: { select: { id: true } },
    },
  });
  if (!chat?.thread) throw new ClientError("NOT_FOUND", "Chat not found");
  const threadId = chat.thread.id;
  const ids = [...new Set(artifactIds)];
  const listed =
    by === "bot" && ids.length
      ? ((await listCustomerChannels(prisma, actor)).find(
          (channel) => channel.id === `${chat.provider}/${chat.workspaceId}`,
        )?.care.files ?? [])
      : [];
  const found = await prisma.artifact.findMany({
    where: {
      id: { in: ids },
      spaceId: actor.spaceId,
      AND: [
        notFromCustomers,
        { OR: [{ userId: actor.userId }, { id: { in: listed.map((file) => file.artifactId) } }] },
      ],
    },
  });
  const files = ids.flatMap((id) => found.find((file) => file.id === id) ?? []);
  if (files.length !== ids.length) throw new ClientError("NOT_FOUND", "File not found");
  const parts = text ? await delivery.split(chat.provider, text) : [];
  if (parts.length + files.length === 0)
    throw new ClientError("BAD_REQUEST", "Write something or add a file.");
  const lane = { identityId: null, threadId: chat.conversationId };
  const person = by === "person";
  const timerKey = timer && `${GROUP_POST_KEY}${timer.retryOfRunId ?? timer.id}`;
  if (timer && (files.length || parts.length !== 1 || person))
    throw new ClientError("BAD_REQUEST", "A scheduled group post needs one short text message.");
  try {
    await prisma.$transaction(async (tx) => {
      if (timer && timerKey) {
        const [{ now }] = await lockLane(tx, lane);
        const post = await scheduledGroup(tx, timer);
        if (
          post?.chatId !== chatId ||
          post.conversationId !== chat.conversationId ||
          (!post.report && post.prompt !== text)
        )
          throw new ClientError("CONFLICT", groupPostFailure());
        if (
          await tx.messagingOutbound.findUnique({
            where: { idempotencyKey: `${timerKey}:0` },
            select: { id: true },
          })
        )
          return;
        const recent = await tx.messagingOutbound.findMany({
          where: {
            threadId: lane.threadId,
            idempotencyKey: { startsWith: GROUP_POST_KEY },
            createdAt: { gt: new Date(now.getTime() - GROUP_POST_INTERVAL) },
          },
          select: { idempotencyKey: true },
        });
        if (recent.length && !(await groupPostsApart(tx, timer, recent)))
          throw new ClientError(
            "TOO_MANY_REQUESTS",
            "A routine posted to this group recently. Wait 15 minutes.",
          );
      }
      if (person) await handCustomerChat(tx, actor, chat.id, true);
      const message = await createThreadMessageInTransaction(tx, {
        threadId,
        // What the shop said is part of what its bot has said once it answers again.
        role: "bot",
        markUnread: false,
        botId: chat.botId,
        authorUserId: actor.userId,
        clientNonce:
          timerKey ?? `${CUSTOMER_REPLY_KEY}${person ? actor.userId : "action"}:${nonce}`,
        blocks: [
          ...(text ? [{ kind: "text" as const, text }] : []),
          ...files.map((file) => messageBlockForArtifact(file)),
        ],
      });
      const row = { kind: "team", threadId: chat.conversationId, sourceMessageId: message.id };
      const key = timerKey ?? `${CUSTOMER_REPLY_KEY}${message.id}`;
      await delivery.recordIn(tx, lane, [
        ...parts.map((body, index) => ({ ...row, idempotencyKey: `${key}:${index}`, body })),
        ...files.map(({ id }) => ({ ...row, idempotencyKey: `${key}:file:${id}`, body: "" })),
      ]);
      if (!person)
        await createCustomerAction(tx, chat, {
          kind: files.length ? "file" : "reply",
          status: "sent",
          summary: text || files.map(({ name }) => name).join(", "),
          ...(text && { text }),
          ...(files[0] && { artifactId: files[0].id }),
          messageId: message.id,
        });
    }, THREAD_LOCK_TRANSACTION_OPTIONS);
  } catch (error) {
    // The same words sent again after a lost answer are already on their way.
    if (!isUniqueViolation(error)) throw error;
  }
  await delivery.send([lane]);
  if (timerKey) {
    const out = await prisma.messagingOutbound.findUnique({
      where: { idempotencyKey: `${timerKey}:0` },
      select: { status: true, deliveryStatus: true, providerHandle: true },
    });
    if (!out || out.status === "failed" || out.deliveryStatus === "failed")
      throw new ClientError("CONFLICT", groupPostFailure());
    if (out.providerHandle === null) return "queued";
  }
  return undefined;
}
