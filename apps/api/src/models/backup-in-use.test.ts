import type { PrismaClient } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { backupInUse, disconnectedBotStandIn } from "./backup-in-use.js";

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

it("names the main model while an unpinned bot's own has no connection", async () => {
  const findFirst = vi.fn();
  const deps = {
    prisma: {
      userModelPreference: { findFirst: async () => null },
      userModelCredential: { findFirst, findMany: async () => [] },
      userModelRoleChoice: { findMany: async () => [] },
      spaceModelRoleChoice: { findMany: async () => [] },
      spaceSettingOverride: { findUnique: async () => null },
      spaceMember: { findUnique: async () => null, findFirst: async () => null },
      deploymentSettings: { findUnique: async () => null },
    },
    env: {
      agentRuntime: "pi",
      defaultProvider: "openrouter",
      defaultModel: "main-model",
      deploymentModelConfigured: true,
    },
  } as unknown as RouterDeps;
  const actor = { userId: "user-1", spaceId: "space-1", email: "", isDeploymentOwner: false };
  const bot = {
    modelProvider: "openai",
    modelId: "own-model",
    modelCredentialId: null,
    thinkingLevel: null,
  };

  findFirst.mockResolvedValue(null);
  expect(await disconnectedBotStandIn(deps, actor, bot)).toEqual({
    provider: "openrouter",
    modelId: "main-model",
    reason: "disconnected",
  });
  // A bot pinned to one connection stops instead of moving to the main model.
  expect(
    await disconnectedBotStandIn(deps, actor, { ...bot, modelCredentialId: "removed" }),
  ).toBeNull();
  findFirst.mockResolvedValue({
    id: "own",
    userId: "user-1",
    provider: "openai",
    userPreferences: [],
  });
  expect(await disconnectedBotStandIn(deps, actor, bot)).toBeNull();
});
