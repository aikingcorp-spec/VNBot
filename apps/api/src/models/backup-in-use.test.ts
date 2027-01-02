import type { PrismaClient } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { backupInUse } from "./backup-in-use.js";

it("names the backup that answered the person's latest run, and nothing once the main model is back", async () => {
  const findFirst = vi.fn();
  const prisma = { run: { findFirst } } as unknown as PrismaClient;
  const scope = { userId: "user-1", botId: "bot-1" };

  findFirst.mockResolvedValue({ modelProvider: "b", modelId: "backup", backupReason: "limit" });
  expect(await backupInUse(prisma, scope)).toEqual({
    provider: "b",
    modelId: "backup",
    reason: "limit",
  });
  expect(findFirst.mock.calls[0]?.[0].where).toMatchObject(scope);
  // A backup that took over and then failed or was stopped did not do the job.
  expect(findFirst.mock.calls[0]?.[0].where).toMatchObject({ status: "completed" });

  findFirst.mockResolvedValue({ modelProvider: "a", modelId: "main", backupReason: null });
  expect(await backupInUse(prisma, scope)).toBeNull();
  findFirst.mockResolvedValue(null);
  expect(await backupInUse(prisma, scope)).toBeNull();
});
