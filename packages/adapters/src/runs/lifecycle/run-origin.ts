import type { MessageBlock } from "@rakazo/contracts";
import {
  BACKGROUND_HELPER_TRIGGER,
  HELPER_RESULT_TRIGGER,
  isQuestionAskBlock,
  RUN_ORIGIN_UNAUTHORIZED_ERROR,
  stuckWorkStatusMessages,
} from "@rakazo/core";
import type { PrismaClient, Run } from "@rakazo/db";
import { readMessageBlocks, storedMessageBlocks } from "@rakazo/db";

type RunOrigin = Pick<
  Run,
  "id" | "botId" | "spaceId" | "userId" | "trigger" | "delegatedFromRunId"
>;

export class RunOriginUnauthorizedError extends Error {
  constructor() {
    super(RUN_ORIGIN_UNAUTHORIZED_ERROR);
    this.name = "RunOriginUnauthorizedError";
  }
}

export function isDelegatedRun(trigger: string): boolean {
  return trigger === BACKGROUND_HELPER_TRIGGER || trigger === HELPER_RESULT_TRIGGER;
}

/** Missing blocks may hide a private answer. In either case a group cannot receive it. */
export function containsPrivateAnswer(message: { id: string; blocks: unknown }) {
  const { blocks, intact } = readMessageBlocks(message);
  return !intact || blocks.some((block) => block.kind === "ask" && block.status === "answered");
}

export function isTypedAnswerBlock(block: MessageBlock): boolean {
  return block.kind === "ask" && block.status === "answered" && Boolean(block.answerMessageId);
}

function isAnsweredQuestionBlock(block: MessageBlock): boolean {
  return (
    block.kind === "ask" &&
    isQuestionAskBlock(block) &&
    !block.settingsUpdate &&
    block.status === "answered" &&
    !block.dismissed &&
    !block.expired &&
    Boolean(block.answer?.trim())
  );
}

async function hasBotReplyBlock(
  loadReplies: () => Promise<Array<{ id: string; blocks: unknown }>>,
  predicate: (block: MessageBlock) => boolean,
): Promise<boolean> {
  const replies = await loadReplies();
  return replies.some((reply) => storedMessageBlocks(reply).some(predicate));
}

/** Resolve the conversation that authorized delegation, including after restart or a result wake. */
export async function loadRunOrigin(prisma: PrismaClient, run: RunOrigin) {
  if (!isDelegatedRun(run.trigger)) return null;
  let id = run.delegatedFromRunId;
  let reportedHelperIds: string[] | undefined;
  for (let depth = 0; id && depth < 2; depth++) {
    const origin = await prisma.run.findFirst({
      where: { id, botId: run.botId, spaceId: run.spaceId, userId: run.userId },
      include: {
        thread: {
          include: {
            group: {
              select: {
                archivedAt: true,
                members: { where: { botId: run.botId }, select: { botId: true } },
              },
            },
          },
        },
        sourceMessage: true,
      },
    });
    if (!origin) return null;
    let repliesPromise: Promise<Array<{ id: string; blocks: unknown }>> | undefined;
    const loadReplies = () =>
      (repliesPromise ??= prisma.message.findMany({
        where: { runId: origin.id, threadId: origin.threadId, role: "bot" },
        select: { id: true, blocks: true },
      }));
    const reportedHelper =
      run.trigger === HELPER_RESULT_TRIGGER &&
      origin.trigger === BACKGROUND_HELPER_TRIGGER &&
      origin.helperReport === run.id;
    const expiredHelper = reportedHelper && stuckWorkStatusMessages().includes(origin.error ?? "");
    if (origin.status === "cancelled" && !expiredHelper) {
      // Typing an answer retires a waiting parent, without revoking its delegated work.
      if (!(await hasBotReplyBlock(loadReplies, isTypedAnswerBlock))) return null;
    }
    if (
      origin.thread?.groupId &&
      (!origin.thread.group ||
        origin.thread.group.archivedAt ||
        !origin.thread.group.members.length)
    )
      return null;
    if (reportedHelper && origin.delegatedFromRunId) {
      // The linked helper carries the existing authorization chain. Include only siblings
      // in this particular report, since a resumed helper can answer separately later.
      const helpers = await prisma.run.findMany({
        where: {
          trigger: BACKGROUND_HELPER_TRIGGER,
          delegatedFromRunId: origin.delegatedFromRunId,
          botId: run.botId,
          spaceId: run.spaceId,
          userId: run.userId,
          helperReport: run.id,
        },
        select: { id: true },
      });
      reportedHelperIds = helpers.map(({ id }) => id);
    }
    if (!isDelegatedRun(origin.trigger)) {
      const conversation = { ...origin, ...(reportedHelperIds ? { reportedHelperIds } : {}) };
      if (!origin.sourceMessage) {
        if (
          origin.trigger === "user" &&
          (await hasBotReplyBlock(loadReplies, isAnsweredQuestionBlock))
        )
          return conversation;
        if (["user", "follow_up", "messaging"].includes(origin.trigger)) return null;
      }
      return conversation;
    }
    id = origin.delegatedFromRunId;
  }
  return null;
}
