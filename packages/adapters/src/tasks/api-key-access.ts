import type { PrismaClient } from "@rakazo/db";

/**
 * Whether an API key may still act for its person in a Space: the key is enabled and unexpired,
 * the account is on, the person is still a member and the Space is not paused. Live streams and task callbacks both stop on it.
 */
export async function apiKeyStillGrants(
  prisma: Pick<PrismaClient, "apiKey" | "spaceMember">,
  grant: { keyId: string; userId: string; spaceId: string; botId: string | null },
): Promise<boolean> {
  const [key, member] = await Promise.all([
    prisma.apiKey.findFirst({
      where: {
        id: grant.keyId,
        referenceId: grant.userId,
        spaceId: grant.spaceId,
        enabled: true,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        user: { deactivatedAt: null },
      },
      select: { botId: true },
    }),
    prisma.spaceMember.findFirst({
      where: {
        userId: grant.userId,
        spaceId: grant.spaceId,
        space: { deletingAt: null, pausedAt: null },
      },
      select: { userId: true },
    }),
  ]);
  return Boolean(key && member && (key.botId === null || key.botId === grant.botId));
}
