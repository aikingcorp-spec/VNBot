import {
  canonicalPiProviderId,
  MCP_APP_MIME_TYPE,
  MessageBlock,
  ThinkingLevelSchema,
} from "@rakazo/contracts";
import {
  BACKGROUND_HELPER_TRIGGER,
  HELPER_RESULT_TRIGGER,
  isApprovalAskBlock,
  isConversationalRun,
  isRunWaitingOnUser,
  isRunWorking,
  PENDING_HELPER_REPORT,
  QUEUE_HOLDING_RUN_STATUSES,
  STOPPED_HELPER_RESULT,
  stuckWorkStatusMessages,
} from "@rakazo/core";
import type { Prisma } from "@rakazo/db";
import {
  appendEventInTransaction,
  assertRunCanWriteHistory,
  businessChatMember,
  changeMessageBlocks,
  createThreadMessageInTransaction,
  loadRunSourceAttachmentMessages,
  reportJsonColumnOnce,
  storedMessageBlocks,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { withoutDeclinedModels } from "../models/model-ai-recipient.js";
import { resolveModelChoice } from "../models/model-choice.js";
import {
  PINNED_PROVIDER_NOT_CONNECTED,
  validateBotModelChange,
} from "../models/model-selection.js";
import type { RunContext } from "../runs/assembly/run-context.js";
import { chatResourceScope } from "../runs/assembly/run-context.js";
import { runLeaseFor } from "../runs/assembly/run-messages.js";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import { containsPrivateAnswer, isTypedAnswerBlock } from "../runs/lifecycle/run-origin.js";
import { fleetPrepareDeps } from "../runs/turn/run-model.js";
import { wakeRun } from "../runs/wakeups/wake-run.js";
import { listPiCatalog } from "../runtime/pi/models/pi-models.js";
import { helperResultText, maxParallelSubagents } from "../runtime/pi/tools/pi-runtime-subagent.js";
import {
  backgroundHelperLimitNote,
  HELPER_MODEL_DECLINED,
  HELPER_MODEL_OVERRIDE_UNAVAILABLE,
  helperPrompt,
  helperReportPrompt,
  SUBAGENT_DELEGATION_UNAVAILABLE,
  startedNote,
} from "./background-helpers.prompt.js";

const RESULT_LIMIT = 12_000;
/** Stop reached a terminal helper before its worker returned the card. */
export const SUPPRESSED_HELPER_REPORT = "suppressed";
/**
 * A helper works unattended through one long turn, so nothing else bounds it: no person ends it,
 * and a model with a large window would carry every tool result whole until that window fills.
 */
export const HELPER_RUN_LIMITS = { contextBudgetTokens: 128_000, wrapUpAfterToolCalls: 60 };

type HelperDeps = Pick<ExecutorDeps, "prisma"> & {
  events: Pick<ExecutorDeps["events"], "notify">;
  jobs: Pick<ExecutorDeps["jobs"], "enqueue">;
};
type HelperBlock = Extract<MessageBlock, { kind: "subagent" }>;

/** Delegation has one behavior in every conversation, without recursive result chains. */
export function backgroundHelpersAllowed(turn: { trigger: string }): boolean {
  return turn.trigger !== HELPER_RESULT_TRIGGER && isConversationalRun(turn.trigger);
}

/** A run that cannot start helpers is not offered them, and only one that talks can stop them. */
export function helperToolAllowed(tool: string, trigger: string): boolean {
  if (tool === "run_subagent") return backgroundHelpersAllowed({ trigger });
  return tool !== "stop_subagent" || isConversationalRun(trigger);
}

/** A catalog provider id, including the stored Azure alias. Display labels are not ids. */
function isCatalogProviderId(provider: string): boolean {
  const canonical = canonicalPiProviderId(provider);
  return listPiCatalog().some((entry) => entry.provider === canonical);
}

/**
 * Resolve a caller-supplied pair before a helper exists. The model id is the query, and a
 * `provider/id` string matches the catalog. The provider filter is only a catalog id: a display
 * label would match no connection and then be returned unchanged.
 */
async function resolveHelperModelPin(
  ctx: RunContext,
  modelProvider: string,
  modelId: string,
): Promise<{ provider: string; model: string } | { error: string }> {
  const prepared = await fleetPrepareDeps(ctx.deps, {
    userId: ctx.run.userId,
    spaceId: ctx.run.spaceId,
  });
  const deps = { prisma: prepared.prisma, ...prepared.modelChange };
  const scope = { userId: ctx.run.userId, spaceId: ctx.run.spaceId };
  const chosen = await resolveModelChoice(deps, scope, {
    model: modelId,
    ...(isCatalogProviderId(modelProvider) ? { provider: modelProvider } : {}),
  });
  if (!chosen.ok) return { error: chosen.error };
  const validated = await validateBotModelChange(deps, {
    ...scope,
    provider: chosen.provider,
    model: chosen.model,
  });
  if (!validated.ok) return { error: validated.error };
  if (!validated.provider || !validated.model) return { error: PINNED_PROVIDER_NOT_CONNECTED };
  const choice = { provider: validated.provider, modelId: validated.model };
  if (!(await withoutDeclinedModels(ctx.deps, scope, [choice])).length)
    return { error: HELPER_MODEL_DECLINED };
  return { provider: validated.provider, model: validated.model };
}

export async function startBackgroundHelper(
  ctx: RunContext,
  input: {
    name: string;
    task: string;
    instructions: string;
    modelProvider: string;
    modelId: string;
    thinkingLevel?: string;
    executionId: string;
    effectKey: string;
  },
) {
  const { deps, run, runId, bot, thread } = ctx;
  if (!backgroundHelpersAllowed(run)) {
    return {
      error: SUBAGENT_DELEGATION_UNAVAILABLE,
    };
  }
  if (
    ctx.source?.nonOwnerMessagingRun &&
    (input.modelProvider || input.modelId || input.thinkingLevel)
  ) {
    return { error: HELPER_MODEL_OVERRIDE_UNAVAILABLE };
  }
  if (Boolean(input.modelProvider) !== Boolean(input.modelId)) {
    return { error: "model_provider and model_id must both be set" };
  }
  const { thinkingLevel } = input;
  if (thinkingLevel && !ThinkingLevelSchema.safeParse(thinkingLevel).success) {
    return { error: `thinking_level must be one of: ${ThinkingLevelSchema.options.join(", ")}` };
  }
  // An inherited parent pin is already stored and is not checked again.
  let modelProvider = input.modelProvider || (run.modelPinned ? run.modelProvider : "");
  let modelId = input.modelId || (run.modelPinned ? run.modelId : "");
  if (input.modelProvider && input.modelId) {
    const resolved = await resolveHelperModelPin(ctx, input.modelProvider, input.modelId);
    if ("error" in resolved) return resolved;
    modelProvider = resolved.provider;
    modelId = resolved.model;
  }
  const clientNonce = `background-helper:${input.effectKey}`;
  const started = (id: string | null) => ({
    ok: true as const,
    ...(id ? { id } : {}),
    name: input.name,
    note: startedNote(input.name),
  });
  const card: HelperBlock = {
    kind: "subagent",
    agentId: input.executionId,
    name: input.name,
    task: input.task,
    status: "running",
  };
  const committed = await deps.prisma.$transaction(async (tx) => {
    // Every start goes through this chat, so its lock makes the replay check and the cap exact
    // even when one turn starts several helpers at once.
    if (thread.groupId)
      await tx.$queryRaw`SELECT id FROM chat_groups WHERE id = ${thread.groupId} FOR NO KEY UPDATE`;
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ${thread.id} FOR UPDATE`;
    // The cap belongs to the bot, including starts in different conversations. A helper waiting
    // on a question does no work and may wait for days, so it takes no place.
    await tx.$queryRaw`SELECT id FROM bots WHERE id = ${bot.id} FOR UPDATE`;
    const earlier = await tx.run.findFirst({
      where: { spaceId: run.spaceId, clientNonce },
      select: { sourceMessageId: true },
    });
    if (earlier) return { cardId: earlier.sourceMessageId, helperRunId: undefined };
    const running = await tx.run.count({
      where: {
        botId: bot.id,
        trigger: BACKGROUND_HELPER_TRIGGER,
        status: { in: [...QUEUE_HOLDING_RUN_STATUSES] },
      },
    });
    if (running >= maxParallelSubagents()) return "full" as const;
    // Only this turn's live worker may start one, but the card is not part of the turn: a turn
    // ending settles its own helper cards as stopped, while this helper keeps working.
    await assertRunCanWriteHistory(tx, runId, { lease: runLeaseFor(deps, runId) });
    const message = await createThreadMessageInTransaction(tx, {
      threadId: thread.id,
      role: "bot",
      blocks: [card],
      botId: bot.id,
      markUnread: false,
    });
    const event = await appendEventInTransaction(tx, {
      spaceId: run.spaceId,
      threadId: thread.id,
      botId: bot.id,
      type: "thread.message.created",
      payload: { messageId: message.id, role: "bot", blocks: [card] },
    });
    // The helper's own thread: no chat list shows it, nothing sent to the bot waits behind the
    // helper, and it goes when the bot is deleted. A helper started from a private chat keeps that
    // member on its thread so exports, departures and row security keep its content private too.
    const helperThread = await tx.thread.create({
      data: {
        spaceId: run.spaceId,
        userId: run.userId,
        helperBotId: bot.id,
        ...(ctx.privateMemberUserId ? { memberUserId: ctx.privateMemberUserId } : {}),
      },
      select: { id: true },
    });
    const task = await tx.task.create({
      data: {
        spaceId: run.spaceId,
        botId: bot.id,
        threadId: helperThread.id,
        userId: run.userId,
        prompt: helperPrompt(input),
        status: "queued",
      },
    });
    const helperRun = await tx.run.create({
      data: {
        spaceId: run.spaceId,
        botId: bot.id,
        threadId: helperThread.id,
        taskId: task.id,
        userId: run.userId,
        status: "queued",
        trigger: BACKGROUND_HELPER_TRIGGER,
        sourceMessageId: message.id,
        delegatedFromRunId: runId,
        clientNonce,
        ...(modelProvider && modelId ? { modelProvider, modelId, modelPinned: true } : {}),
        ...(thinkingLevel ? { thinkingLevel } : {}),
      },
      select: { id: true },
    });
    // The originating user's files remain available even when the parent never booted
    // its computer. Keep the input on the helper's own history for restart and approval resume.
    const sources = await loadRunSourceAttachmentMessages(tx, {
      threadId: thread.id,
      runId,
      sourceMessageId: run.sourceMessageId,
    });
    // One message per source message, as they came, so the helper reads the newest one's pictures.
    for (const source of sources) {
      const attachments = storedMessageBlocks(source).filter(
        (block) => block.kind === "file" || block.kind === "image",
      );
      if (!attachments.length) continue;
      const input = await createThreadMessageInTransaction(tx, {
        threadId: helperThread.id,
        role: "user",
        authorUserId: run.userId,
        botId: bot.id,
        runId: helperRun.id,
        blocks: attachments,
        markUnread: false,
      });
      await appendEventInTransaction(tx, {
        spaceId: run.spaceId,
        threadId: helperThread.id,
        botId: bot.id,
        runId: helperRun.id,
        type: "thread.message.created",
        payload: { messageId: input.id, role: "user", blocks: attachments },
      });
    }
    return { cardId: message.id, eventSeq: event.seq, helperRunId: helperRun.id };
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  if (committed === "full") {
    return {
      error: backgroundHelperLimitNote(maxParallelSubagents()),
    };
  }
  if (deps.runLease?.runId === runId) deps.runLease.startedHelper = true;
  if (committed.helperRunId) {
    await deps.events.notify(thread.id, committed.eventSeq);
    await wakeRun(deps.jobs, committed.helperRunId);
  }
  return started(committed.cardId);
}

type HelperRun = {
  id: string;
  spaceId: string;
  botId: string;
  userId: string;
  sourceMessageId?: string | null;
};

type Outcome = { status: "completed" | "failed" | "stopped"; text: string };

function terminalHelperStatus(status: Outcome["status"]): Prisma.RunWhereInput {
  if (status === "failed") {
    // Expiry cancels the run, but a person pressing Stop never produces a failure report.
    return {
      OR: [
        { status: "failed" },
        { status: "cancelled", error: { in: [...stuckWorkStatusMessages()] } },
      ],
    };
  }
  return { status: status === "stopped" ? "cancelled" : "completed" };
}

async function settleHelperCard(
  tx: Prisma.TransactionClient,
  run: HelperRun,
  card: { id: string; threadId: string; blocks: unknown },
  helper: HelperBlock,
  outcome: Outcome,
) {
  if (outcome.status !== "completed") {
    const requests = await tx.message.findMany({
      where: { threadId: card.threadId, runId: run.id, role: "bot" },
      select: { id: true, blocks: true },
    });
    for (const request of requests) {
      const denied = changeMessageBlocks(request, (block) =>
        block.kind === "ask" && isApprovalAskBlock(block) && block.status !== "answered"
          ? { ...block, status: "answered" as const, answer: "deny" }
          : block,
      );
      if (!denied) continue;
      await tx.message.update({
        where: { id: request.id },
        data: { blocks: denied.stored },
      });
      await appendEventInTransaction(tx, {
        spaceId: run.spaceId,
        threadId: card.threadId,
        botId: run.botId,
        type: "thread.message.updated",
        runId: run.id,
        allowCancelledRun: true,
        payload: { messageId: request.id, role: "bot", blocks: denied.blocks },
      });
    }
  }
  const result =
    outcome.status === "stopped"
      ? STOPPED_HELPER_RESULT
      : helperResultText(outcome.text.trim() || "done.", undefined, RESULT_LIMIT);
  const settled: HelperBlock = {
    ...helper,
    status: outcome.status === "completed" ? "completed" : "failed",
    progress: undefined,
    result,
  };
  const next = changeMessageBlocks(card, (block) => (block === helper ? settled : block));
  if (!next) throw new Error("Missing helper card");
  await tx.message.update({ where: { id: card.id }, data: { blocks: next.stored } });
  const event = await appendEventInTransaction(tx, {
    spaceId: run.spaceId,
    threadId: card.threadId,
    botId: run.botId,
    type: "thread.message.updated",
    payload: { messageId: card.id, role: "bot", blocks: next.blocks },
  });

  return event.seq;
}

/** A pause or the end of the delegating turn can be the last thing a report was waiting for. */
export async function releaseHelperReport(deps: HelperDeps, parentRunId: string) {
  const held = await deps.prisma.run.findFirst({
    where: {
      trigger: BACKGROUND_HELPER_TRIGGER,
      delegatedFromRunId: parentRunId,
      helperReport: PENDING_HELPER_REPORT,
    },
    select: { id: true, spaceId: true, botId: true, userId: true, sourceMessageId: true },
  });
  if (held) await returnHelperOutcome(deps, held);
}

/** A helper can finish before its siblings, or even before the turn starts its next helper.
 * Claim the card once, including against a previous worker. Its settled result stays on the
 * card until the same transaction that queues the report links every contributor to it. */
export async function returnHelperOutcome(deps: HelperDeps, run: HelperRun, outcome?: Outcome) {
  const source = run.sourceMessageId
    ? await deps.prisma.message.findUnique({
        where: { id: run.sourceMessageId },
        select: { threadId: true },
      })
    : null;
  const scope = { spaceId: run.spaceId, botId: run.botId, userId: run.userId };
  const committed = await deps.prisma.$transaction(async (tx) => {
    if (source) await tx.$queryRaw`SELECT id FROM threads WHERE id = ${source.threadId} FOR UPDATE`;
    const where = {
      ...scope,
      id: run.id,
      trigger: BACKGROUND_HELPER_TRIGGER,
      ...(source ? { sourceMessageId: run.sourceMessageId } : {}),
    };
    const select = { delegatedFromRunId: true, helperReport: true } as const;
    const claimed = outcome
      ? (
          await tx.run.updateManyAndReturn({
            where: {
              ...where,
              ...terminalHelperStatus(outcome.status),
              botOutcomeReturnedAt: null,
            },
            data: { botOutcomeReturnedAt: new Date() },
            select,
          })
        )[0]
      : await tx.run.findFirst({
          where: { ...where, helperReport: PENDING_HELPER_REPORT },
          select,
        });
    if (!claimed) return null;
    if (outcome) {
      const suppress =
        outcome.status === "stopped" || claimed.helperReport === SUPPRESSED_HELPER_REPORT;
      await tx.run.updateMany({
        where,
        data: { helperReport: suppress ? null : PENDING_HELPER_REPORT },
      });
    }
    const card =
      source && run.sourceMessageId
        ? await tx.message.findFirst({
            where: {
              id: run.sourceMessageId,
              threadId: source.threadId,
              botId: run.botId,
              thread: { spaceId: run.spaceId },
            },
            select: {
              id: true,
              threadId: true,
              blocks: true,
              thread: {
                select: {
                  groupId: true,
                  memberUserId: true,
                  externalConversation: { select: { workspaceId: true, userId: true } },
                  group: {
                    select: {
                      archivedAt: true,
                      members: { where: { botId: run.botId }, select: { botId: true } },
                    },
                  },
                },
              },
            },
          })
        : null;
    const parentId = claimed.delegatedFromRunId;
    if (!card) {
      // Clearing history can remove every card at once. Retire all orphaned
      // claims for this turn, then try a sibling that still has its chat lock.
      const missing = await tx.run.updateManyAndReturn({
        where: {
          ...scope,
          trigger: BACKGROUND_HELPER_TRIGGER,
          helperReport: PENDING_HELPER_REPORT,
          OR: [
            { id: run.id },
            ...(parentId ? [{ delegatedFromRunId: parentId, sourceMessageId: null }] : []),
          ],
        },
        data: { helperReport: null },
        select: { id: true },
      });
      return { threadId: null, missing, parentId };
    }
    const helper = storedMessageBlocks(card).find((block) => block.kind === "subagent");
    let eventSeq =
      outcome && helper ? await settleHelperCard(tx, run, card, helper, outcome) : undefined;
    const siblings = await tx.run.findMany({
      where: {
        ...scope,
        trigger: BACKGROUND_HELPER_TRIGGER,
        ...(parentId ? { delegatedFromRunId: parentId } : { id: run.id }),
        OR: [
          {
            sourceMessage: { threadId: card.threadId, botId: run.botId },
            OR: [{ botOutcomeReturnedAt: null }, { helperReport: PENDING_HELPER_REPORT }],
          },
          { sourceMessageId: null, helperReport: PENDING_HELPER_REPORT },
        ],
      },
      orderBy: { sourceMessage: { seq: "asc" } },
      select: {
        id: true,
        status: true,
        helperReport: true,
        sourceMessage: { select: { id: true, blocks: true } },
      },
    });
    const pending = siblings.filter((sibling) => sibling.helperReport === PENDING_HELPER_REPORT);
    const updated = { threadId: card.threadId, eventSeq, wakeRunId: undefined };
    if (!pending.length) return updated;
    const discard = async (ids = pending.map(({ id }) => id)) => {
      await tx.run.updateMany({ where: { id: { in: ids } }, data: { helperReport: null } });
      return updated;
    };
    if (
      card.thread.groupId &&
      (!card.thread.group || card.thread.group.archivedAt || !card.thread.group.members.length)
    )
      return discard();
    const [member, bot] = await Promise.all([
      tx.spaceMember.findUnique({
        where: { spaceId_userId: { spaceId: run.spaceId, userId: run.userId } },
        select: { id: true },
      }),
      tx.bot.findFirst({
        where: { id: run.botId, spaceId: run.spaceId, archivedAt: null },
        select: { id: true },
      }),
    ]);
    if (!member || !bot) return discard();
    if (parentId) {
      const parent = await tx.run.findFirst({
        where: { id: parentId, ...scope, threadId: card.threadId },
        select: { status: true, error: true },
      });
      if (!parent) return discard();
      if (parent.status === "cancelled") {
        // A typed reply retires a waiting turn without withdrawing its delegation.
        if (stuckWorkStatusMessages().includes(parent.error ?? "")) return discard();
        const answers = await tx.message.findMany({
          where: { runId: parentId, threadId: card.threadId, role: "bot" },
          select: { id: true, blocks: true },
        });
        if (!answers.some((reply) => storedMessageBlocks(reply).some(isTypedAnswerBlock)))
          return discard();
      }
      if (isRunWorking(parent.status)) return updated;
    }
    // A terminal sibling with no settled card is still owed its own delivery. It may be
    // between commits on another worker. Waiting for a person never blocks the report.
    if (
      siblings.some(
        (sibling) =>
          sibling.helperReport !== PENDING_HELPER_REPORT && !isRunWaitingOnUser(sibling.status),
      )
    )
      return updated;

    const broken: string[] = [];
    const results = pending.flatMap(({ id, status, sourceMessage }) => {
      const block =
        sourceMessage &&
        MessageBlock.safeParse(
          storedMessageBlocks(sourceMessage).find((entry) => entry.kind === "subagent"),
        ).data;
      if (
        !sourceMessage ||
        block?.kind !== "subagent" ||
        block.status === "running" ||
        !block.result
      ) {
        broken.push(id);
        if (sourceMessage)
          reportJsonColumnOnce("Missing settled helper card", {
            table: "messages",
            column: "blocks",
            id: sourceMessage.id,
          });
        else getLogger().warn("Missing helper message", { "run.id": id });
        return [];
      }
      return [
        {
          id,
          cardId: sourceMessage.id,
          name: block.name,
          status: block.status,
          result: block.result,
          cancelled: status === "cancelled",
        },
      ];
    });
    if (broken.length) await discard(broken);
    if (!results.length) return updated;
    const ids = results.map(({ id }) => id);
    const replies = await tx.message.findMany({
      where: { runId: { in: ids }, role: "bot" },
      orderBy: [{ threadId: "asc" }, { seq: "asc" }],
      select: { id: true, runId: true, threadId: true, blocks: true },
    });
    // compat-shim(after v0.7.2): older workers check only the linked helper for a private
    // answer before forwarding to a channel. Link that one if the report contains any.
    // They also reject expired helpers as cancelled origins.
    const privateIds = new Set(replies.filter(containsPrivateAnswer).map(({ runId }) => runId));
    const eligible = privateIds.size ? results.filter(({ id }) => privateIds.has(id)) : results;
    const anchorId = (eligible.find((result) => !result.cancelled) ?? eligible[0]!).id;
    const task = await tx.task.create({
      data: {
        ...scope,
        threadId: card.threadId,
        prompt: helperReportPrompt(results, siblings.length > pending.length),
        status: "queued",
      },
    });
    const wake = await tx.run.create({
      data: {
        ...scope,
        threadId: card.threadId,
        taskId: task.id,
        status: "queued",
        trigger: HELPER_RESULT_TRIGGER,
        delegatedFromRunId: anchorId,
        clientNonce: `helper-result:${anchorId}`,
      },
      select: { id: true },
    });
    await tx.run.updateMany({ where: { id: { in: ids } }, data: { helperReport: wake.id } });
    await tx.steeringMessage.updateMany({
      where: {
        OR: results.map((result) => ({
          runId: result.id,
          message: { threadId: card.threadId, replyToMessageId: result.cardId },
          ...(result.status === "completed" ? { claimedAt: null } : {}),
        })),
      },
      data: { runId: wake.id, claimedAt: null },
    });
    const attachments = await shownInParentChat(
      tx,
      run,
      {
        groupId: card.thread?.groupId ?? null,
        memberUserId: card.thread?.memberUserId ?? null,
        appMemberUserId:
          card.thread?.memberUserId ??
          businessChatMember(card.thread?.externalConversation) ??
          null,
      },
      replies.flatMap((reply) =>
        reply.threadId === card.threadId ? [] : storedMessageBlocks(reply),
      ),
    );

    if (attachments.length) {
      const attached = await createThreadMessageInTransaction(tx, {
        threadId: card.threadId,
        botId: run.botId,
        role: "bot",
        runId: wake.id,
        blocks: attachments,
      });
      eventSeq = (
        await appendEventInTransaction(tx, {
          spaceId: run.spaceId,
          threadId: card.threadId,
          botId: run.botId,
          runId: wake.id,
          type: "thread.message.created",
          payload: { messageId: attached.id, role: "bot", blocks: attachments },
        })
      ).seq;
    }
    return { threadId: card.threadId, eventSeq, wakeRunId: wake.id };
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  if (!committed) return;
  if (committed.threadId === null) {
    for (const { id } of committed.missing)
      getLogger().warn("Missing helper message", { "run.id": id });
    if (committed.parentId) await releaseHelperReport(deps, committed.parentId);
    return;
  }
  if (committed.wakeRunId) await wakeRun(deps.jobs, committed.wakeRunId);
  if (committed.eventSeq !== undefined)
    await deps.events.notify(committed.threadId, committed.eventSeq);
}

type ShownBlock = Extract<
  MessageBlock,
  { kind: "file" | "image" | "app" | "products" | "chart" | "page" }
>;
const SHOWN_KINDS = new Set<MessageBlock["kind"]>([
  "file",
  "image",
  "app",
  "products",
  "chart",
  "page",
]);

/**
 * What a helper showed that its parent chat shows too: files, images, widgets, product cards,
 * charts and the latest card of each page, never its private text or steps. A widget or page is
 * forwarded only when this bot made it for this chat's group (or no group), in this Space, and a
 * page from a member's private chat only into that chat.
 */
async function shownInParentChat(
  tx: Prisma.TransactionClient,
  run: { spaceId: string; botId: string; userId: string },
  chat: { groupId: string | null; memberUserId: string | null; appMemberUserId: string | null },
  blocks: MessageBlock[],
): Promise<ShownBlock[]> {
  const { groupId, memberUserId, appMemberUserId } = chat;
  const kept = blocks.filter((block): block is ShownBlock => SHOWN_KINDS.has(block.kind));
  // Each page keeps only its newest version's card, where that card came.
  const latest = new Map<string, ShownBlock & { kind: "page" }>();
  for (const block of kept) {
    if (block.kind !== "page") continue;
    const shown = latest.get(block.pageId);
    if (!shown || block.version >= shown.version) latest.set(block.pageId, block);
  }
  const candidates = kept.filter(
    (block) => block.kind !== "page" || latest.get(block.pageId) === block,
  );
  const appIds = candidates.flatMap((block) => (block.kind === "app" ? [block.artifactId] : []));
  const pageIds = candidates.flatMap((block) => (block.kind === "page" ? [block.pageId] : []));
  // Not by run: identical widget HTML is stored once and reused by later runs.
  const apps = appIds.length
    ? await tx.artifact.findMany({
        where: {
          id: { in: appIds },
          spaceId: run.spaceId,
          botId: run.botId,
          groupId,
          memberUserId: appMemberUserId,
          mimeType: MCP_APP_MIME_TYPE,
        },
        select: { id: true },
      })
    : [];
  const ownPages = pageIds.length
    ? await tx.page.findMany({
        where: {
          id: { in: pageIds },
          ...chatResourceScope({ ...run, groupId, memberUserId }),
        },
        select: { id: true },
      })
    : [];
  const appOk = new Set(apps.map(({ id }) => id));
  const pageOk = new Set(ownPages.map(({ id }) => id));
  return candidates.filter(
    (block) =>
      (block.kind !== "app" || appOk.has(block.artifactId)) &&
      (block.kind !== "page" || pageOk.has(block.pageId)),
  );
}
