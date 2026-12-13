import {
  serializeModelSecret,
  validateBotModelChange,
  validateConnectedModelChoice,
} from "@rakazo/adapters";
import { expect, it } from "vitest";
import { owner, setupModelSettings } from "./model-settings.test-support.js";

const provider = "openai-codex";
const astra = "gpt-6.3-astra";
const sol = "gpt-6.2-sol";

function accounts(
  first: string,
  actor = owner,
  ...preferences: { accountId: string; modelId: string; updatedAt?: number }[]
) {
  const plans = new Map<string, string[]>([
    ["a", [astra, sol]],
    ["b", [sol]],
  ]);
  const { call, prisma, deps, roles } = setupModelSettings({
    actor,
    credentialProvider: provider,
    codexCatalog: {
      read: async (_userId, { accountId }) =>
        plans.get(accountId)?.map((slug) => ({
          slug,
          reasoningEfforts: [],
          supportsFastTier: false,
          supportsImages: true,
        })),
    },
  });
  const rows = [first, first === "a" ? "b" : "a"].map((id, i) => ({
    id,
    provider,
    userId: owner.userId,
    secretId: `secret-${id}`,
    label: id,
    createdAt: new Date(100 - i),
    updatedAt: new Date(100 - i),
    userPreferences: preferences
      .filter((preference) => preference.accountId === id)
      .map(({ modelId, updatedAt }) => ({
        modelId,
        thinkingLevel: null,
        updatedAt: new Date(updatedAt ?? 100),
      })),
  }));
  Object.assign(prisma.userModelCredential, {
    findMany: async ({ where }: { where: { userId: string } }) =>
      where.userId === owner.userId ? rows : [],
    findFirst: async ({ where }: { where: { id: string; userId: string } }) =>
      rows.find((r) => r.id === where.id && r.userId === where.userId) ?? null,
  });
  if (preferences.length) {
    Object.assign(prisma.userModelPreference, {
      findMany: async () =>
        rows.flatMap((credential) =>
          credential.userPreferences.map((row) => ({ ...row, credential })),
        ),
    });
  }
  const expires = Date.now() + 60000;
  const secret = (id: string) => ({
    id,
    ciphertext: serializeModelSecret({
      kind: "oauth",
      credential: {
        type: "oauth",
        accountId: id.slice("secret-".length),
        access: "synthetic",
        refresh: "synthetic",
        expires,
      },
    }),
  });
  Object.assign(prisma.secret, {
    findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map(secret),
    findFirst: async ({ where }: { where: { id: string } }) => secret(where.id),
  });
  const save = async (credentialId: string, modelId = astra) =>
    (
      await call("models/setRole", {
        role: "main",
        primary: { provider, modelId, credentialId },
      })
    ).response.status;
  return { call, plans, save, deps, roles };
}

it.each(["a", "b"])(
  "scopes bundled ChatGPT models to the account offering them with %s first",
  async (first) => {
    const { call, save, plans } = accounts(first);
    for (const [procedure, input] of [
      ["models/forRole", { role: "main" }],
      ["models/list", null],
    ] as const) {
      const catalog = (await (await call(procedure, input)).response.json()).json as Array<{
        provider: string;
        id: string;
        credentialIds?: string[];
      }>;
      const models = (id: string) => catalog.filter((e) => e.provider === provider && e.id === id);
      expect(models(astra).map((e) => e.credentialIds)).toEqual([["a"]]);
      expect(models(sol)).toHaveLength(1);
      expect(models(sol)[0]?.credentialIds?.toSorted()).toEqual(["a", "b"]);
    }
    expect(await save("b", sol)).toBe(200);
    expect(await save("b")).toBe(400);
    expect(await save("a")).toBe(200);
    plans.set("a", [sol]);
    expect(await save("a")).toBe(400);
  },
);

it("keeps bundled choices when one ChatGPT catalog is unavailable", async () => {
  const { plans, save } = accounts("b");
  plans.delete("a");
  expect(await save("a")).toBe(200);
  expect(await save("b")).toBe(400);
});

it("checks a bot pin and a routine against their own ChatGPT connection", async () => {
  const { deps, plans } = accounts("b");
  const pin = async (credentialId: string) =>
    validateBotModelChange(
      {
        prisma: deps.prisma,
        secretStore: deps.secrets,
        codexCatalog: deps.codexCatalog,
        refreshExpiredCredential: () => {},
        defaultModel: async () => ({ provider: null, model: null }),
      },
      { ...owner, provider, model: astra, credentialId },
    );
  const routine = async () =>
    validateConnectedModelChoice(deps.prisma, deps.secrets, owner, provider, astra, {
      codexCatalog: deps.codexCatalog,
    });
  expect((await pin("b")).ok).toBe(false);
  expect((await pin("a")).ok).toBe(true);
  expect(await routine()).toBeTruthy();
  plans.set("b", ["future-unrecognized"]);
  expect((await pin("b")).ok).toBe(true);
  expect(await routine()).toBeUndefined();
});

it("does not lend personal connection IDs or an alternate plan to a Space member", async () => {
  const { deps, call, save } = accounts("b", {
    ...owner,
    userId: "member",
    isDeploymentOwner: false,
  });
  Object.assign(deps.prisma, {
    spaceMember: { findFirst: async () => ({ userId: owner.userId }) },
  });
  const response = (await call("models/forRole", { role: "main" })).response;
  expect(response.status).toBe(200);
  const catalog = (await response.json()).json as Array<{
    provider: string;
    id: string;
    credentialIds?: string[];
  }>;
  const shared = catalog.filter((entry) => entry.provider === provider);
  expect(shared.map((entry) => entry.id)).toContain(sol);
  expect(shared.map((entry) => entry.id)).not.toContain(astra);
  expect(shared.every((entry) => entry.credentialIds === undefined)).toBe(true);
  expect(await save("a")).toBe(400);
});

function legacyDefault({ deps, call }: ReturnType<typeof accounts>) {
  const { prisma } = deps;
  Object.assign(prisma, {
    $transaction: async (work: (tx: typeof prisma) => Promise<unknown>) => work(prisma),
    $queryRaw: async () => [{ locked: 1 }],
  });
  return async (modelId = astra) =>
    (await call("models/setDefault", { provider, modelId })).response.status;
}

it("does not silently switch to an older ChatGPT account for the same saved model", async () => {
  const state = accounts(
    "a",
    owner,
    { accountId: "a", modelId: astra, updatedAt: 50 },
    { accountId: "b", modelId: astra },
  );
  const choose = legacyDefault(state);
  expect(await choose()).toBe(400);
  expect(state.roles()).toEqual([]);
  expect(await state.save("a")).toBe(200);
  expect(state.roles()).toContainEqual(
    expect.objectContaining({ credentialId: "a", modelId: astra }),
  );
});

it("validates the exact model it saves even with whitespace in the request", async () => {
  const state = accounts("a", owner, { accountId: "b", modelId: astra });
  const choose = legacyDefault(state);
  expect(await choose(` ${astra} `)).toBe(400);
  expect(state.roles()).toEqual([]);
  state.plans.set("b", [astra, sol]);
  expect(await choose(` ${astra} `)).toBe(200);
  expect(state.roles()).toContainEqual(
    expect.objectContaining({ credentialId: "b", modelId: astra }),
  );
});

it("routes the legacy default picker to the eligible account and rejects a stale choice", async () => {
  const state = accounts("b");
  const { plans, roles } = state;
  const choose = legacyDefault(state);
  expect(await choose()).toBe(200);
  expect(roles()).toContainEqual(expect.objectContaining({ credentialId: "a", modelId: astra }));
  plans.set("a", [sol]);
  expect(await choose()).toBe(400);
});

it("respects a saved model preference without locking out an eligible alternative", async () => {
  const { call, plans, save, deps } = accounts("a", owner, { accountId: "b", modelId: astra });
  const routine = () =>
    validateConnectedModelChoice(deps.prisma, deps.secrets, owner, provider, astra, {
      codexCatalog: deps.codexCatalog,
    });
  const list = async (procedure: "models/list" | "models/forRole") => {
    const { response } = await call(
      procedure,
      procedure === "models/list" ? null : { role: "main" },
    );
    expect(response.status).toBe(200);
    const catalog = (await response.json()).json as Array<{
      id: string;
      provider: string;
      credentialIds?: string[];
    }>;
    return catalog.find((entry) => entry.provider === provider && entry.id === astra);
  };
  expect(await list("models/list")).toBeUndefined();
  expect((await list("models/forRole"))?.credentialIds).toEqual(["a"]);
  expect(await save("b")).toBe(400);
  expect(await save("a")).toBe(200);
  expect(await routine()).toBeTruthy();
  plans.set("b", [astra, sol]);
  expect(await routine()).toBeUndefined();
  expect((await list("models/list"))?.credentialIds?.toSorted()).toEqual(["a", "b"]);
});
