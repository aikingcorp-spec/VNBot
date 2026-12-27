import type { Actor } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import { executorDeps, fakePrisma, fakeRuntime } from "../runs/executor/executor.test-support.js";
import { aiRecipient } from "./ai-consent.js";
import { resolveChatSuggestionModel } from "./chat-suggestion-model.js";

const actor: Actor = {
  spaceId: "shop",
  userId: "sender",
  email: "sender@example.test",
  isDeploymentOwner: false,
};
const provider = "openai-compatible";
const endpoint = "https://models.example.test/v1";
const recipientKey = aiRecipient({ provider, baseUrl: endpoint, use: "model" })?.key;
const bot = { provider, modelId: "small", credentialId: "connection" };
const personal = {
  id: "connection",
  userId: actor.userId,
  secretId: "secret",
  provider,
  userPreferences: [],
};

function fixture({
  consent = true,
  decline = false,
  personalConnection = true,
  spaceLock = false,
  access = true,
  resolvedEndpoint = endpoint,
} = {}) {
  const secret = (baseUrl: string) =>
    JSON.stringify({
      kind: "openai_compatible",
      baseUrl,
      apiKey: "example-key",
      enabledModelIds: ["small"],
    });
  const load = vi.fn(async () => secret(resolvedEndpoint)).mockResolvedValueOnce(secret(endpoint));
  const hasConsent = vi.fn(async (query) =>
    consent && query.where.recipientKey === recipientKey ? { recipientKey } : null,
  );
  const prisma = fakePrisma({
    deploymentSettings: { findUnique: async () => ({ prepaidPlansEnabled: !access }) },
    spacePolicy: {
      findUnique: async () => (spaceLock ? { modelProvider: provider, modelId: "approved" } : null),
    },
    userModelCredential: { findFirst: async () => (personalConnection ? personal : null) },
    secret: { findFirst: async () => ({ id: "secret", ciphertext: "fixture" }) },
    aiDataConsent: { findFirst: hasConsent },
    aiDataDecline: { findFirst: async () => (decline ? { recipientKey } : null) },
  });
  const deps = executorDeps({
    prisma,
    runtime: fakeRuntime(async function* () {}),
    billingEnabled: false,
    secretStore: { load },
    mcpAllowPrivateEndpoint: true,
  });
  return { deps, load, hasConsent, run: () => resolveChatSuggestionModel(deps, actor, bot) };
}

describe("the personal model used for chat suggestions", () => {
  it("pins the member's stored connection and checks consent for its actual address", async () => {
    const { run, hasConsent } = fixture();
    await expect(run()).resolves.toMatchObject({
      provider,
      id: "small",
      connectionId: "connection",
      billing: "custom_endpoint",
      thinkingLevel: "minimal",
      maxTokens: 160,
    });
    expect(hasConsent).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          recipientKey,
          userId: actor.userId,
          spaceId: actor.spaceId,
        }),
      }),
    );
  });

  it.each([{ consent: false }, { decline: true }])(
    "skips a missing or declined model disclosure",
    async (consent) => {
      const { run, load } = fixture(consent);
      await expect(run()).resolves.toBeUndefined();
      expect(load).toHaveBeenCalledTimes(1);
    },
  );

  it("skips when there is no personal connection even if the deployment authorizes a model", async () => {
    const { run, load } = fixture({ personalConnection: false });
    await expect(run()).resolves.toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  });

  it("respects the Space model lock and account entitlement", async () => {
    const locked = fixture({ spaceLock: true });
    await expect(locked.run()).resolves.toBeUndefined();
    const refused = fixture({ access: false });
    await expect(refused.run()).resolves.toBeUndefined();
    expect(refused.load).not.toHaveBeenCalled();
  });

  it("requires consent for a resolved endpoint that changed since the first read", async () => {
    const { run, hasConsent } = fixture({ resolvedEndpoint: "https://different.example.test/v1" });
    await expect(run()).resolves.toBeUndefined();
    expect(hasConsent).toHaveBeenCalledTimes(2);
  });
});
