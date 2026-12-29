import type {
  Actor,
  DashboardCardItem,
  DashboardCardKind,
  DashboardCardStatus,
  DashboardListInput,
  DashboardListOutput,
  MessageBlock,
} from "@rakazo/contracts";
import { DASHBOARD_CARD_KINDS, GROUP_MEMBER_MIN } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import {
  businessVisibleWhere,
  memberVisibleWhere,
  Prisma,
  safeIsSpaceOwner,
  storedMessageBlocks,
  visibleBotWhere,
} from "@rakazo/db";
import { canReadThreadBlocks } from "./thread-message-pages.js";

const PENDING_MESSAGE_SCAN = 500;
const RESOLVED_MESSAGE_SCAN = 250;

type DashboardBotSummary = { id: string; name: string; color: string };

type DashboardMessageSource = {
  id: string;
  seq: number;
  threadId: string;
  runId: string | null;
  createdAt: Date;
  blocks: unknown;
  authorBot?: DashboardBotSummary;
  run: {
    status: string;
    trigger: string;
    userId: string;
    bot?: DashboardBotSummary | null;
  } | null;
  thread: {
    botId: string | null;
    memberBotId?: string | null;
    groupId: string | null;
    group: { name: string } | null;
    bot: DashboardBotSummary | null;
    memberBot?: DashboardBotSummary | null;
  };
};

type ClassifiedBlock = {
  kind: DashboardCardKind;
  status: DashboardCardStatus;
  title: string;
  canAnswer: boolean;
};

function classifyDashboardBlock(
  block: MessageBlock,
  context: {
    runId: string | null;
    runStatus: string | null;
    runUserId: string | null;
    viewerUserId: string;
  },
): ClassifiedBlock | null {
  switch (block.kind) {
    case "ask": {
      const resolved =
        block.status === "answered" || Boolean(block.expired) || Boolean(block.dismissed);
      const status: DashboardCardStatus = resolved ? "resolved" : "pending";
      const canAnswer =
        status === "pending" &&
        Boolean(context.runId) &&
        context.runStatus === "waiting_input" &&
        (!context.runUserId || context.runUserId === context.viewerUserId);
      return { kind: "ask", status, title: block.text, canAnswer };
    }
    case "choice": {
      if (block.answerId === "_dismissed") return null;
      const sent = new Set(block.sentOptionIds);
      const finished = block.sendOnClick && block.options.every((option) => sent.has(option.id));
      const status: DashboardCardStatus = block.answerId || finished ? "resolved" : "pending";
      return {
        kind: "choice",
        status,
        title: block.question,
        canAnswer: status === "pending",
      };
    }
    case "mcp_approval": {
      const status: DashboardCardStatus = block.status === "pending" ? "pending" : "resolved";
      return {
        kind: "mcp_approval",
        status,
        title: block.name,
        canAnswer: status === "pending",
      };
    }
    case "app_connect": {
      const status: DashboardCardStatus = block.status === "pending" ? "pending" : "resolved";
      return {
        kind: "app_connect",
        status,
        title: block.name,
        canAnswer: status === "pending",
      };
    }
    case "tool_question": {
      const status: DashboardCardStatus = block.status === "pending" ? "pending" : "resolved";
      const canAnswer =
        status === "pending" &&
        Boolean(context.runId) &&
        (!context.runUserId || context.runUserId === context.viewerUserId);
      return {
        kind: "tool_question",
        status,
        title: block.question.message,
        canAnswer,
      };
    }
    default:
      return null;
  }
}

export function extractDashboardCardsFromMessage(
  message: DashboardMessageSource,
  viewerUserId: string,
): DashboardCardItem[] {
  const bot =
    message.run?.bot ?? message.authorBot ?? message.thread.bot ?? message.thread.memberBot ?? null;
  if (!bot || !canReadThreadBlocks(message.blocks, viewerUserId)) return [];
  const blocks = storedMessageBlocks(message);
  const items: DashboardCardItem[] = [];
  for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
    const block = blocks[blockIndex];
    if (!block) continue;
    const classified = classifyDashboardBlock(block, {
      runId: message.runId,
      runStatus: message.run?.status ?? null,
      runUserId: message.run?.userId ?? null,
      viewerUserId,
    });
    if (!classified) continue;
    items.push({
      id: `${message.id}:${blockIndex}`,
      messageId: message.id,
      seq: message.seq,
      blockIndex,
      threadId: message.threadId,
      botId: bot.id,
      botName: bot.name,
      botAvatarColor: bot.color,
      groupId: message.thread.groupId,
      groupName: message.thread.group?.name ?? null,
      runId: message.runId,
      runStatus: message.run?.status ?? null,
      trigger: message.run?.trigger ?? null,
      createdAt: message.createdAt.toISOString(),
      status: classified.status,
      kind: classified.kind,
      title: classified.title,
      block,
      canAnswer: classified.canAnswer,
    });
  }
  return items;
}

const MESSAGE_SELECT = {
  botId: true,
  id: true,
  seq: true,
  threadId: true,
  runId: true,
  createdAt: true,
  blocks: true,
  thread: {
    select: {
      botId: true,
      memberBotId: true,
      groupId: true,
      group: { select: { name: true } },
      bot: { select: { id: true, name: true, color: true } },
      memberBot: { select: { id: true, name: true, color: true } },
    },
  },
} as const satisfies Prisma.MessageSelect;

const RUN_SELECT = {
  id: true,
  status: true,
  trigger: true,
  userId: true,
  bot: { select: { id: true, name: true, color: true } },
} as const satisfies Prisma.RunSelect;

export async function listDashboardCards(
  prisma: PrismaClient,
  actor: Actor,
  input?: DashboardListInput,
): Promise<DashboardListOutput> {
  const statusFilter: DashboardCardStatus = input?.status ?? "pending";
  const botIdFilter = input?.botId;
  const limit = input?.limit ?? 50;

  const spaceOwner = await safeIsSpaceOwner(prisma, actor);
  const visibleBot = visibleBotWhere(actor.userId, spaceOwner);
  const threads = await prisma.thread.findMany({
    where: {
      spaceId: actor.spaceId,
      externalConversationId: null,
      sideChatOfMessageId: null,
      AND: [
        memberVisibleWhere(actor.userId),
        businessVisibleWhere(actor.userId),
        {
          OR: [
            { groupId: { not: null }, group: { archivedAt: null } },
            {
              memberUserId: null,
              bot: { archivedAt: null, conversationMode: { not: "private" }, AND: [visibleBot] },
            },
            {
              memberUserId: actor.userId,
              memberBot: { archivedAt: null, conversationMode: "private", AND: [visibleBot] },
            },
          ],
        },
      ],
    },
    select: {
      id: true,
      groupId: true,
      group: {
        select: {
          members: {
            where: { bot: { archivedAt: null } },
            select: { bot: { select: { id: true, name: true, color: true } } },
          },
        },
      },
    },
  });

  const openableThreads = threads.filter(
    (row) => row.groupId === null || (row.group?.members.length ?? 0) >= GROUP_MEMBER_MIN,
  );
  if (openableThreads.length === 0) return { items: [], pendingCount: 0, bots: [] };

  const threadIds = openableThreads.map((row) => row.id);
  const kinds = [...DASHBOARD_CARD_KINDS];

  const authors = new Map(
    openableThreads.map((thread) => [
      thread.id,
      new Map(thread.group?.members.map(({ bot }) => [bot.id, bot])),
    ]),
  );
  let pendingCount = 0;
  let pendingMessages = 0;
  let resolvedMessages = 0;
  const items: DashboardCardItem[] = [];
  const botsById = new Map<string, string>();
  type Candidate = { id: string; createdAt: Date; seq: number };
  let cursor: Candidate | undefined;
  // Choice answers and ask dismissal are sealed. Page through candidates until
  // enough visible messages actually qualify, including on older encrypted rows.
  while (
    pendingMessages < PENDING_MESSAGE_SCAN ||
    (statusFilter === "resolved" && resolvedMessages < RESOLVED_MESSAGE_SCAN)
  ) {
    const pendingOnly = statusFilter === "pending" || resolvedMessages >= RESOLVED_MESSAGE_SCAN;
    const rows: Candidate[] = await prisma.$queryRaw<Candidate[]>`
      SELECT m.id, m."createdAt", m.seq
      FROM messages m
      WHERE m."threadId" = ANY(${threadIds}::text[])
        AND m.role = 'bot'
        ${cursor ? Prisma.sql`AND (m."createdAt",m.seq,m.id) < (${cursor.createdAt},${cursor.seq},${cursor.id})` : Prisma.empty}
        AND jsonb_typeof(m.blocks::jsonb) = 'array'
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(m.blocks::jsonb) AS blk
          WHERE blk->>'kind' = ANY(${kinds}::text[])
            ${
              pendingOnly
                ? Prisma.sql`AND COALESCE(blk->>'status','pending') = 'pending'
              AND blk->>'answerId' IS NULL
              AND COALESCE(blk->>'expired','false') <> 'true'
              AND COALESCE(blk->>'dismissed','false') <> 'true'`
                : Prisma.empty
            }
        )
      ORDER BY m."createdAt" DESC, m.seq DESC, m.id DESC
      LIMIT ${PENDING_MESSAGE_SCAN}
    `;
    if (!rows.length) break;
    const messages = await prisma.message.findMany({
      where: { id: { in: rows.map((row) => row.id) } },
      orderBy: [{ createdAt: "desc" }, { seq: "desc" }, { id: "desc" }],
      select: MESSAGE_SELECT,
    });
    const runIds = [
      ...new Set(messages.flatMap((message) => (message.runId ? [message.runId] : []))),
    ];
    const runs = runIds.length
      ? await prisma.run.findMany({
          where: { id: { in: runIds } },
          select: RUN_SELECT,
        })
      : [];
    const runById = new Map(runs.map((run) => [run.id, run]));
    for (const message of messages) {
      const run = message.runId ? (runById.get(message.runId) ?? null) : null;
      const authorBot = message.botId
        ? authors.get(message.threadId)?.get(message.botId)
        : undefined;
      const cards = extractDashboardCardsFromMessage({ ...message, run, authorBot }, actor.userId);
      const pending = cards.filter((card) => card.status === "pending");
      const resolved = cards.filter((card) => card.status === "resolved");
      if (pending.length && ++pendingMessages <= PENDING_MESSAGE_SCAN)
        pendingCount += pending.length;
      if (resolved.length) resolvedMessages++;
      const showPending = statusFilter === "pending";
      if (
        showPending
          ? pendingMessages > PENDING_MESSAGE_SCAN
          : resolvedMessages > RESOLVED_MESSAGE_SCAN
      )
        continue;
      for (const card of showPending ? pending : resolved) {
        botsById.set(card.botId, card.botName);
        if (botIdFilter && card.botId !== botIdFilter) continue;
        if (items.length < limit) items.push(card);
      }
    }
    if (rows.length < PENDING_MESSAGE_SCAN) break;
    cursor = rows.at(-1);
  }

  const bots = [...botsById.entries()].map(([id, name]) => ({ id, name }));
  return { items, pendingCount, bots };
}
