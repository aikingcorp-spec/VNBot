import type { PrismaClient } from "../database/client.js";

/** Reads the Space role together with the organization membership that granted it. */
export function spaceAndOrganizationMemberRoles(
  db: Pick<PrismaClient, "spaceMember">,
  { spaceId, userId }: { spaceId: string; userId: string },
) {
  return db.spaceMember.findUnique({
    where: { spaceId_userId: { spaceId, userId } },
    select: { role: true, member: { select: { role: true } } },
  });
}

/**
 * Authoritative Space Owner lookup via `space_members.role = "owner"`.
 * Safe when called with partial unit-test Prisma mocks that omit `spaceMember`.
 */
export async function spaceOwnerUserId(
  prisma: Partial<Pick<PrismaClient, "spaceMember">> | undefined,
  spaceId: string | null | undefined,
): Promise<string | null> {
  if (!spaceId || !prisma?.spaceMember?.findFirst) return null;
  const owner = await prisma.spaceMember.findFirst({
    where: { spaceId, role: "owner" },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { userId: true },
  });
  return owner?.userId ?? null;
}
