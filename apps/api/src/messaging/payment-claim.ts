import type { JobPublisher, TeamChatInboundMessage } from "@rakazo/adapter-kit";
import { customerActionJob } from "@rakazo/adapter-kit";
import type { Prisma } from "@rakazo/db";
import { createCustomerAction, paymentClaimKey } from "@rakazo/db";

const RECEIPT_WITHIN_MS = 24 * 60 * 60_000;
const SAYS_PAID =
  /(?:đã|vừa|mới) (?:ck|chuyển (?:khoản|tiền)|thanh toán|trả tiền|gửi tiền)|(?:ck|chuyển(?: khoản| tiền)?|thanh toán|gửi tiền|trả tiền) (?:xong|rồi|r(?!\p{L}))|biên lai|(?:da|vua|moi) (?:ck|chuyen (?:khoan|tien)|thanh toan)|(?:ck|chuyen khoan|thanh toan) (?:xong|roi)|(?:i|we) (?:have |just )?paid|(?:payment|money) sent|sent (?:the )?(?:payment|money)/iu;

/**
 * A customer who says they paid, or sends a picture soon after the transfer details, is no proof:
 * the owner is asked once to look at the account, and the bot goes on answering.
 */
export async function tellOfPayment(
  tx: Prisma.TransactionClient,
  jobs: Pick<JobPublisher, "enqueueIn">,
  conversation: { id: string; spaceId: string; userId: string; botId: string },
  message: Pick<TeamChatInboundMessage, "content" | "attachments">,
) {
  const says = SAYS_PAID.test(message.content.normalize("NFC"));
  const picture = message.attachments?.some((file) => file.mimeType.startsWith("image/"));
  if (!says && !picture) return;
  const order = await tx.shopOrder.findFirst({
    where: {
      externalConversationId: conversation.id,
      state: "waiting",
      ...(!says && { createdAt: { gt: new Date(Date.now() - RECEIPT_WITHIN_MS) } }),
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, total: true },
  });
  if (!order) return;
  const runId = paymentClaimKey(order.id);
  const told = await tx.customerAction.findFirst({
    where: { externalConversationId: conversation.id, runId, status: "pending" },
    select: { id: true },
  });
  if (told) return;
  const { id } = await createCustomerAction(tx, conversation, {
    runId,
    kind: "reply",
    status: "pending",
    reason: "says_paid",
    summary:
      `${order.id} · ${order.total.toLocaleString("vi-VN")} đ\n${message.content.slice(0, 400)}`.trim(),
  });
  await jobs.enqueueIn(tx, customerActionJob(id));
}
