import type { Actor } from "@rakazo/contracts";
import type { ShopChannelNote } from "@rakazo/core";
import { messagingProviderName } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { hasCustomerChannel, isPrivateBot, listCustomerChannels } from "@rakazo/db";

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
    ): Promise<ShopChannelNote[]> => {
      const actor = { spaceId: bot.spaceId, userId } as Actor;
      if (!(await hasCustomerChannel(prisma, actor))) return [];
      return (await listCustomerChannels(prisma, actor)).map((channel) => ({
        name: messagingProviderName(channel.provider),
        connected: channel.connected,
        answeredBy: channel.botId === bot.id ? null : channel.botName,
      }));
    },
  };
}
