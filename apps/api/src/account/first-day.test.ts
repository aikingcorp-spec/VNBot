import type { Actor } from "@rakazo/contracts";
import { FIRST_BOT_SPAWN_KEY } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import type { Mock } from "vitest";
import { describe, expect, it, vi } from "vitest";
import { firstDayClientNonce, startFirstDay } from "./first-day.js";

type SendMessage = Parameters<typeof startFirstDay>[0]["sendMessage"];

const actor: Actor = {
  userId: "user-1",
  spaceId: "space-1",
  email: "owner@example.test",
  isDeploymentOwner: false,
};

function makeFixture(overrides?: {
  guidedOnboarding?: boolean;
  businessUrl?: string | null;
  businessNote?: string | null;
  firstDayStartedAt?: Date | null;
  role?: string | null;
  hasSurvey?: boolean;
  bot?: { id: string } | null;
  otherBot?: { id: string } | null;
  otherGroup?: { id: string } | null;
  deletedBot?: { id: string } | null;
  isPersonalGuidedSpace?: boolean;
  hasUsableAi?: boolean;
  canStartComputer?: boolean;
  sendMessage?: Mock<SendMessage>;
}) {
  let startedAt: Date | null = overrides?.firstDayStartedAt ?? null;
  const prisma = {
    user: {
      findUnique: vi.fn(async () => ({
        guidedOnboarding: overrides?.guidedOnboarding ?? true,
        locale: "vi",
        signupSurvey:
          overrides?.hasSurvey === false
            ? null
            : {
                role: overrides?.role ?? "shop",
                businessUrl:
                  overrides && "businessUrl" in overrides
                    ? overrides.businessUrl
                    : "https://shop.example.com",
                businessNote:
                  overrides && "businessNote" in overrides ? overrides.businessNote : null,
                firstDayStartedAt: startedAt,
              },
      })),
    },
    bot: {
      findFirst: vi.fn(async ({ where }: { where: { spawnKey?: string } }) =>
        where.spawnKey === FIRST_BOT_SPAWN_KEY
          ? overrides?.bot === undefined
            ? { id: "chief-1" }
            : overrides.bot
          : (overrides?.otherBot ?? null),
      ),
    },
    chatGroup: { findFirst: vi.fn(async () => overrides?.otherGroup ?? null) },
    botDeletion: { findFirst: vi.fn(async () => overrides?.deletedBot ?? null) },
    signupSurvey: {
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { firstDayStartedAt?: null };
          data: { firstDayStartedAt: Date | null };
        }) => {
          if (where.firstDayStartedAt === null && startedAt !== null) {
            return { count: 0 };
          }
          startedAt = data.firstDayStartedAt;
          return { count: 1 };
        },
      ),
    },
  } as unknown as PrismaClient;

  const sendMessage =
    overrides?.sendMessage ?? vi.fn<SendMessage>(async () => ({ runId: "run-first-day" }));

  return {
    prisma,
    sendMessage,
    deps: {
      prisma,
      isPersonalGuidedSpace: vi.fn(async () => overrides?.isPersonalGuidedSpace ?? true),
      hasUsableAi: vi.fn(async () => overrides?.hasUsableAi ?? true),
      canStartComputer: vi.fn(async () => overrides?.canStartComputer ?? true),
      buildPrompt: vi.fn(
        ({ businessUrl, businessNote }) =>
          `untrusted:${JSON.stringify(businessUrl ?? businessNote ?? "")}`,
      ),
      sendMessage,
    },
  };
}

describe("startFirstDay", () => {
  it("starts at most one run under two concurrent submissions", async () => {
    const fixture = makeFixture();
    const [first, second] = await Promise.all([
      startFirstDay(fixture.deps, actor, { botId: "chief-1", consent: true }),
      startFirstDay(fixture.deps, actor, { botId: "chief-1", consent: true }),
    ]);
    const started = [first, second].filter((item) => item.started);
    expect(started).toHaveLength(1);
    expect(started[0]).toEqual({ started: true, runId: "run-first-day" });
    expect(fixture.sendMessage).toHaveBeenCalledTimes(1);
    expect(fixture.sendMessage).toHaveBeenCalledWith(actor, {
      botId: "chief-1",
      text: "Đây là cửa hàng của mình: https://shop.example.com/. Chief tìm hiểu giúp mình nhé.",
      clientNonce: firstDayClientNonce(actor.userId),
      serverFirstDay: { prompt: expect.stringContaining("https://shop.example.com") },
    });
  });

  it("refuses to start without explicit consent click", async () => {
    const fixture = makeFixture();
    await expect(
      startFirstDay(fixture.deps, actor, { botId: "chief-1", consent: false }),
    ).resolves.toEqual({ started: false, runId: null });
    expect(fixture.sendMessage).not.toHaveBeenCalled();
  });

  it("refuses for an existing account", async () => {
    const fixture = makeFixture({ guidedOnboarding: false });
    await expect(
      startFirstDay(fixture.deps, actor, { botId: "chief-1", consent: true }),
    ).resolves.toEqual({ started: false, runId: null });
    expect(fixture.sendMessage).not.toHaveBeenCalled();
  });

  it("refuses for an invited account or non-personal Space", async () => {
    const fixture = makeFixture({ isPersonalGuidedSpace: false });
    await expect(
      startFirstDay(fixture.deps, actor, { botId: "chief-1", consent: true }),
    ).resolves.toEqual({ started: false, runId: null });
    expect(fixture.sendMessage).not.toHaveBeenCalled();
  });

  it("refuses when the Space already has another bot, group, or deleted bot", async () => {
    for (const extra of [
      { otherBot: { id: "bot-2" } },
      { otherGroup: { id: "group-1" } },
      { deletedBot: { id: "del-1" } },
    ]) {
      const fixture = makeFixture(extra);
      await expect(
        startFirstDay(fixture.deps, actor, { botId: "chief-1", consent: true }),
      ).resolves.toEqual({ started: false, runId: null });
      expect(fixture.sendMessage).not.toHaveBeenCalled();
    }
  });

  it("refuses when the account has no usable AI", async () => {
    const fixture = makeFixture({ hasUsableAi: false });
    await expect(
      startFirstDay(fixture.deps, actor, { botId: "chief-1", consent: true }),
    ).rejects.toBeInstanceOf(ClientError);
    expect(fixture.sendMessage).not.toHaveBeenCalled();
  });

  it("refuses when the member may not start computers", async () => {
    const fixture = makeFixture({ canStartComputer: false });
    await expect(
      startFirstDay(fixture.deps, actor, { botId: "chief-1", consent: true }),
    ).rejects.toThrow("khởi động máy tính bot");
    expect(fixture.sendMessage).not.toHaveBeenCalled();
  });

  it("refuses non-http(s) and private URLs with a plain message", async () => {
    for (const badUrl of ["javascript:alert(1)", "http://127.0.0.1", "http://192.168.1.5"]) {
      const fixture = makeFixture({ businessUrl: badUrl });
      await expect(
        startFirstDay(fixture.deps, actor, { botId: "chief-1", consent: true }),
      ).rejects.toBeInstanceOf(ClientError);
      expect(fixture.sendMessage).not.toHaveBeenCalled();
    }
  });

  it("starts with a business description when no link was given", async () => {
    const fixture = makeFixture({ businessUrl: null, businessNote: "Small tea shop" });
    await expect(
      startFirstDay(fixture.deps, actor, { botId: "chief-1", consent: true }),
    ).resolves.toEqual({ started: true, runId: "run-first-day" });
    expect(fixture.sendMessage).toHaveBeenCalledTimes(1);
    expect(fixture.sendMessage).toHaveBeenCalledWith(actor, {
      botId: "chief-1",
      text: "Đây là việc mình đang làm: Small tea shop. Chief tìm hiểu giúp mình nhé.",
      clientNonce: firstDayClientNonce(actor.userId),
      serverFirstDay: { prompt: expect.stringContaining("Small tea shop") },
    });
  });

  it("rolls back the claim if dispatching fails before creating a run", async () => {
    const sendMessage = vi
      .fn<SendMessage>()
      .mockRejectedValueOnce(new Error("queue temporarily unavailable"))
      .mockResolvedValueOnce({ runId: "run-retry" });
    const fixture = makeFixture({ sendMessage });
    await expect(
      startFirstDay(fixture.deps, actor, { botId: "chief-1", consent: true }),
    ).rejects.toThrow("queue temporarily unavailable");
    await expect(
      startFirstDay(fixture.deps, actor, { botId: "chief-1", consent: true }),
    ).resolves.toEqual({ started: true, runId: "run-retry" });
  });
});
