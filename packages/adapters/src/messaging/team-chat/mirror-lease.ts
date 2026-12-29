import type { PrismaClient } from "@rakazo/db";
import { heldLeases } from "@rakazo/db";

/**
 * Held by the process storing, transcribing and mirroring a live message, so a redelivery to
 * another process and the conversation's ambient decision wait for its voice note words.
 */
export function teamChatMirrorLeaseKey(externalMessageId: string): string {
  return `teamchat-mirror:${externalMessageId}`;
}

/**
 * When the last mirror lease held on any of these messages lapses unless renewed, or nothing
 * when no process is mirroring them.
 */
export async function mirrorsLapseAt(
  prisma: PrismaClient,
  externalMessageIds: string[],
): Promise<Date | undefined> {
  const held = await heldLeases(prisma, externalMessageIds.map(teamChatMirrorLeaseKey));
  if (held.size === 0) return undefined;
  return new Date(
    Math.max(...[...held.values()].map((expiresAt) => expiresAt.getTime()), Date.now() + 1_000),
  );
}
