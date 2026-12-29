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
    where: {
      id: message.externalConversation.id,
      OR: [{ channelPaused: { not: null } }, { workspaceId: { startsWith: "biz:" } }],
    },
    select: {
      id: true,
      provider: true,
      workspaceId: true,
      spaceId: true,
      userId: true,
      botId: true,
      channelPaused: true,
      thread: { select: { id: true } },
    },
  });
  if (!chat) return { files };
  const [care, pictures] = await Promise.all([
    customerCare(prisma, chat),
    // Pictures this run made for this customer, once the shop lets them go out unasked.
    prisma.customerAction.findMany({
      where: {
        runId: run.id,
        externalConversationId: chat.id,
        kind: "image",
        status: "sent",
        // One the owner said yes to has gone out by itself.
        decidedAt: null,
      },
      select: { artifactId: true },
    }),
  ]);
  const allowed = files.filter(({ artifactId }) =>
    [...care.files, ...pictures].some((file) => file.artifactId === artifactId),
  );
  // Switched off while this answer was being written.
  if (care.replies === "off")
    return { files: [], hold: async () => ({ body: "", sourceMessageId: null }) };
  // The customer waits for an answer that will not come: the owner has to know.
  const failed = run.status === "failed" && !chat.channelPaused;
  if (!failed && (!body || run.status !== "completed")) return { files: allowed };
  const review = care.replies === "review";
  const unlisted =
    !failed && care.guardPrices && (await heldFigures(prisma, chat, body)).length > 0;
  if (!failed && !review && !unlisted) return { files: allowed };
  const { thread, provider: _, workspaceId: __, channelPaused: ___, ...owner } = chat;
  return {
    files: failed ? [] : allowed,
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
        reason: failed ? "bot_failed" : review ? "review_replies" : "unlisted_price",
        summary: asked?.content.slice(0, 600) || body.slice(0, 200),
        ...(!failed && { text: body }),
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

/**
 * Whether a row must not reach its customer: it is the bot's word in a chat the owner answers
 * now, or the owner has unlinked the business account it would go out through.
 */
export async function sendStopped(
  prisma: Pick<PrismaClient, "message" | "messagingIdentity">,
  row: { kind: string; idempotencyKey: string; sourceMessageId: string | null },
): Promise<boolean> {
  if (row.kind !== "team" || !row.sourceMessageId) return false;
  const source = await prisma.message.findUnique({
    where: { id: row.sourceMessageId },
    select: {
      thread: {
        select: {
          externalConversation: {
            select: {
              channelPaused: true,
              provider: true,
              workspaceId: true,
              userId: true,
              botId: true,
            },
          },
        },
      },
    },
  });
  const chat = source?.thread.externalConversation;
  if (!chat) return false;
  if (chat.channelPaused && !row.idempotencyKey.startsWith(CUSTOMER_REPLY_KEY)) return true;
  // Zalo checks its own connection when it sends.
  if (chat.provider.startsWith("zalo") || !chat.workspaceId.startsWith("biz:")) return false;
  const { provider, userId, botId } = chat;
  return !(await prisma.messagingIdentity.findFirst({
    where: { provider, userId, botId },
    select: { id: true },
  }));
}
