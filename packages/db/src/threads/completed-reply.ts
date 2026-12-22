import { createHash } from "node:crypto";
import type { MessageBlock } from "@rakazo/contracts";
import type { Prisma } from "../database/client.js";

/** Stamps one turn-level wall-clock duration on the final tool block. */
export function completedRunBlocks(
  blocks: MessageBlock[],
  startedAt: Date | null,
  completedAt: Date,
): MessageBlock[] {
  if (!startedAt) return blocks;
  const durationMs = completedAt.getTime() - startedAt.getTime();
  if (!Number.isFinite(durationMs) || durationMs < 0) return blocks;
  const index = blocks.findLastIndex((block) => block.kind === "steps");
  if (index < 0) return blocks;
  return blocks.map((block, blockIndex) =>
    blockIndex === index && block.kind === "steps"
      ? { ...block, durationMs: Math.round(durationMs) }
      : block,
  );
}

type RoutineReplyIdentity = {
  id: string;
  provider: string;
  address: string;
  installationId?: string | null;
};

export const ROUTINE_REPLY_NONCE_PREFIX = "routine-reply:";

/** Bind a final message to the linked address without exposing it in the message nonce. */
export function routineReplyNonce(runId: string, identity: RoutineReplyIdentity): string {
  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        runId,
        identity.id,
        identity.provider,
        identity.address,
        identity.installationId ?? null,
      ]),
    )
    .digest("hex");
  return `${ROUTINE_REPLY_NONCE_PREFIX}${digest}`;
}

/** One-shot cleanup can delete the routine before delivery. Capture the owner's link at completion. */
export async function linkedRoutineReplyNonce(
  tx: Prisma.TransactionClient,
  routineId: string,
  userId: string,
  { spaceId, botId, runId }: { spaceId: string; botId: string; runId: string },
) {
  const enabled = await tx.routine.findFirst({
    where: { id: routineId, spaceId, botId, userId, sendToMessagingApp: true },
    select: { id: true },
  });
  if (!enabled) return undefined;
  const identity = await tx.messagingIdentity.findUnique({
    where: { botId_userId: { botId, userId }, spaceId },
    select: { id: true, provider: true, address: true, installationId: true },
  });
  return identity ? routineReplyNonce(runId, identity) : undefined;
}
