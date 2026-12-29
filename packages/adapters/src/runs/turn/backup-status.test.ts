import { AI_CONSENT_REQUIRED } from "@rakazo/contracts";
import { expect, it, vi } from "vitest";
import { aiRecipient } from "../../models/ai-consent.js";
import { assertBackupChoice } from "../../models/model-ai-recipient.js";
import type { RunContext } from "../assembly/run-context.js";
import { runHostingMode } from "../assembly/run-runtime.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import { announceBackup } from "./backup-status.js";
import { resolveConnectedModelKey } from "./run-model.js";

it("distinguishes hosted and standalone runs independently of the model billing switch", () => {
  expect(runHostingMode(false, {})).toBe("self-hosted");
  expect(runHostingMode(false, { VNBOT_HOSTED_PREPAID: "1" })).toBe("hosted");
  expect(runHostingMode(true, {})).toBe("hosted");
});

it("requires the sender's exact credit choice and affirmative recipient decision before resolving the backup", async () => {
  const scope = { userId: "sender", spaceId: "space" };
  const choice = {
    provider: "openai",
    modelId: "fixture",
    creditOfferingId: "offering",
    position: 1,
  };
  const own = vi.fn().mockResolvedValue([]);
  const decision = vi.fn().mockResolvedValue(null);
  const deps = {
    billingEnabled: true,
    prisma: {
      userModelRoleChoice: { findMany: own },
      spaceSettingOverride: { findUnique: async () => null },
      aiDataDecision: { findFirst: decision },
    },
  } as unknown as ExecutorDeps;
  const resolve = () =>
    resolveConnectedModelKey(
      deps,
      scope,
      choice.provider,
      choice.modelId,
      undefined,
      true,
      "credits:offering",
      "main-backup",
    );
  await expect(resolve()).rejects.toThrow(AI_CONSENT_REQUIRED);
  expect(decision).not.toHaveBeenCalled();
  own.mockResolvedValue([choice]);
  await expect(resolve()).rejects.toThrow(AI_CONSENT_REQUIRED);
  const recipientKey = aiRecipient({ provider: choice.provider, use: "model" })!.key;
  expect(decision).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({ ...scope, recipientKey, decision: "ALLOWED" }),
    }),
  );
  decision.mockResolvedValue({ recipientKey });
  await expect(
    assertBackupChoice(deps.prisma, scope, choice.provider, choice.modelId, "credits:offering"),
  ).resolves.toBeUndefined();
  await expect(
    assertBackupChoice(deps.prisma, scope, choice.provider, choice.modelId, "credits:other"),
  ).rejects.toThrow(AI_CONSENT_REQUIRED);
});

it("uses only the owner's working status, never a deliverable message", async () => {
  const append = vi.fn();
  const ctx = {
    run: { trigger: "messaging", userId: "owner" },
    bot: { userId: "owner" },
    thread: { memberUserId: "owner" },
    deps: { events: { append } },
    state: { reply: {} },
    userLocale: "en",
  } as unknown as RunContext;
  await announceBackup(ctx, "usage_limit_reached");
  ctx.run.trigger = "user";
  ctx.thread.groupId = "group";
  await announceBackup(ctx, "usage_limit_reached");
  ctx.thread.groupId = null;
  ctx.thread.memberUserId = "other";
  await announceBackup(ctx, "usage_limit_reached");
  expect(append).not.toHaveBeenCalled();
  ctx.thread.memberUserId = "owner";
  await announceBackup(ctx, "usage_limit_reached");
  expect(append).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      type: "thread.progress",
      payload: expect.objectContaining({
        activity: true,
        text: expect.stringContaining("backup AI"),
      }),
    }),
  );
});
