import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import {
  CUSTOMER_REPLY_KEY,
  createCustomerAction,
  createThreadMessageInTransaction,
  customerCare,
  customerChatWhere,
  lockCustomerChannel,
  openShopOrder,
  runAsTenant,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@rakazo/db";
import type { MessagingDelivery } from "../messaging-delivery.js";
import type { OutboundRow } from "../outbound-lane.js";
import { transferPng, transferText } from "./vietqr.js";

type Chat = {
  id: string;
  spaceId: string;
  userId: string;
  botId: string;
  provider: string;
  workspaceId: string;
  conversationId: string;
  thread: { id: string } | null;
};
const unavailable = () =>
  new ClientError("CONFLICT", "Check the order and receiving account before sending.");

/** Same outbox for automatic, reviewed and individually priced transfers. */
export async function transferRows(
  tx: Prisma.TransactionClient,
  chat: Chat,
  actionId: string,
  code: string,
  writer?: string,
): Promise<OutboundRow[]> {
  const order = await tx.shopOrder.findFirst({
    where: { id: code, externalConversationId: chat.id, state: "waiting" },
  });
  const care = await customerCare(tx, chat);
  if (
    !order ||
    !chat.thread ||
    !care.receivingAccount ||
    care.replies === "off" ||
    (!writer && care.replies !== "auto")
  )
    throw unavailable();
  const body = transferText(care.receivingAccount, order);
  const message = await createThreadMessageInTransaction(tx, {
    threadId: chat.thread.id,
    role: "bot",
    botId: chat.botId,
    markUnread: false,
    ...(writer && { authorUserId: writer, clientNonce: `${CUSTOMER_REPLY_KEY}order:${actionId}` }),
    blocks: [{ kind: "text", text: body }],
  });
  await tx.customerAction.update({
    where: { id: actionId },
    data: {
      messageId: message.id,
      orderCode: code,
      text: body,
      status: "sent",
      ...(writer && { decidedAt: new Date() }),
    },
  });
  const row = { kind: "team", threadId: chat.conversationId, sourceMessageId: message.id };
  const key = `${writer ? CUSTOMER_REPLY_KEY : "shop-order:"}${message.id}:vietqr:`;
  return [
    { ...row, idempotencyKey: `${key}text`, body },
    { ...row, idempotencyKey: `${key}png`, body: "" },
  ];
}

/** Never put a customer QR in the shop's reusable files. Re-check both parts on every attempt. */
export async function transferAttachment(
  prisma: PrismaClient,
  row: {
    sourceMessageId: string | null;
    threadId: string | null;
    idempotencyKey: string;
    body: string;
  },
) {
  if (!row.sourceMessageId || !row.threadId) return null;
  const action = await prisma.customerAction.findFirst({
    where: {
      messageId: row.sourceMessageId,
      status: "sent",
      orderCode: { not: null },
      externalConversation: { conversationId: row.threadId, channelPaused: false },
    },
    select: {
      orderCode: true,
      text: true,
      externalConversation: { select: { id: true, provider: true, workspaceId: true } },
    },
  });
  if (!action?.orderCode) return null;
  const chat = action.externalConversation;
  const care = await customerCare(prisma, chat);
  const order = await prisma.shopOrder.findFirst({
    where: { id: action.orderCode, externalConversationId: chat.id, state: "waiting" },
  });
  if (
    !order ||
    !care.receivingAccount ||
    care.replies === "off" ||
    (!row.idempotencyKey.startsWith(CUSTOMER_REPLY_KEY) && care.replies !== "auto") ||
    action.text !== transferText(care.receivingAccount, order)
  )
    return null;
  if (row.idempotencyKey.endsWith(":text")) return row.body === action.text ? undefined : null;
  return transferPng(care.receivingAccount, order);
}

/** Only after a person chooses Send on a card. The amount comes from their input alone. */
export async function sendApprovedTransfer(
  { prisma, delivery }: { prisma: PrismaClient; delivery: MessagingDelivery },
  actor: Actor,
  input: { chatId: string; actionId?: string; amount?: number; nonce?: string },
) {
  const scope = await customerChatWhere(prisma, actor);
  const chat = await prisma.externalConversation.findFirst({
    where: {
      ...scope,
      id: input.chatId,
      channelPaused: false,
      NOT: { externalKey: { startsWith: "group:" } },
    },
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
  if (!chat) throw unavailable();
  const lane = { identityId: null, threadId: chat.conversationId };
  await runAsTenant(chat, () =>
    prisma.$transaction(async (tx) => {
      await lockCustomerChannel(tx, chat);
      if (
        !(await tx.externalConversation.findFirst({
          where: { ...scope, id: chat.id, botId: chat.botId, channelPaused: false },
          select: { id: true },
        }))
      )
        throw unavailable();
      const care = await customerCare(tx, chat);
      if (!care.receivingAccount || care.replies === "off") throw unavailable();
      const action = input.actionId
        ? await tx.customerAction.findFirst({
            where: { id: input.actionId, externalConversationId: chat.id, status: "pending" },
          })
        : null;
      if (input.actionId && !action) throw unavailable();
      if (action) {
        const claimed = await tx.customerAction.updateMany({
          where: { id: action.id, status: "pending" },
          data: { status: "sent" },
        });
        if (!claimed.count) throw unavailable();
      } else {
        if (!input.nonce) throw unavailable();
        if (
          await tx.customerAction.findFirst({
            where: {
              externalConversationId: chat.id,
              runId: input.nonce,
              orderCode: { not: null },
            },
            select: { id: true },
          })
        )
          return;
      }
      let code = action?.orderCode;
      if (code) {
        const order = await tx.shopOrder.findFirst({
          where: { id: code, externalConversationId: chat.id, state: "waiting" },
        });
        if (input.amount || !order || action?.text !== transferText(care.receivingAccount, order))
          throw unavailable();
      } else {
        if (
          !input.amount ||
          (action && !["question", "discount", "delivery", "other"].includes(action.kind))
        )
          throw unavailable();
        const order = await openShopOrder(tx, chat, input.amount, {
          items: [],
          note: action?.summary.slice(0, 300) ?? "",
        });
        code = order.id;
      }
      const request =
        action ??
        (await createCustomerAction(tx, chat, {
          kind: "file",
          status: "sent",
          summary: `VietQR · ${code}`,
          runId: input.nonce,
          orderCode: code,
        }));
      await delivery.recordIn(
        tx,
        lane,
        await transferRows(tx, chat, request.id, code, actor.userId),
      );
    }, THREAD_LOCK_TRANSACTION_OPTIONS),
  );
  await delivery.send([lane]);
}
