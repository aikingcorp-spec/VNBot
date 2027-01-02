import type { WorkspaceTooLargeError } from "@rakazo/adapter-kit";
import { translateServerCopy } from "@rakazo/core";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  appendEventInTransaction,
  createThreadMessageInTransaction,
  isUniqueViolation,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { prepaidRefusalText } from "../runs/lifecycle/run-error-copy.js";
import { readUserLocale } from "../runs/lifecycle/run-notifications.js";
import { computerChats } from "./computer-status-events.js";

const catalog = {
  vi: {
    "No computer hours left. The computer was saved and stopped.":
      "Đã hết hạn mức máy bot. Máy bot đã được lưu và dừng lại.",
    "No computer hours left. The computer was saved and paused.":
      "Đã hết hạn mức máy bot. Máy bot đã được lưu và tạm dừng.",
    "No computer hours left. The computer was stopped without a new save, so recent changes may be missing.":
      "Đã hết hạn mức máy bot. Máy bot đã dừng khi chưa lưu được bản mới, nên những thay đổi gần đây có thể bị thiếu.",
    "No computer hours left. The computer was paused before its latest changes could be saved.":
      "Đã hết hạn mức máy bot. Máy bot đã tạm dừng khi chưa kịp lưu những thay đổi gần đây.",
    "The computer could not be saved and stopped, so it is still running. Recover it to start again from its last save.":
      "Chưa lưu và dừng được máy bot nên máy vẫn đang chạy. Chọn Khôi phục máy bot để chạy lại từ bản lưu gần nhất.",
    "The computer's files are too large to save. It will keep running unsaved. Remove large files or files you no longer need so it can be saved.":
      "Tệp trên máy bot quá lớn nên chưa lưu được. Máy vẫn chạy nhưng chưa được lưu. Hãy xóa bớt tệp lớn hoặc tệp không còn cần để lưu được máy.",
    "The computer has too many files to save. It will keep running unsaved. Remove large files or files you no longer need so it can be saved.":
      "Máy bot có quá nhiều tệp nên chưa lưu được. Máy vẫn chạy nhưng chưa được lưu. Hãy xóa bớt tệp lớn hoặc tệp không còn cần để lưu được máy.",
  },
};

/** Required in full, so a member's own computer can never be mistaken for a shared one. */
type NotedComputer = { id: string; spaceId: string; memberBotId: string | null; userId: string };

/**
 * A computer past its limit that still cannot be saved and stopped keeps running until someone
 * acts, so its bots' threads say so once per running stretch and every failed check reports it.
 */
export async function reportStuckComputer(
  deps: { prisma: PrismaClient; events: ThreadEvents },
  computer: NotedComputer & { kind: string; runningSince: Date | null },
  error: unknown,
): Promise<void> {
  getLogger().error("computer.stuck", error, {
    "computer.id": computer.id,
    provider: computer.kind,
  });
  await postComputerNote(
    deps,
    computer,
    `computer-stuck:${computer.id}:${computer.runningSince?.toISOString() ?? ""}`,
    "The computer could not be saved and stopped, so it is still running. Recover it to start again from its last save.",
  );
}

/** Posts a system note once per `clientNonce` to every chat of the computer. */
export async function postComputerNote(
  deps: { prisma: PrismaClient; events: ThreadEvents },
  computer: NotedComputer,
  clientNonce: string,
  text: string,
): Promise<void> {
  for (const { threadId, botId, readerUserId } of await computerChats(deps.prisma, computer)) {
    const locale = await readUserLocale(deps.prisma, readerUserId, "computer note user locale");
    const blocks = [
      {
        kind: "meta" as const,
        text: translateServerCopy(locale, catalog, prepaidRefusalText(locale, text)),
      },
    ];
    try {
      const seq = await deps.prisma.$transaction(async (tx) => {
        const existing = await tx.message.findUnique({
          where: { threadId_clientNonce: { threadId, clientNonce } },
          select: { id: true },
        });
        if (existing) return undefined;
        const message = await createThreadMessageInTransaction(tx, {
          threadId,
          botId,
          role: "system",
          blocks,
          clientNonce,
        });
        const event = await appendEventInTransaction(tx, {
          spaceId: computer.spaceId,
          threadId,
          botId,
          type: "thread.message.created",
          payload: { messageId: message.id, role: "system", blocks },
        });
        return event.seq;
      }, THREAD_LOCK_TRANSACTION_OPTIONS);
      if (seq !== undefined) await deps.events.notify(threadId, seq);
    } catch (cause) {
      // A competing worker already wrote the same nonce. Other failures are retried next tick.
      if (!isUniqueViolation(cause)) {
        getLogger().error("computer.notice_failed", cause);
      }
    }
  }
}

/** System notes reach users and the bot through the existing thread history. */
export async function announceUnsavedHome(
  deps: { prisma: PrismaClient; events: ThreadEvents },
  computer: NotedComputer & { homeRevisionAt: Date | null; runningSince: Date | null },
  error: WorkspaceTooLargeError,
): Promise<void> {
  // A successful save or a new runtime starts a new episode. The unique message nonce also
  // deduplicates retries across workers; the message and its event commit together.
  await postComputerNote(
    deps,
    computer,
    `computer-unsaved:${computer.id}:${computer.runningSince?.toISOString() ?? ""}:${computer.homeRevisionAt?.toISOString() ?? ""}:${error.limit}`,
    `${error.message}. It will keep running unsaved. Remove large files or files you no longer need so it can be saved.`,
  );
}
