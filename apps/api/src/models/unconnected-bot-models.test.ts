import type { Actor } from "@rakazo/contracts";
import { expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { readUnconnectedBotModels } from "./unconnected-bot-models.js";

const actor: Actor = { userId: "user-1", spaceId: "space-1", email: "", isDeploymentOwner: false };

function setup(options: { connected?: boolean; locked?: boolean; bots?: number } = {}) {
  const findFirst = vi.fn(async () =>
    options.connected
      ? { id: "own", userId: "user-1", provider: "openai", userPreferences: [] }
      : null,
  );
  const findMany = vi.fn(async () =>
    options.bots === 0 ? [] : [{ modelProvider: "openai", modelId: "own-model" }],
  );
  const deps = {
    prisma: {
      bot: { findMany },
      spacePolicy: {
        findUnique: async () =>
          options.locked
            ? { modelProvider: "google", modelId: "locked", membersCreateBots: true }
            : null,
      },
      userModelPreference: { findFirst: async () => null },
      userModelCredential: { findFirst, findMany: async () => [] },
      spaceMember: { findUnique: async () => null, findFirst: async () => null },
    },
    env: { defaultProvider: "openrouter", defaultModel: "main-model" },
  } as unknown as RouterDeps;
  return { deps, findFirst, findMany };
}

it("lists a bot's own model only while nothing can run it", async () => {
  expect(await readUnconnectedBotModels(setup().deps, actor)).toEqual([
    { provider: "openai", modelId: "own-model", status: "missing" },
  ]);
  expect(await readUnconnectedBotModels(setup({ connected: true }).deps, actor)).toEqual([]);
});

it("says nothing while the Space locks a model, which then answers for every bot", async () => {
  expect(await readUnconnectedBotModels(setup({ locked: true }).deps, actor)).toEqual([]);
});

it("looks up no connection in a Space whose bots all follow the main model", async () => {
  const { deps, findFirst, findMany } = setup({ bots: 0 });
  expect(await readUnconnectedBotModels(deps, actor)).toEqual([]);
  expect(findMany).toHaveBeenCalledOnce();
  expect(findFirst).not.toHaveBeenCalled();
});
