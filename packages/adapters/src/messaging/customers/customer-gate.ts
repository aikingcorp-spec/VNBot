import type { JobPublisher } from "@rakazo/adapter-kit";
import { customerActionJob } from "@rakazo/adapter-kit";
import { unlistedContacts, unlistedFigures } from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import {
  aboutCustomer,
  CUSTOMER_REPLY_KEY,
  createCustomerAction,
  createThreadMessageInTransaction,
  customerCare,
  lockCustomerChannel,
} from "@rakazo/db";
import type { OutboundRow } from "../outbound-lane.js";
import { transferRows } from "./order-delivery.js";
import { shopProducts } from "./shop-facts.js";
import { transferText } from "./vietqr.js";

type FileRef = { messageId: string; artifactId: string };
type Words = { rows?: OutboundRow[]; body: string; sourceMessageId: string | null };

/**
 * What of a run's answer may reach a customer by itself. Its files are cut to the ones the owner
 * listed for customers, whatever the run attached. The text goes out as the bot wrote it, unless
 * the owner sends every reply themselves or the bot broke down: `hold` then records it for them
 * and returns what goes out instead.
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
      conversationId: true,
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
  if (care.replies === "off" || chat.channelPaused)
    return { files: [], hold: async () => ({ body: "", sourceMessageId: null }) };
  // The customer waits for an answer that will not come: the owner has to know.
  const failed = run.status !== "completed" && !chat.channelPaused;
  // A transfer replaces free-form model output. Neither figures nor files from the model
  // can add a second destination to the server's payment request.
  const request = failed
    ? null
    : await prisma.customerAction.findFirst({
        where: {
          externalConversationId: chat.id,
          runId: run.id,
          status: "making",
          orderCode: { not: null },
        },
        select: { id: true, orderCode: true, text: true },
      });
  if (request?.orderCode) {
    const code = request.orderCode;
    return {
      files: [],
      hold: async (tx) => {
        const quiet = { body: "", sourceMessageId: null };
        await lockCustomerChannel(tx, chat);
        const current = await customerCare(tx, chat);
        const order = await tx.shopOrder.findFirst({
          where: {
            id: code,
            externalConversationId: chat.id,
            state: "waiting",
            externalConversation: { channelPaused: false, botId: chat.botId },
          },
        });
        if (
          !order ||
          current.replies === "off" ||
          !current.receivingAccount ||
          request.text !== transferText(current.receivingAccount, order)
        ) {
          await tx.customerAction.update({
            where: { id: request.id },
            data: { status: "skipped" },
          });
          return quiet;
        }
        if (current.replies === "review") {
          await tx.customerAction.update({
            where: { id: request.id },
            data: { status: "pending", reason: "review_replies" },
          });
          await jobs.enqueueIn(tx, customerActionJob(request.id));
          return quiet;
        }
        return { ...quiet, rows: await transferRows(tx, chat, request.id, code) };
      },
    };
  }
  const payment =
    /nhan (?:duoc )?(?:tien|chuyen khoan|thanh toan|du|roi)|da nhan (?:duoc|ck)|tien (?:da )?(?:ve|vao|den)|da (?:thanh toan|chuyen khoan)|giao dich thanh cong|paid|payment (?:received|confirmed|successful)|received (?:the |your )?(?:money|payment|transfer)|so tai khoan|\bstk\b|vietqr/iu.test(
      body.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/giu, "d"),
    );
  let review = care.replies === "review" || payment;
  if (
    care.receivingAccount &&
    !review &&
    (unlistedFigures(body, []).length || unlistedContacts(body, []).length)
  ) {
    const known = [
      care.guide,
      ...care.answers.map((a) => a.answer),
      (await aboutCustomer(prisma, chat.id)) ?? "",
    ];
    const values = care.products
      ? (await shopProducts(prisma, chat)).flatMap((row) => Object.values(row).map(String))
      : [];
    review =
      unlistedContacts(body, known).length > 0 ||
      unlistedFigures(body, [...known, ...values]).length > 0;
  }
  if (!failed && !body && !(review && allowed.length)) return { files: allowed };
  if (!failed && !review) return { files: allowed };
  const { thread, provider: _, workspaceId: __, channelPaused: ___, ...owner } = chat;
  return {
    // Someone who sends every reply themselves sees its files first too.
    files: [],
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
        reason: failed ? "bot_failed" : "review_replies",
        summary: asked?.content.slice(0, 600) || body.slice(0, 200),
        ...(!failed && { text: body }),
      });
      await jobs.enqueueIn(tx, customerActionJob(id));
      // Only the bot's own line, once: a second before the owner has answered says nothing.
      if (review || !care.whenStuck || waiting > 0 || !thread)
        return { body: "", sourceMessageId: null };
      const said = await createThreadMessageInTransaction(tx, {
        threadId: thread.id,
        role: "bot",
        botId: chat.botId,
        markUnread: false,
        blocks: [{ kind: "text", text: care.whenStuck }],
      });
      return { body: care.whenStuck, sourceMessageId: said.id };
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
