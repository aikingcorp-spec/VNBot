import type {
  Actor,
  DashboardCardItem,
  DashboardCardKind,
  DashboardCardStatus,
  DashboardDismissInput,
  DashboardDismissOutput,
  DashboardListInput,
  DashboardListOutput,
  MessageBlock,
} from "@rakazo/contracts";
import { DASHBOARD_CARD_KINDS, GROUP_MEMBER_MIN } from "@rakazo/contracts";
import {
  ClientError,
  canTransitionInteractiveCard,
  dismissInteractiveCardBlock,
  isApprovalAskBlock,
  resolveInteractiveCardState,
} from "@rakazo/core";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  answerToolQuestion,
  appendEventInTransaction,
  businessVisibleWhere,
  cancelRunsInTransaction,
  changeMessageBlocks,
  contentEncryptionOf,
  lockRows,
  memberVisibleWhere,
  Prisma,
  safeIsSpaceOwner,
  storedMessageBlocks,
  THREAD_LOCK_TRANSACTION_OPTIONS,
  ToolQuestionAnswerError,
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
    nowMs: number;
  },
): ClassifiedBlock | null {
  const state = resolveInteractiveCardState(block, {
    runId: context.runId,
    runStatus: context.runStatus,
    nowMs: context.nowMs,
  });
  if (!state) return null;
  if (block.kind === "choice" && state === "dismissed") return null;

  const status: DashboardCardStatus = state === "pending" ? "pending" : "resolved";
  const ownsRun = !context.runUserId || context.runUserId === context.viewerUserId;

  // These cards of another member's run cannot be answered or dismissed by this viewer, so keep
  // them out of their Pending approval queue instead of showing a card that refuses both.
  if (
    status === "pending" &&
    !ownsRun &&
    (block.kind === "ask" || block.kind === "tool_question" || block.kind === "mcp_approval")
  ) {
    return null;
  }

  switch (block.kind) {
    case "ask":
      return {
        kind: "ask",
        status,
        title: block.text,
        canAnswer: status === "pending" && ownsRun,
      };
    case "choice":
      return {
        kind: "choice",
        status,
        title: block.question,
        canAnswer: status === "pending",
      };
    case "mcp_approval":
      return {
        kind: "mcp_approval",
        status,
        title: block.name,
        canAnswer: status === "pending",
      };
    case "app_connect":
      return {
        kind: "app_connect",
        status,
        title: block.name,
        canAnswer: status === "pending",
      };
    case "tool_question":
      return {
        kind: "tool_question",
        status,
        title: block.question.message,
        canAnswer: status === "pending" && ownsRun,
      };
    default:
      return null;
  }
}

export function extractDashboardCardsFromMessage(
  message: DashboardMessageSource,
  viewerUserId: string,
  nowMs = Date.now(),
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
      nowMs,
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

function visibleDashboardThreadsWhere(actor: Actor, spaceOwner: boolean): Prisma.ThreadWhereInput {
  const visibleBot = visibleBotWhere(actor.userId, spaceOwner);
  return {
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
  };
}

export async function listDashboardCards(
  prisma: PrismaClient,
  actor: Actor,
  input?: DashboardListInput,
): Promise<DashboardListOutput> {
  const statusFilter: DashboardCardStatus = input?.status ?? "pending";
  const botIdFilter = input?.botId;
  const limit = input?.limit ?? 50;

  const spaceOwner = await safeIsSpaceOwner(prisma, actor);
  const threads = await prisma.thread.findMany({
    where: visibleDashboardThreadsWhere(actor, spaceOwner),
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

function isDashboardCardKind(kind: string): kind is DashboardCardKind {
  return (DASHBOARD_CARD_KINDS as readonly string[]).includes(kind);
}

/**
 * Transitions a pending interactive card to `dismissed` directly from the Dashboard, cancelling
 * its waiting run (for `ask`) or declining its live prompt (for `tool_question`). Idempotent
 * when the card is already settled.
 */
export async function dismissDashboardCard(
  deps: { prisma: PrismaClient; events: ThreadEvents },
  actor: Actor,
  input: DashboardDismissInput,
): Promise<DashboardDismissOutput> {
  const spaceOwner = await safeIsSpaceOwner(deps.prisma, actor);
  const message = await deps.prisma.message.findFirst({
    where: {
      id: input.messageId,
      role: "bot",
      thread: visibleDashboardThreadsWhere(actor, spaceOwner),
    },
    select: {
      id: true,
      threadId: true,
      botId: true,
      runId: true,
      blocks: true,
      thread: {
        select: {
          botId: true,
          memberBotId: true,
          groupId: true,
          group: {
            select: {
              members: {
                where: { bot: { archivedAt: null } },
                select: { botId: true },
              },
            },
          },
        },
      },
    },
  });
  if (
    !message ||
    (message.thread.groupId !== null &&
      (message.thread.group?.members.length ?? 0) < GROUP_MEMBER_MIN) ||
    !canReadThreadBlocks(message.blocks, actor.userId)
  ) {
    throw new ClientError("NOT_FOUND", "Card not found.");
  }

  const blocks = storedMessageBlocks(message);
  const block = blocks[input.blockIndex];
  if (!block || !isDashboardCardKind(block.kind)) {
    throw new ClientError("NOT_FOUND", "Card not found.");
  }

  const run = message.runId
    ? await deps.prisma.run.findFirst({
        where: { id: message.runId, spaceId: actor.spaceId },
        select: { id: true, status: true, userId: true, botId: true },
      })
    : null;

  const ownsRun = !run?.userId || run.userId === actor.userId;
  if (
    !ownsRun &&
    (block.kind === "ask" || block.kind === "tool_question" || block.kind === "mcp_approval")
  ) {
    throw new ClientError(
      "FORBIDDEN",
      "Only the person who started this run can dismiss this card.",
    );
  }

  const state = resolveInteractiveCardState(block, {
    runId: message.runId,
    runStatus: run?.status ?? null,
    nowMs: Date.now(),
  });
  if (!state || !canTransitionInteractiveCard(state, "dismiss")) {
    return { ok: true, status: "already_resolved" };
  }

  if (block.kind === "tool_question" && run?.status === "running") {
    try {
      const committed = await answerToolQuestion(deps.prisma, {
        spaceId: actor.spaceId,
        threadId: message.threadId,
        messageId: message.id,
        userId: actor.userId,
        action: "decline",
      });
      if (committed) await deps.events.notify(committed.threadId, committed.seq);
      await deps.events.publishSpaceChange?.(actor.spaceId, "runs");
      return { ok: true, status: "dismissed" };
    } catch (error) {
      if (error instanceof ToolQuestionAnswerError) {
        return { ok: true, status: "already_resolved" };
      }
      throw error;
    }
  }

  await contentEncryptionOf(deps.prisma)?.ring.all(actor.spaceId);
  const committed = await deps.prisma.$transaction(async (tx) => {
    await lockRows(tx, { threads: message.threadId });
    const lockedMessage = await tx.message.findUnique({
      where: { id: message.id },
      select: { id: true, threadId: true, botId: true, runId: true, blocks: true },
    });
    if (!lockedMessage) return { status: "already_resolved" as const, seq: null };

    const lockedBlocks = storedMessageBlocks(lockedMessage);
    const lockedBlock = lockedBlocks[input.blockIndex];
    if (!lockedBlock || !isDashboardCardKind(lockedBlock.kind)) {
      return { status: "already_resolved" as const, seq: null };
    }

    const lockedRun = lockedMessage.runId
      ? await tx.run.findFirst({
          where: { id: lockedMessage.runId, spaceId: actor.spaceId },
          select: { id: true, status: true, userId: true, botId: true, threadId: true },
        })
      : null;

    if (
      lockedRun?.userId &&
      lockedRun.userId !== actor.userId &&
      (lockedBlock.kind === "ask" ||
        lockedBlock.kind === "tool_question" ||
        lockedBlock.kind === "mcp_approval")
    ) {
      throw new ClientError(
        "FORBIDDEN",
        "Only the person who started this run can dismiss this card.",
      );
    }

    const currentState = resolveInteractiveCardState(lockedBlock, {
      runId: lockedMessage.runId,
      runStatus: lockedRun?.status ?? null,
      nowMs: Date.now(),
    });
    if (!currentState || !canTransitionInteractiveCard(currentState, "dismiss")) {
      return { status: "already_resolved" as const, seq: null };
    }

    let messageToUpdate = lockedMessage;
    let cancelledWaitingAsk = false;
    let cancelledRun: typeof lockedRun | undefined;
    if (lockedBlock.kind === "ask" && lockedRun?.status === "waiting_input") {
      [cancelledRun] = await cancelRunsInTransaction(tx, [lockedRun], new Date());
      cancelledWaitingAsk = true;
      const refreshed = await tx.message.findUnique({
        where: { id: message.id },
        select: { id: true, threadId: true, botId: true, runId: true, blocks: true },
      });
      if (refreshed) messageToUpdate = refreshed;
    }

    let index = 0;
    const updated = changeMessageBlocks(messageToUpdate, (candidate) => {
      const currentIndex = index;
      index += 1;
      if (currentIndex !== input.blockIndex) return candidate;
      if (cancelledWaitingAsk && candidate.kind === "ask") {
        // cancelRunsInTransaction marks open ask blocks expired; record this explicit clear as dismissed.
        const { expired: _expired, ...rest } = candidate;
        return {
          ...rest,
          status: "answered",
          dismissed: true,
          ...(isApprovalAskBlock(candidate) ? { answer: "deny" } : {}),
        };
      }
      return dismissInteractiveCardBlock(candidate) ?? candidate;
    });
    if (!updated) return { status: "already_resolved" as const, seq: null };

    await tx.message.update({
      where: { id: message.id },
      data: { blocks: updated.stored },
    });

    const eventBotId =
      lockedMessage.botId ?? lockedRun?.botId ?? message.thread.botId ?? message.thread.memberBotId;
    if (!eventBotId) return { status: "dismissed" as const, seq: null };

    const event = await appendEventInTransaction(tx, {
      spaceId: actor.spaceId,
      threadId: message.threadId,
      botId: eventBotId,
      ...(lockedMessage.runId ? { runId: lockedMessage.runId } : {}),
      allowCancelledRun: true,
      type: "thread.message.updated",
      payload: { messageId: message.id, role: "bot", blocks: updated.blocks },
    });
    // Open chats drop Stop on run.cancelled. As with Stop, not for a helper in a thread of its
    // own: in the chat it would read as the bot stopping.
    if (cancelledRun?.threadId !== message.threadId) {
      return { status: "dismissed" as const, seq: event.seq };
    }
    const stopped = await appendEventInTransaction(tx, {
      spaceId: actor.spaceId,
      threadId: message.threadId,
      botId: cancelledRun.botId,
      runId: cancelledRun.id,
      type: "run.cancelled",
      payload: {},
    });
    return { status: "dismissed" as const, seq: stopped.seq };
  }, THREAD_LOCK_TRANSACTION_OPTIONS);

  if (committed.seq !== null) await deps.events.notify(message.threadId, committed.seq);
  if (committed.status === "dismissed") {
    await deps.events.publishSpaceChange?.(actor.spaceId, "runs");
  }
  return { ok: true, status: committed.status };
}
