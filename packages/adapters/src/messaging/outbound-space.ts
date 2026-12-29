import type { Prisma, PrismaClient } from "@rakazo/db";

/**
 * The Space a message to a provider thread belongs to. A group's thread is one of ours; a team or
 * customer chat is known by what was queued for it.
 */
export async function outboundThreadSpace(
  prisma: PrismaClient,
  threadId: string,
): Promise<{ spaceId: string } | null> {
  const thread = await prisma.thread.findUnique({
    where: { id: threadId },
    select: { spaceId: true },
  });
  if (thread) return thread;
  const queued = await prisma.messagingOutbound.findFirst({
    where: { threadId, sourceMessageId: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { sourceMessageId: true },
  });
  const source =
    queued?.sourceMessageId &&
    (await prisma.message.findUnique({
      where: { id: queued.sourceMessageId },
      select: { thread: { select: { spaceId: true } } },
    }));
  return source ? source.thread : null;
}

/** Whether a send that has gone out is on record already, by the handle its provider gave. */
export async function handleKept(tx: Prisma.TransactionClient, id: string, handle: string) {
  return (
    handle !== "" &&
    (await tx.messagingOutbound.count({
      where: { id, status: "sent", providerHandle: handle },
    })) === 1
  );
}
