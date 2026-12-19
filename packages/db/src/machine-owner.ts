import type { PrismaClient } from "./database/client.js";
import { runAsSystem } from "./database/row-security.js";
import { isGuestOnlyMembership } from "./guest-access.js";
import { GUEST_ROLE } from "./guest-role.js";

/** A former guest signing in again gets a new membership, not the age of their old account. */
export async function machineOwnerUserId(
  prisma: Pick<PrismaClient, "member">,
): Promise<string | null> {
  return runAsSystem("find the account that owns this install", async () => {
    let cursor: { id: string } | undefined;
    for (;;) {
      const member = await prisma.member.findFirst({
        where: { user: { emailVerified: true }, role: { not: GUEST_ROLE } },
        orderBy: [
          { createdAt: "asc" },
          { user: { createdAt: "asc" } },
          { userId: "asc" },
          { id: "asc" },
        ],
        ...(cursor && { cursor, skip: 1 }),
        select: { id: true, userId: true, role: true },
      });
      if (!member) return null;
      if (!isGuestOnlyMembership([member.role])) return member.userId;
      cursor = { id: member.id };
    }
  });
}
