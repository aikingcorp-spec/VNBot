import type { Actor } from "@rakazo/contracts";
import { expect, it, vi } from "vitest";
import { executorDeps, fakePrisma, fakeRuntime } from "../runs/executor/executor.test-support.js";
import { resolveLiveControlModel } from "./live-control-model.js";

const actor: Actor = {
  spaceId: "shop",
  userId: "caller",
  email: "caller@example.test",
  isDeploymentOwner: false,
};

function resolve({ owner = "caller", lock = "", access = true } = {}) {
  const load = vi.fn(async () =>
    JSON.stringify({
      kind: "oauth",
      provider: "openai-codex",
      credential: {
        type: "oauth",
        access: "example-access",
        refresh: "example-refresh",
        expires: Date.now() + 3_600_000,
        accountId: "example-account",
      },
    }),
  );
  const credential = {
    id: "own",
    userId: owner,
    secretId: "secret",
    provider: "openai-codex",
    userPreferences: [],
  };
  const deps = executorDeps({
    prisma: fakePrisma({
      deploymentSettings: { findUnique: async () => ({ prepaidPlansEnabled: !access }) },
      spacePolicy: {
        findUnique: async () => (lock ? { modelProvider: lock, modelId: "approved" } : null),
      },
      userModelCredential: { findFirst: async () => credential },
      secret: { findFirst: async () => ({ id: "secret", ciphertext: "fixture" }) },
    }),
    runtime: fakeRuntime(async function* () {}),
    billingEnabled: false,
    secretStore: { load },
  });
  return { load, model: resolveLiveControlModel(deps, actor, "own") };
}

it("acts on the sign-in that carries the call", async () => {
  await expect(resolve().model).resolves.toMatchObject({
    provider: "openai-codex",
    id: expect.any(String),
    connectionId: "own",
    billing: "subscription",
    thinkingLevel: "low",
  });
});

it.each([
  ["someone else's sign-in", { owner: "someone-else" }, "VOICE_SETTINGS_CHANGED"],
  ["a Space that allows only another provider", { lock: "anthropic" }, "FORBIDDEN"],
  ["a member without a plan", { access: false }, "FORBIDDEN"],
])("refuses %s before reading any credential", async (_name, options, code) => {
  const { model, load } = resolve(options);
  await expect(model).rejects.toMatchObject({ code });
  expect(load).not.toHaveBeenCalled();
});
