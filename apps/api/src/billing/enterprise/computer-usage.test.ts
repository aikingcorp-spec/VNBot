// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { afterEach, expect, it, vi } from "vitest";
import { createComputerSizes } from "../computer-usage.js";

afterEach(() => vi.unstubAllEnvs());

const actor = { spaceId: "space-a", userId: "user-a", email: "test@example.com" } as Actor;
const oversized = {
  id: "computer-a",
  scope: "team",
  backupSkippedReason: "bytes",
  backupSkippedLimit: 5n,
  backupSkippedSize: 9n,
  bots: [],
  memberBot: null,
};

function sizes(warnings: unknown[]) {
  const findMany = vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
    "AND" in where ? warnings : [{ size: "standard" }],
  );
  const prisma = {
    computer: { findMany },
    spaceMember: { findUnique: async () => ({ role: "owner" }) },
    organization: { findUnique: async () => ({ billing: null }) },
    space: { findFirst: async () => ({ computerSize: null }) },
  } as unknown as PrismaClient;
  const organization = async () => ({ organizationId: "org-a", isOwner: true });
  return createComputerSizes({
    prisma,
    sandbox: undefined,
    realtime: undefined,
    sizable: () => true,
    organization,
    managedOrganization: organization,
  });
}

it("offers no size choice where prepaid plans set the size, but keeps backup warnings", async () => {
  await expect(sizes([]).computerSizeSetting(actor, "space")).resolves.toMatchObject({
    available: ["standard"],
  });
  const dir = await mkdtemp(join(tmpdir(), "prepaid-sizes-"));
  try {
    const path = join(dir, "config.json");
    const plan = {
      monthlyVnd: 100_000,
      computerAllowanceCents: 100,
      computerHours: 10,
      storageGB: 1,
    };
    await writeFile(
      path,
      JSON.stringify({
        benefits: [],
        prepaid: {
          trial: {
            days: 7,
            referralDays: 1,
            computerAllowanceCents: 10,
            computerHours: 1,
            storageGB: 1,
          },
          standard: plan,
          pro: { ...plan, monthlyVnd: 200_000 },
        },
      }),
    );
    vi.stubEnv("COMMERCE_CONFIG_PATH", path);
    await expect(sizes([]).computerSizeSetting(actor, "space")).resolves.toBeNull();
    await expect(sizes([oversized]).computerSizeSetting(actor, "space")).resolves.toMatchObject({
      fixedByPlan: true,
      backupWarnings: [{ id: "computer-a" }],
    });
    await expect(sizes([]).saveComputerSizeSetting(actor, "space", "large")).rejects.toThrow(
      "unavailable",
    );
  } finally {
    await rm(dir, { recursive: true });
  }
});
