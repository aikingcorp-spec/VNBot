import { answerMissedRoutine, wakeRun } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import {
  appendEventInTransaction,
  changeMessageBlocks,
  rowLockClause,
  storedMessageBlocks,
  THREAD_LOCK_TRANSACTION_OPTIONS,
  withTransactionRetry,
} from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import type { RouterDeps } from "../router.js";
import { sendAsUser } from "./thread-send.js";
import { resolveThreadTarget } from "./thread-target.js";

/**
 * Claims a sendOnClick choice button atomically in the database so a clicked button stays marked
 * done across reloads and cannot send twice, then dispatches the option's prompt as a fresh user
 * message. Rolls back the mark only if dispatching fails before creating the message/run.
 */
export async function sendChoiceOption(
  deps: RouterDeps,
  actor: Actor,
  input: { botId: string; messageId: string; optionId: string },
): Promise<{ alreadySent: boolean }> {
  const missed =
    input.optionId.startsWith("routine-missed-run:") ||
    input.optionId.startsWith("routine-missed-skip:");
  const card = missed
    ? await deps.prisma.message.findFirst({
        where: {
          id: input.messageId,
          botId: input.botId,
          role: "bot",
          thread: { spaceId: actor.spaceId },
        },
        select: { thread: { select: { groupId: true } } },
      })
    : undefined;
  if (missed && !card) throw new ClientError("NOT_FOUND", "Choice not found.");
  const groupId = card?.thread.groupId;
  const target = await resolveThreadTarget(
    deps.prisma,
    actor,
    groupId ? { groupId } : { botId: input.botId },
  );
  if (target.kind === "group" && !target.memberBotIds.includes(input.botId))
    throw new ClientError("NOT_FOUND", "Choice not found.");
  const claimed = await withTransactionRetry(() =>
    deps.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM threads WHERE id = ${target.threadId} ${rowLockClause("update")}`;
      const message = await tx.message.findFirst({
        where: { id: input.messageId, threadId: target.threadId, role: "bot" },
      });
      if (!message) {
        throw new ClientError("NOT_FOUND", "Choice not found.");
      }
      const blocks = storedMessageBlocks(message);
      const choice = blocks.find(
        (block) =>
          block.kind === "choice" &&
          block.sendOnClick === true &&
          block.options.some((option) => option.id === input.optionId),
      );
      if (choice?.kind !== "choice") {
        throw new ClientError("NOT_FOUND", "Choice not found.");
      }
      if (choice.answerId || choice.sentOptionIds?.includes(input.optionId)) {
        return { alreadySent: true as const };
      }
      const option = choice.options.find((entry) => entry.id === input.optionId)!;
      const next = changeMessageBlocks(message, (block) => {
        if (
          block.kind !== "choice" ||
          block.sendOnClick !== true ||
          !block.options.some((entry) => entry.id === input.optionId)
        ) {
          return block;
        }
        const sent = block.sentOptionIds ?? [];
        if (block.answerId || sent.includes(input.optionId)) return block;
        return {
          ...block,
          sentOptionIds: [...sent, input.optionId],
          ...(missed ? { answerId: input.optionId } : {}),
        };
      });
      if (!next) {
        return { alreadySent: true as const };
      }
      const runId = missed ? await answerMissedRoutine(tx, actor, message, option.id) : undefined;
      await tx.message.update({ where: { id: message.id }, data: { blocks: next.stored } });
      const event = await appendEventInTransaction(tx, {
        spaceId: actor.spaceId,
        threadId: target.threadId,
        botId: input.botId,
        type: "thread.message.updated",
        payload: { messageId: message.id, role: "bot", blocks: next.blocks },
      });
      return {
        alreadySent: false as const,
        runId,
        prompt: option.prompt ?? option.label,
        eventSeq: event.seq,
      };
    }, THREAD_LOCK_TRANSACTION_OPTIONS),
  );

  if (claimed.alreadySent) {
    return { alreadySent: true };
  }

  if (claimed.runId) await wakeRun(deps.jobs, claimed.runId);
  await bestEffort(
    "notify choice button sent",
    deps.events.notify(target.threadId, claimed.eventSeq),
  );

  if (missed) {
    return { alreadySent: false };
  }

  try {
    await sendAsUser(deps, actor, {
      botId: input.botId,
      text: claimed.prompt,
      clientNonce: `first-day-action:${input.messageId}:${input.optionId}`,
    });
  } catch (error) {
    await bestEffort(
      "rollback choice button claim after send failure",
      withTransactionRetry(() =>
        deps.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT id FROM threads WHERE id = ${target.threadId} ${rowLockClause("update")}`;
          const message = await tx.message.findFirst({
            where: { id: input.messageId, threadId: target.threadId, role: "bot" },
          });
          if (!message) return;
          const next = changeMessageBlocks(message, (block) => {
            if (block.kind !== "choice" || block.sendOnClick !== true) return block;
            const remaining = (block.sentOptionIds ?? []).filter((id) => id !== input.optionId);
            return {
              ...block,
              sentOptionIds: remaining,
              ...(block.answerId === input.optionId ? { answerId: undefined } : {}),
            };
          });
          if (!next) return;
          await tx.message.update({ where: { id: message.id }, data: { blocks: next.stored } });
          const event = await appendEventInTransaction(tx, {
            spaceId: actor.spaceId,
            threadId: target.threadId,
            botId: input.botId,
            type: "thread.message.updated",
            payload: { messageId: message.id, role: "bot", blocks: next.blocks },
          });
          return event;
        }, THREAD_LOCK_TRANSACTION_OPTIONS),
      ).then((event) => (event ? deps.events.notify(target.threadId, event.seq) : undefined)),
    );
    throw error;
  }

  return { alreadySent: false };
}
