import type { PrismaClient, ThreadEvents } from "@rakazo/db";

/** The chats that hear about a computer: a member's own computer only in that member's chat. */
export async function computerChats(
  prisma: PrismaClient,
  computer: { id: string; memberBotId?: string | null; userId?: string },
): Promise<Array<{ threadId: string; botId: string; readerUserId: string }>> {
  if (computer.memberBotId && computer.userId) {
    const thread = await prisma.thread.findUnique({
      where: {
        memberBotId_memberUserId: {
          memberBotId: computer.memberBotId,
          memberUserId: computer.userId,
        },
      },
      select: { id: true },
    });
    return thread
      ? [{ threadId: thread.id, botId: computer.memberBotId, readerUserId: computer.userId }]
      : [];
  }
  const bots = await prisma.bot.findMany({
    where: { computerId: computer.id },
    select: { id: true, userId: true, thread: { select: { id: true } } },
  });
  return bots.flatMap((bot) =>
    bot.thread ? [{ threadId: bot.thread.id, botId: bot.id, readerUserId: bot.userId }] : [],
  );
}

export async function announceComputerStatus(
  deps: { prisma: PrismaClient; events: ThreadEvents },
  computer: { id: string; spaceId: string; memberBotId?: string | null; userId?: string },
  status: "running" | "suspended" | "error",
): Promise<void> {
  for (const { threadId, botId } of await computerChats(deps.prisma, computer)) {
    await deps.events.append({
      spaceId: computer.spaceId,
      threadId,
      botId,
      type: "computer.status",
      payload: { status },
    });
  }
}
