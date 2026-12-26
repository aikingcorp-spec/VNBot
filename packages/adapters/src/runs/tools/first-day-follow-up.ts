import type { FirstDayBotProposal, FirstDayFollowUpStage } from "@rakazo/core";
import {
  FIRST_DAY_PROPOSALS_EVENT_TYPE,
  isFirstDayClosingChoiceBlock,
  normalizeFirstDayProposals,
} from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { storedMessageBlocks } from "@rakazo/db";
import { firstDayProposalNotes } from "./first-day-proposals.tool-definition.js";

export type FirstDayFollowUpState = {
  firstDayRunId: string;
  stage: FirstDayFollowUpStage;
  proposals: FirstDayBotProposal[];
};

export type FirstDayFollowUpInput = {
  spaceId: string;
  threadId: string;
  botId: string;
  runId: string;
  userId: string;
  trigger: string;
  ownerStartedRun: boolean;
  messagingChannelRun: boolean;
  groupId: string | null;
  isFirstDayTask: boolean;
};

/**
 * Reads structured bot proposals persisted by a completed first-day run in the same Space/thread.
 * Returns an empty array when the run recorded none (fallback: no closing buttons).
 */
export async function loadFirstDayProposals(
  prisma: Pick<PrismaClient, "event">,
  scope: { spaceId: string; threadId: string; botId: string; runId: string },
): Promise<FirstDayBotProposal[]> {
  const event = await prisma.event.findFirst({
    where: {
      spaceId: scope.spaceId,
      threadId: scope.threadId,
      botId: scope.botId,
      runId: scope.runId,
      type: FIRST_DAY_PROPOSALS_EVENT_TYPE,
    },
    orderBy: { seq: "desc" },
    select: { payload: true },
  });
  if (!event?.payload || typeof event.payload !== "object") return [];
  const raw = (event.payload as { proposals?: unknown }).proposals;
  const parsed = firstDayProposalNotes.safeParse(raw);
  return parsed.success ? normalizeFirstDayProposals(parsed.data) : [];
}

/**
 * Derives whether this turn is the short follow-up right after a completed first-day report.
 * Uses only existing run, event, and message rows (scoped strictly to the same Space, thread,
 * bot, and user) so nothing is lost if the person leaves and comes back later.
 */
export async function resolveFirstDayFollowUp(
  prisma: Pick<PrismaClient, "run" | "event" | "message">,
  input: FirstDayFollowUpInput,
): Promise<FirstDayFollowUpState | null> {
  if (
    input.isFirstDayTask ||
    input.trigger !== "user" ||
    !input.ownerStartedRun ||
    input.messagingChannelRun ||
    input.groupId !== null
  ) {
    return null;
  }

  const firstDayRun = await prisma.run.findFirst({
    where: {
      spaceId: input.spaceId,
      threadId: input.threadId,
      botId: input.botId,
      userId: input.userId,
      status: "completed",
      task: { firstDay: true },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, completedAt: true, createdAt: true },
  });
  if (!firstDayRun) return null;

  const proposals = await loadFirstDayProposals(prisma, {
    spaceId: input.spaceId,
    threadId: input.threadId,
    botId: input.botId,
    runId: firstDayRun.id,
  });
  if (proposals.length === 0) return null;

  const since = firstDayRun.completedAt ?? firstDayRun.createdAt;
  const earlierFollowUp = await prisma.run.findFirst({
    where: {
      spaceId: input.spaceId,
      threadId: input.threadId,
      botId: input.botId,
      userId: input.userId,
      id: { not: input.runId },
      status: "completed",
      trigger: "user",
      task: { firstDay: false },
      completedAt: { gte: since },
    },
    select: { id: true },
  });
  if (earlierFollowUp) return null;

  const botMessages = await prisma.message.findMany({
    where: { threadId: input.threadId, role: "bot" },
    select: { runId: true, blocks: true },
  });
  let hasAnsweredAsk = false;
  for (const message of botMessages) {
    const blocks = storedMessageBlocks(message);
    if (blocks.some(isFirstDayClosingChoiceBlock)) {
      return null;
    }
    if (
      message.runId === input.runId &&
      blocks.some((block) => block.kind === "ask" && block.status === "answered")
    ) {
      hasAnsweredAsk = true;
    }
  }

  return {
    firstDayRunId: firstDayRun.id,
    stage: hasAnsweredAsk ? "correction" : "answers",
    proposals,
  };
}
