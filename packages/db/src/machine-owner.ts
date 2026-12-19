import type { PrismaClient } from "./database/client.js";
import { runAsSystem } from "./database/row-security.js";
import { isGuestOnlyMembership } from "./guest-access.js";

/** A removed guest keeps their verified account but loses their last membership. */
export async function machineOwnerUserId(
  prisma: Pick<PrismaClient, "user">,
): Promise<string | null> {
  return runAsSystem("find the account that owns this install", async () => {
    let cursor: { id: string } | undefined;
    for (;;) {
      const account = await prisma.user.findFirst({
        where: { emailVerified: true, members: { some: {} } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        ...(cursor && { cursor, skip: 1 }),
        select: { id: true, members: { select: { role: true } } },
      });
      if (!account) return null;
      if (!isGuestOnlyMembership(account.members.map(({ role }) => role))) return account.id;
      cursor = { id: account.id };
    }
  });
}
