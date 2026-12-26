import { expect, it } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { memberBillingSummary, memberModelCredits } from "./billing.js";

const visitor = { spaceId: "shared", userId: "visitor" };

function guestClient(access: "visitor" | "owner" | "removed") {
  const host = { organizationId: "host", role: "guest" };
  return {
    space: {
      findFirst: async () => null,
      findUnique: async () => ({ organizationId: host.organizationId }),
    },
    member: {
      findUnique: async () => (access === "removed" ? null : host),
      findMany: async () =>
        access === "owner" ? [host, { organizationId: "personal", role: "owner" }] : [host],
    },
    modelCreditAccount: {
      findUnique: async ({ where }: { where: { organizationId: string } }) => ({
        mode: "credits",
        balanceMicros: where.organizationId === "host" ? 10n : 20n,
        grantSpentAt: null,
      }),
    },
  } as unknown as PrismaClient;
}

it.each([
  ["visitor", "host", false, 10n],
  ["owner", "personal", true, 20n],
] as const)(
  "chooses the same wallet for model selection and billing for a guest with %s access",
  async (access, organizationId, isOwner, balanceMicros) => {
    const prisma = guestClient(access);
    await expect(memberBillingSummary(prisma, visitor)).resolves.toMatchObject({
      organizationId,
      isOwner,
      balanceMicros,
      hasCreditAccount: true,
      creditMode: "credits",
    });
    await expect(memberModelCredits(prisma, visitor)).resolves.toMatchObject({ balanceMicros });
  },
);

it("exposes neither wallet when a guest's membership is removed", async () => {
  const prisma = guestClient("removed");
  await expect(memberBillingSummary(prisma, visitor)).resolves.toBeNull();
  await expect(memberModelCredits(prisma, visitor)).resolves.toBeNull();
});
