import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it } from "vitest";
import { isOwnUsageChat, readUsageRefusal, usageByModel } from "./read-usage.js";
import { READ_USAGE_OUTSIDE_ERROR } from "./read-usage.tool-definition.js";

describe("who may read usage", () => {
  const owner = { ownerStartedRun: true, messagingChannelRun: false };

  it("lets the owner's own chat read it", () => {
    expect(readUsageRefusal(owner, true, false)).toBeUndefined();
  });

  it("refuses a run a channel, webhook or another person started, before any steering", () => {
    expect(readUsageRefusal({ ...owner, messagingChannelRun: true }, true, false)).toBe(
      READ_USAGE_OUTSIDE_ERROR,
    );
    expect(readUsageRefusal({ ...owner, ownerStartedRun: false }, true, false)).toBe(
      READ_USAGE_OUTSIDE_ERROR,
    );
  });

  it("refuses in a chat other members read", () => {
    expect(readUsageRefusal(owner, false, false)).toBe(READ_USAGE_OUTSIDE_ERROR);
  });

  it("refuses once an outside message arrived mid-turn", () => {
    expect(readUsageRefusal(owner, true, true)).toBe(READ_USAGE_OUTSIDE_ERROR);
  });
});

describe("whose chat may show usage", () => {
  const author = (userId: string) =>
    ({ routine: { findUnique: async () => ({ userId }) } }) as unknown as PrismaClient;
  const chat = {
    run: { userId: "me", trigger: "user", routineId: null },
    bot: { userId: "me" },
    thread: { groupId: null, memberUserId: null },
  };

  it("is the member's own bot chat or private chat, outside any group", async () => {
    expect(await isOwnUsageChat(author("me"), chat)).toBe(true);
    const shared = { ...chat, bot: { userId: "owner" } };
    expect(await isOwnUsageChat(author("me"), shared)).toBe(false);
    expect(
      await isOwnUsageChat(author("me"), {
        ...shared,
        thread: { groupId: null, memberUserId: "me" },
      }),
    ).toBe(true);
    expect(
      await isOwnUsageChat(author("me"), { ...chat, thread: { groupId: "g", memberUserId: null } }),
    ).toBe(false);
  });

  it("counts a routine run only when the member wrote the routine", async () => {
    const routineRun = { ...chat, run: { userId: "me", trigger: "routine", routineId: "r" } };
    expect(await isOwnUsageChat(author("me"), routineRun)).toBe(true);
    expect(await isOwnUsageChat(author("someone"), routineRun)).toBe(false);
  });
});

it("counts a model once however its calls were paid for", () => {
  const row = {
    provider: "p",
    model: "a",
    runs: 1,
    modelCalls: 6,
    inputTokens: 1,
    outputTokens: 1,
    totalTokens: 2,
    cachedTokens: null,
    costUsd: 0.5,
  };
  const merged = usageByModel([
    { ...row, billing: "credits" },
    { ...row, model: "b", modelCalls: 9 },
    { ...row, billing: "api_key", costUsd: null },
  ]);
  expect(merged).toMatchObject([
    { model: "a", modelCalls: 12, totalTokens: 4, costUsd: 0.5, partial: ["costUsd"] },
    { model: "b", modelCalls: 9 },
  ]);
  const [unknown] = usageByModel([
    { ...row, billing: "credits", costUsd: 0 },
    { ...row, billing: "api_key", costUsd: null },
  ]);
  expect(unknown?.costUsd).toBeNull();
});
