import type { BackupInUse } from "@rakazo/contracts";
import { normalizeRunError, translateServerCopy } from "@rakazo/core";
import type { RunContext } from "../assembly/run-context.js";
import { showNarrationStatus } from "../lifecycle/run-progress.js";

const catalog = {
  vi: {
    "The main AI reached its limit. Using your backup AI.":
      "AI chính đã hết hạn mức. Đang dùng AI dự phòng.",
    "The main AI is unavailable. Using your backup AI.":
      "AI chính tạm gián đoạn. Đang dùng AI dự phòng.",
  },
};

/** Whether the main model ran out or could not answer at all, as its failure tells it. */
export function backupReasonKind(reason: string): Exclude<BackupInUse["reason"], "disconnected"> {
  const { kind } = normalizeRunError(reason);
  return kind === "credit" || kind === "spending" || /usage[_ ]limit/i.test(reason)
    ? "limit"
    : "unavailable";
}

export async function announceBackup(ctx: RunContext, reason: string) {
  const { run, bot, thread } = ctx;
  if (run.trigger !== "user" || thread.groupId || bot.userId !== run.userId) return;
  // A shared working line is visible to everyone with access to the chat.
  if (
    thread.memberUserId
      ? thread.memberUserId !== run.userId
      : (await ctx.deps.prisma.spaceMember.count({ where: { spaceId: run.spaceId } })) !== 1
  )
    return;
  await showNarrationStatus(
    ctx,
    translateServerCopy(
      ctx.userLocale,
      catalog,
      backupReasonKind(reason) === "limit"
        ? "The main AI reached its limit. Using your backup AI."
        : "The main AI is unavailable. Using your backup AI.",
    ),
  );
}
