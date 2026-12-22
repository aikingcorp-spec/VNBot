import type { Prisma } from "@rakazo/db";
import { routineReplyNonce } from "@rakazo/db";
import { isLinkedChat } from "../threads/linked-chat-thread.js";

/** A link can move or lose access while a routine reply waits to be sent. */
export async function canDeliverRoutineReply(
  tx: Prisma.TransactionClient,
  sourceMessageId: string,
  identity: Parameters<typeof routineReplyNonce>[1] & {
    botId: string;
    userId: string;
    spaceId: string;
  },
) {
  const source = await tx.message.findUnique({
    where: { id: sourceMessageId, role: "bot" },
    select: { runId: true, threadId: true, clientNonce: true },
  });
  if (!source?.runId || source.clientNonce !== routineReplyNonce(source.runId, identity))
    return false;
  const run = await tx.run.findFirst({
    where: {
      id: source.runId,
      botId: identity.botId,
      threadId: source.threadId,
      trigger: "routine",
      status: "completed",
      userId: identity.userId,
      spaceId: identity.spaceId,
      OR: [{ routineId: null }, { routine: { sendToMessagingApp: true } }],
    },
    select: { id: true },
  });
  return Boolean(run && (await isLinkedChat(tx, { ...identity, threadId: source.threadId })));
}
