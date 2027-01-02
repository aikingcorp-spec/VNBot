import type { AgentRunModel, AgentRuntime } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import { MessageBlock } from "@rakazo/contracts";
import {
  ACTIVE_RUN_STATUSES,
  chatSuggestionExchange,
  deadlineSignal,
  isCallClientNonce,
  keysetTake,
  withAbort,
} from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { accountPreferencesChangesScope, readMessageBlocks } from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { generateChatSuggestions } from "./chat-suggestion-generation.js";
import { resolveThreadTarget } from "./thread-target.js";

const MAX_IGNORES = 10;
const TIMEOUT_MS = 12_000;
const MAX_AGE_MS = 10 * 60_000;
const MAX_REPLY_ROWS = 40;
type Reply = { threadId: string; messageId: string };
type Lookup = Reply & { botId?: string; groupId?: string };
type ModelChoice = { provider: string | null; modelId: string | null; credentialId: string | null };
type Dependencies = {
  prisma: PrismaClient;
  events: { publishSpaceChange?: (scope: string, kind: "preferences") => Promise<void> };
  runtime: AgentRuntime;
  resolveModel: (actor: Actor, choice: ModelChoice) => Promise<AgentRunModel | undefined>;
  timeoutMs?: number;
};

function checkedBlocks(message: { id: string; blocks: unknown }) {
  const stored = readMessageBlocks(message);
  const parsed = MessageBlock.array().safeParse(stored.blocks);
  return stored.intact && parsed.success ? parsed.data : undefined;
}

export function createChatSuggestions(deps: Dependencies) {
  const { prisma } = deps;

  async function get(actor: Actor, input: Lookup, requestSignal?: AbortSignal) {
    const signal = deadlineSignal(deps.timeoutMs ?? TIMEOUT_MS, requestSignal);
    try {
      const target = await resolveThreadTarget(prisma, actor, input);
      if (input.threadId !== target.threadId || !(await enabled(prisma, actor))) return [];
      const reply = await eligibleReply(prisma, actor, input);
      if (!reply) return [];
      signal.throwIfAborted();
      const scope = { userId: actor.userId, spaceId: actor.spaceId };
      // A unique insert survives a restart, simultaneous tabs and provider failures.
      const row = { ...scope, messageId: input.messageId };
      const inserted = await prisma.chatSuggestion.createMany({
        data: { ...row, status: "started" },
        skipDuplicates: true,
      });
      if (!inserted.count) return [];
      const model = await withAbort(deps.resolveModel(actor, reply.model), signal);
      if (!model || !(await enabled(prisma, actor)) || !(await stillLatest(prisma, input)))
        return [];
      const suggestions = await withAbort(
        generateChatSuggestions(
          deps,
          { ...scope, botId: reply.botId },
          input.messageId,
          reply.exchange,
          model,
          signal,
        ),
        signal,
      );
      if (
        !suggestions.length ||
        !(await enabled(prisma, actor)) ||
        !(await stillLatest(prisma, input))
      ) {
        return [];
      }
      signal.throwIfAborted();
      await prisma.chatSuggestion.updateMany({ where: row, data: { status: "ready" } });
      return suggestions;
    } catch (error) {
      if (!signal.aborted)
        getLogger().debug("chat suggestions unavailable", {
          kind: error instanceof Error ? error.name : "unknown",
        });
      return [];
    }
  }

  async function feedback(actor: Actor, input: Reply & { used: boolean }) {
    const disabled = await prisma.$transaction(async (tx) => {
      const updated = await tx.chatSuggestion.updateMany({
        where: {
          messageId: input.messageId,
          userId: actor.userId,
          spaceId: actor.spaceId,
          status: "ready",
          message: { threadId: input.threadId },
        },
        data: { status: input.used ? "used" : "ignored" },
      });
      if (!updated.count) return false;
      await tx.user.updateMany({
        where: { id: actor.userId, chatSuggestions: true },
        data: { ignoredChatSuggestions: input.used ? 0 : { increment: 1 } },
      });
      if (input.used) return false;
      const stopped = await tx.user.updateMany({
        where: {
          id: actor.userId,
          chatSuggestions: true,
          ignoredChatSuggestions: { gte: MAX_IGNORES },
        },
        data: { chatSuggestions: false },
      });
      return stopped.count > 0;
    });
    if (disabled) {
      await bestEffort(
        "publish chat suggestions preference",
        deps.events.publishSpaceChange?.(
          accountPreferencesChangesScope(actor.userId),
          "preferences",
        ),
      );
    }
    return { disabled };
  }

  return { get, feedback };
}

async function enabled(prisma: PrismaClient, actor: Actor) {
  const user = await prisma.user.findUnique({
    where: { id: actor.userId },
    select: { chatSuggestions: true },
  });
  return user?.chatSuggestions === true;
}

async function stillLatest(prisma: PrismaClient, input: Reply) {
  const [last, active] = await Promise.all([
    prisma.message.findFirst({
      where: { threadId: input.threadId },
      orderBy: { seq: "desc" },
      select: { id: true },
    }),
    prisma.run.findFirst({
      where: { threadId: input.threadId, status: { in: [...ACTIVE_RUN_STATUSES] } },
      select: { id: true },
    }),
  ]);
  return !active && last?.id === input.messageId;
}

async function eligibleReply(prisma: PrismaClient, actor: Actor, input: Lookup) {
  const reply = await prisma.message.findFirst({
    where: {
      id: input.messageId,
      threadId: input.threadId,
      role: "bot",
      createdAt: { gte: new Date(Date.now() - MAX_AGE_MS) },
      thread: {
        spaceId: actor.spaceId,
        externalConversationId: null,
        sideChatOfMessageId: null,
        helperBotId: null,
      },
    },
    select: { id: true, runId: true, seq: true, blocks: true },
  });
  if (!reply?.runId || !(await stillLatest(prisma, input))) return;
  const run = await prisma.run.findFirst({
    where: {
      id: reply.runId,
      spaceId: actor.spaceId,
      userId: actor.userId,
      threadId: input.threadId,
      trigger: "user",
      status: "completed",
      routineId: null,
      delegatedFromRunId: null,
      externalMessage: null,
    },
    select: {
      botId: true,
      modelProvider: true,
      modelId: true,
      sourceMessageId: true,
      bot: { select: { modelCredentialId: true, modelProvider: true, modelId: true } },
    },
  });
  if (!run?.sourceMessageId) return;
  const request = await prisma.message.findFirst({
    where: { threadId: input.threadId, role: "user", seq: { lt: reply.seq } },
    orderBy: { seq: "desc" },
    select: {
      id: true,
      blocks: true,
      seq: true,
      authorUserId: true,
      clientNonce: true,
      replyTo: { select: { botId: true, threadId: true, role: true } },
      externalTranscriptFor: { select: { id: true } },
    },
  });
  if (
    request?.id !== run.sourceMessageId ||
    request.authorUserId !== actor.userId ||
    request.externalTranscriptFor ||
    isCallClientNonce(request.clientNonce) ||
    (input.groupId &&
      (request.replyTo?.botId !== run.botId ||
        request.replyTo?.threadId !== input.threadId ||
        request.replyTo?.role !== "bot"))
  )
    return;
  const runRows = await prisma.message.findMany({
    where: { threadId: input.threadId, runId: reply.runId, role: "bot", seq: { gt: request.seq } },
    select: { id: true, blocks: true },
    take: keysetTake(MAX_REPLY_ROWS),
  });
  if (runRows.length > MAX_REPLY_ROWS) return;
  const blocks = runRows.map(checkedBlocks);
  const requestBlocks = checkedBlocks(request);
  const replyBlocks = checkedBlocks(reply);
  if (!requestBlocks || !replyBlocks || blocks.some((item) => !item)) return;
  const exchange = chatSuggestionExchange(
    { role: "user", blocks: requestBlocks },
    { role: "bot", blocks: replyBlocks },
    blocks.flatMap((item) => item ?? []),
  );
  if (!exchange) return;
  const provider = run.modelProvider ?? run.bot.modelProvider;
  return {
    botId: run.botId,
    exchange,
    model: {
      provider,
      modelId: run.modelId ?? run.bot.modelId,
      credentialId: provider === run.bot.modelProvider ? run.bot.modelCredentialId : null,
    },
  };
}
