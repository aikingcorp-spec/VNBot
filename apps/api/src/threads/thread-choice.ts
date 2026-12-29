import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import {
  appendEventInTransaction,
  changeMessageBlocks,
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
  const target = await resolveThreadTarget(deps.prisma, actor, { botId: input.botId });
  if (target.kind !== "bot") throw new ClientError("NOT_FOUND", "Không tìm thấy lựa chọn này.");
  const claimed = await withTransactionRetry(() =>
    deps.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM threads WHERE id = ${target.threadId} FOR UPDATE`;
      const message = await tx.message.findFirst({
        where: { id: input.messageId, threadId: target.threadId, role: "bot" },
      });
      if (!message) {
        throw new ClientError("NOT_FOUND", "Không tìm thấy lựa chọn này.");
      }
      const blocks = storedMessageBlocks(message);
      const choice = blocks.find(
        (block) =>
          block.kind === "choice" &&
          block.sendOnClick === true &&
          block.options.some((option) => option.id === input.optionId),
      );
      if (choice?.kind !== "choice") {
        throw new ClientError("NOT_FOUND", "Không tìm thấy lựa chọn này.");
      }
      if (choice.answerId || choice.sentOptionIds?.includes(input.optionId)) {
        return { alreadySent: true as const };
      }
      const option = choice.options.find((entry) => entry.id === input.optionId)!;
      const isMissedRoutine =
        option.id.startsWith("routine-missed-run:") ||
        option.id.startsWith("routine-missed-skip:");
      const isSkip = option.id.startsWith("routine-missed-skip:");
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
          ...(isMissedRoutine ? { answerId: input.optionId } : {}),
        };
      });
      if (!next) {
        return { alreadySent: true as const };
      }
      await tx.message.update({ where: { id: message.id }, data: { blocks: next.stored } });
      const event = await appendEventInTransaction(tx, {
        spaceId: actor.spaceId,
        threadId: target.threadId,
        botId: target.botId,
        type: "thread.message.updated",
        payload: { messageId: message.id, role: "bot", blocks: next.blocks },
      });
      return {
        alreadySent: false as const,
        skipSend: isSkip,
        isMissedRoutine,
        prompt: option.prompt ?? option.label,
        eventSeq: event.seq,
      };
    }, THREAD_LOCK_TRANSACTION_OPTIONS),
  );

  if (claimed.alreadySent) {
    return { alreadySent: true };
  }

  await bestEffort(
    "notify choice button sent",
    deps.events.notify(target.threadId, claimed.eventSeq),
  );

  if (claimed.skipSend) {
    return { alreadySent: false };
  }

  try {
    await sendAsUser(deps, actor, {
      botId: input.botId,
      text: claimed.prompt,
      clientNonce: claimed.isMissedRoutine
        ? `routine-missed-run:${input.messageId}`
        : `first-day-action:${input.messageId}:${input.optionId}`,
    });
  } catch (error) {
    await bestEffort(
      "rollback choice button claim after send failure",
      withTransactionRetry(() =>
        deps.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT id FROM threads WHERE id = ${target.threadId} FOR UPDATE`;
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
            botId: target.botId,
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
