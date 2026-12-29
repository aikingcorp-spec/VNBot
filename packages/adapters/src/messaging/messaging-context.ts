import { messagingProviderName } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { isPrivateBot } from "@rakazo/db";

/**
 * Executor dep answering "does this chat reach a chat app?" — one indexed query
 * per run, and none when the messaging surface is absent.
 */
export function createMessagingContextLoader(prisma: PrismaClient) {
  return {
    hasIdentity: async (
      bot: { id: string; userId: string; conversationMode: string },
      privateMemberUserId: string | null,
    ): Promise<boolean> => {
      // A private bot's shared chat belongs to no one's chat app.
      const userId = privateMemberUserId ?? (isPrivateBot(bot) ? null : bot.userId);
      if (!userId) return false;
      const identity = await prisma.messagingIdentity.findUnique({
        where: { botId_userId: { botId: bot.id, userId } },
        select: { id: true },
      });
      return identity !== null;
    },
    customerChannels: async (
      bot: { id: string; spaceId: string },
      userId: string,
    ): Promise<string[]> => {
      const own = { botId: bot.id, spaceId: bot.spaceId, userId };
      const [installed, written] = await Promise.all([
        prisma.messagingInstallation.findMany({
          where: { ...own, channelState: "connected" },
          distinct: ["provider"],
          select: { provider: true },
        }),
        prisma.externalConversation.findMany({
          // An installed channel names its installation there and is listed above while connected.
          where: {
            ...own,
            channelPaused: { not: null },
            NOT: { conversationId: { contains: "~" } },
          },
          distinct: ["provider"],
          select: { provider: true },
        }),
      ]);
      const providers = new Set([...installed, ...written].map((row) => row.provider));
      return [...providers].map(messagingProviderName);
    },
  };
}
