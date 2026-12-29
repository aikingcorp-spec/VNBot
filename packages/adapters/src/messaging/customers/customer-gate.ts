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
  const failed = run.status !== "completed" && !chat.channelPaused;
  const review = care.replies === "review";
  if (!failed && !body && !(review && allowed.length)) return { files: allowed };
  const unlisted =
    !failed && care.guardPrices && (await heldFigures(prisma, chat, body)).length > 0;
  if (!failed && !review && !unlisted) return { files: allowed };
  const { thread, provider: _, workspaceId: __, channelPaused: ___, ...owner } = chat;
  return {
    // Someone who reads every reply first sees its files first too.
    files: failed || review ? [] : allowed,
    hold: async (tx) => {
      if (review && !failed)
        for (const { artifactId } of allowed) {
          const mine = { runId: run.id, externalConversationId: chat.id, artifactId };
          const asked = await tx.customerAction.updateManyAndReturn({
            where: { ...mine, status: "sent", decidedAt: null },
            data: { status: "pending", messageId: null },
            select: { id: true },
          });
          const [{ id }] = asked.length
            ? (asked as [{ id: string }])
            : [
                await createCustomerAction(tx, owner, {
                  runId: run.id,
                  kind: "file",
                  status: "pending",
                  reason: "review_replies",
                  summary: care.files.find((file) => file.artifactId === artifactId)?.name ?? "",
                  artifactId,
                }),
              ];
          if (!body) await jobs.enqueueIn(tx, customerActionJob(id));
        }
      if (!body && !failed) return { body: "", sourceMessageId: null };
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
 * Whether a row must not reach its customer: it is the bot's word in a chat the owner answers now
 * or on a channel they switched it off for, or they have unlinked the business account it would
 * go out through.
 */
export async function sendStopped(
  prisma: Pick<PrismaClient, "customerChannel" | "message" | "messagingIdentity">,
  row: {
    kind: string;
    idempotencyKey: string;
    sourceMessageId: string | null;
    threadId: string | null;
  },
): Promise<boolean> {
  if (row.kind !== "team") return false;
  // Its chat went with a deleted bot; nobody is there to speak for the shop.
  const orphan = row.threadId?.includes(":biz:") === true;
  if (!row.sourceMessageId) return orphan;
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
              bot: { select: { archivedAt: true } },
            },
          },
        },
      },
    },
  });
  const chat = source?.thread.externalConversation;
  if (!chat) return orphan;
  if (chat.bot.archivedAt) return true;
  const business = chat.workspaceId.startsWith("biz:");
  if (!row.idempotencyKey.startsWith(CUSTOMER_REPLY_KEY)) {
    if (chat.channelPaused) return true;
    if (business && (await customerCare(prisma, chat)).replies === "off") return true;
  }
  // Zalo checks its own connection when it sends.
  if (chat.provider.startsWith("zalo") || !business) return false;
  const { provider, userId, botId } = chat;
  return !(await prisma.messagingIdentity.findFirst({
    where: { provider, userId, botId },
    select: { id: true },
  }));
}
