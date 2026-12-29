import type { JobPublisher } from "@rakazo/adapter-kit";
import { customerActionJob } from "@rakazo/adapter-kit";
import type { Prisma, PrismaClient } from "@rakazo/db";
import {
  CUSTOMER_REPLY_KEY,
  createCustomerAction,
  createThreadMessageInTransaction,
  customerCare,
} from "@rakazo/db";
import { heldFigures } from "./shop-facts.js";

type FileRef = { messageId: string; artifactId: string };
type Words = { body: string; sourceMessageId: string | null };

/** What a customer hears while the owner looks at an answer the bot had no right to give. */
const HOLDING = "Dạ để em kiểm tra lại cho chắc rồi báo mình ngay nha.";

/**
 * What of a run's answer may reach a customer by itself. Its files are cut to the ones the owner
 * listed for customers, whatever the run attached. The text waits for the owner when they read
 * every reply first, or when it names a price, discount or offer the shop never gave: `hold` then
 * records it for them and returns what goes out instead.
 */
export async function gateCustomerReply(
  { prisma, jobs }: { prisma: PrismaClient; jobs: Pick<JobPublisher, "enqueueIn"> },
  run: { id: string; status: string },
  message: { id: string; externalConversation: { id: string } },
  body: string,
  files: FileRef[],
): Promise<{ files: FileRef[]; hold?: (tx: Prisma.TransactionClient) => Promise<Words> }> {
  const chat = await prisma.externalConversation.findFirst({
    where: { id: message.externalConversation.id, channelPaused: { not: null } },
    select: {
      id: true,
      provider: true,
      workspaceId: true,
      spaceId: true,
      userId: true,
      botId: true,
      thread: { select: { id: true } },
    },
  });
  if (!chat) return { files };
  const care = await customerCare(prisma, chat);
  const allowed = files.filter(({ artifactId }) =>
    care.files.some((file) => file.artifactId === artifactId),
  );
  if (!body || run.status !== "completed") return { files: allowed };
  const review = care.replies === "review";
  const unlisted = care.guardPrices && (await heldFigures(prisma, chat, body)).length > 0;
  if (!review && !unlisted) return { files: allowed };
  const { thread, provider: _, workspaceId: __, ...owner } = chat;
  return {
    files: allowed,
    hold: async (tx) => {
      const [asked, waiting] = await Promise.all([
        tx.externalMessage.findUnique({ where: { id: message.id }, select: { content: true } }),
        tx.customerAction.count({
          where: { externalConversationId: chat.id, kind: "reply", status: "pending" },
        }),
      ]);
      const { id } = await createCustomerAction(tx, owner, {
        runId: run.id,
        kind: "reply",
        status: "pending",
        reason: review ? "review_replies" : "unlisted_price",
        summary: asked?.content.slice(0, 600) || body.slice(0, 200),
        text: body,
      });
      await jobs.enqueueIn(tx, customerActionJob(id));
      // One such line is polite; a second before the owner has answered is not.
      if (review || waiting > 0 || !thread) return { body: "", sourceMessageId: null };
      const said = await createThreadMessageInTransaction(tx, {
        threadId: thread.id,
        role: "bot",
        botId: chat.botId,
        markUnread: false,
        blocks: [{ kind: "text", text: HOLDING }],
      });
      return { body: HOLDING, sourceMessageId: said.id };
    },
  };
}

/** Whether a row is a bot's word to a customer its owner answers now. */
export async function ownerAnswers(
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
