import type { PrismaClient } from "@rakazo/db";
import { CUSTOMER_REPLY_KEY, customerCare } from "@rakazo/db";
import { heldFigures } from "./shop-facts.js";

type FileRef = { messageId: string; artifactId: string };

/**
 * What of a run's answer may reach a customer by itself. Its files are cut to the ones the owner
 * listed for customers, whatever the run attached. The text is `held` for the owner when they read
 * every reply first, or when it names a price, discount or offer the shop never gave.
 */
export async function gateCustomerReply(
  prisma: PrismaClient,
  run: { id: string; status: string },
  message: { id: string; externalConversation: { id: string } },
  { body, files }: { body: string; files: FileRef[] },
) {
  const chat = await prisma.externalConversation.findFirst({
    where: { id: message.externalConversation.id, channelPaused: { not: null } },
    select: {
      id: true,
      provider: true,
      workspaceId: true,
      spaceId: true,
      userId: true,
      botId: true,
    },
  });
  if (!chat) return { files, held: null };
  const care = await customerCare(prisma, chat);
  const allowed = files.filter(({ artifactId }) =>
    care.files.some((file) => file.artifactId === artifactId),
  );
  if (!body || run.status !== "completed") return { files: allowed, held: null };
  const reason =
    care.replies === "review"
      ? ("review_replies" as const)
      : (await heldFigures(prisma, chat, body)).length > 0
        ? ("unlisted_price" as const)
        : null;
  if (!reason) return { files: allowed, held: null };
  const asked = await prisma.externalMessage.findUnique({
    where: { id: message.id },
    select: { content: true },
  });
  return {
    files: allowed,
    held: {
      chat,
      action: {
        runId: run.id,
        kind: "reply" as const,
        status: "pending" as const,
        reason,
        summary: asked?.content.slice(0, 600) || body.slice(0, 200),
        text: body,
      },
    },
  };
}

/** Whether a row is a bot's word to a customer its owner answers now. */
export async function ownerAnswersInstead(
  prisma: Pick<PrismaClient, "message">,
  row: { kind: string; idempotencyKey: string; sourceMessageId: string | null },
): Promise<boolean> {
  if (row.kind !== "team" || !row.sourceMessageId) return false;
  if (row.idempotencyKey.startsWith(CUSTOMER_REPLY_KEY)) return false;
  const source = await prisma.message.findUnique({
    where: { id: row.sourceMessageId },
    select: { thread: { select: { externalConversation: { select: { channelPaused: true } } } } },
  });
  return source?.thread.externalConversation?.channelPaused === true;
}
