import { createRouterClient } from "@orpc/server";
import { InMemoryRealtimeFanout } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import {
  accountPreferencesChangesScope,
  botSharesChangesScope,
  followSpaceChanges,
  integrationInventoryScope,
  memberChangesScope,
  messagingChangesScope,
  pageChangesScope,
  personalCapabilitiesScope,
  spaceChangesTopic,
  vaultChangesScope,
} from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";
import { spaceChangesFor } from "./space-change-procedures.js";

const actor: Actor = {
  spaceId: "space-1",
  userId: "user-1",
  email: "user@rakazo.test",
  isDeploymentOwner: true,
};

const unpausedSpace = { findUnique: async () => null };

const followChatAlerts = async function* (_userId: string, _spaceId: string, signal: AbortSignal) {
  await new Promise((resolve) => signal.addEventListener("abort", resolve));
};

describe("notifications.subscribe space change signals", () => {
  it("sends each change to the actor's Space as its own frame", async () => {
    const controller = new AbortController();
    const followSpaceChanges = vi.fn(async function* (scope: string) {
      if (scope !== actor.spaceId) return;
      yield "computerUpdates" as const;
      yield "runs" as const;
      yield "routines" as const;
    });
    const client = createRouterClient(
      createRouter({
        prisma: { space: unpausedSpace },
        events: { followChatAlerts, followSpaceChanges },
      } as unknown as RouterDeps),
      { context: { actor, signal: controller.signal } },
    );
    try {
      const iterator = (await client.notifications.subscribe({}))[Symbol.asyncIterator]();
      expect((await iterator.next()).value).toEqual({ type: "computerUpdates" });
      expect((await iterator.next()).value).toEqual({ type: "runs" });
      expect((await iterator.next()).value).toEqual({ type: "routines" });
      expect(followSpaceChanges).toHaveBeenCalledWith(actor.spaceId, expect.any(AbortSignal));
    } finally {
      controller.abort();
    }
  });

  it("follows account roster, inventory and organization signals from a paused Space", async () => {
    const controller = new AbortController();
    const chat = vi.fn(followChatAlerts);
    const followSpaceChanges = vi.fn(async function* () {
      yield "pages" as const;
      yield "integrationInventory" as const;
    });
    const followOrganizationChanges = vi.fn(async function* () {
      yield;
    });
    const client = createRouterClient(
      createRouter({
        prisma: { space: { findUnique: async () => ({ pausedAt: new Date() }) } },
        events: {
          followChatAlerts: chat,
          followSpaceChanges,
          followOrganizationChanges,
          followRosterChanges: async function* () {
            yield;
          },
        },
      } as unknown as RouterDeps),
      { context: { actor, signal: controller.signal } },
    );
    try {
      const stream = (await client.notifications.subscribe())[Symbol.asyncIterator]();
      expect([
        (await stream.next()).value,
        (await stream.next()).value,
        (await stream.next()).value,
      ]).toEqual(
        expect.arrayContaining([
          { type: "integrationInventory" },
          { type: "organizations" },
          { type: "roster" },
        ]),
      );
      expect(chat).not.toHaveBeenCalled();
      expect(followSpaceChanges).toHaveBeenCalledExactlyOnceWith(
        integrationInventoryScope(actor.userId),
        expect.any(AbortSignal),
      );
    } finally {
      controller.abort();
    }
  });

  it.each([
    ["capabilities", personalCapabilitiesScope],
    ["messaging", messagingChangesScope],
    ["pages", pageChangesScope],
    ["preferences", accountPreferencesChangesScope],
    ["vault", vaultChangesScope],
    ["botShares", botSharesChangesScope],
    ["integrationInventory", integrationInventoryScope],
  ] as const)(
    "delivers opening %s signals on the signed-in account's topic",
    async (kind, scopeForUser) => {
      const controller = new AbortController();
      const followSpaceChanges = vi.fn(async function* (scope: string) {
        if ((kind !== "pages" && scope === actor.spaceId) || scope === scopeForUser(actor.userId)) {
          yield kind;
        }
      });
      const client = createRouterClient(
        createRouter({
          prisma: { space: unpausedSpace },
          events: { followChatAlerts, followSpaceChanges },
        } as unknown as RouterDeps),
        { context: { actor, signal: controller.signal } },
      );
      try {
        const iterator = (await client.notifications.subscribe())[Symbol.asyncIterator]();
        expect((await iterator.next()).value).toEqual({ type: kind });
        expect(followSpaceChanges).toHaveBeenCalledWith(
          scopeForUser(actor.userId),
          expect.any(AbortSignal),
        );
      } finally {
        controller.abort();
      }
    },
  );

  it("opens overlapping topics once per kind without history and keeps both topics live", async () => {
    const realtime = new InMemoryRealtimeFanout();
    const controller = new AbortController();
    const client = createRouterClient(
      createRouter({
        prisma: { space: unpausedSpace },
        events: { followChatAlerts, followSpaceChanges: followSpaceChanges.bind(null, realtime) },
        realtime,
      } as unknown as RouterDeps),
      { context: { actor, signal: controller.signal } },
    );
    let capabilities = 0;
    const stream = await client.notifications.subscribe({ cursor: "" });
    const drain = (async () => {
      for await (const frame of stream) {
        if (frame.type === "capabilities") capabilities++;
      }
    })();
    try {
      await flush();
      expect(capabilities).toBe(1);
      for (const scope of [actor.spaceId, personalCapabilitiesScope(actor.userId)]) {
        await realtime.publish(spaceChangesTopic(scope), "capabilities");
        await flush();
      }
      expect(capabilities).toBe(3);
    } finally {
      controller.abort();
      await drain;
    }
  });

  it("replays shared and private notes and waiting cards only in the right Space", async () => {
    const changes: Array<{ topic: string; payload: string }> = [];
    const realtime = Object.assign(new InMemoryRealtimeFanout(), {
      changeCursor: () => String(changes.length),
      changesSince: (id: string) => changes.slice(Number(id)),
    });
    const read = async (cursor: string) => {
      const controller = new AbortController();
      const client = createRouterClient(
        createRouter({
          prisma: { space: unpausedSpace },
          events: { followChatAlerts },
          realtime,
        } as unknown as RouterDeps),
        { context: { actor, signal: controller.signal } },
      );
      const kinds: string[] = [];
      try {
        for await (const frame of await client.notifications.subscribe({ cursor })) {
          if (frame.type === "heartbeat" && frame.cursor) {
            controller.abort();
            return { cursor: frame.cursor, kinds };
          }
          kinds.push(frame.type);
        }
        throw new Error("Missing notification checkpoint");
      } finally {
        controller.abort();
      }
    };
    const initial = await read("");
    for (const scope of [
      "other-space",
      memberChangesScope({ ...actor, userId: "other" }),
      memberChangesScope({ ...actor, spaceId: "elsewhere" }),
    ]) {
      changes.push(
        { topic: spaceChangesTopic(scope), payload: "scratchpad" },
        { topic: spaceChangesTopic(scope), payload: "dashboard" },
      );
    }
    const missed = await read(initial.cursor);
    expect(missed.kinds).toEqual([]);
    const topic = spaceChangesTopic(memberChangesScope(actor));
    changes.push(
      { topic, payload: "dashboard" },
      { topic: spaceChangesTopic(actor.spaceId), payload: "scratchpad" },
      { topic, payload: "dashboard" },
    );
    expect((await read(missed.cursor)).kinds).toEqual(["dashboard", "scratchpad"]);
  });

  it("ends the stream half a minute after space change signals fail", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const followSpaceChanges = vi.fn(async function* () {
      yield "runs" as const;
      throw new Error("subscribe failed");
    });
    const client = createRouterClient(
      createRouter({
        prisma: { space: unpausedSpace },
        events: { followChatAlerts, followSpaceChanges },
      } as unknown as RouterDeps),
      { context: { actor, signal: controller.signal } },
    );
    try {
      const iterator = (await client.notifications.subscribe())[Symbol.asyncIterator]();
      expect((await iterator.next()).value).toEqual({ type: "runs" });
      const started = Date.now();
      let endedAt: number | undefined;
      // Heartbeats and alerts keep flowing until the stream ends.
      const drained = (async () => {
        try {
          while (!(await iterator.next()).done);
        } catch (error) {
          endedAt = Date.now();
          throw error;
        }
      })();
      drained.catch(() => {});
      await vi.advanceTimersByTimeAsync(29_000);
      expect(endedAt).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1_000);
      await expect(drained).rejects.toThrow("subscribe failed");
      expect(endedAt! - started).toBe(30_000);
    } finally {
      controller.abort();
      vi.useRealTimers();
    }
  });
});

describe("computer.dismissUpdate", () => {
  it("signals the Space only when a failed update was dismissed", async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const publishSpaceChange = vi.fn(async () => {});
    const client = createRouterClient(
      createRouter({
        prisma: {
          computerUpdate: { updateMany },
          space: unpausedSpace,
          spaceMember: { findUnique: vi.fn(async () => ({ role: "member" })) },
        },
        events: { publishSpaceChange },
      } as unknown as RouterDeps),
      { context: { actor } },
    );
    await client.computer.dismissUpdate({ id: "update-1" });
    expect(publishSpaceChange).toHaveBeenCalledExactlyOnceWith(actor.spaceId, "computerUpdates");
    updateMany.mockResolvedValueOnce({ count: 0 });
    await client.computer.dismissUpdate({ id: "update-1" });
    expect(publishSpaceChange).toHaveBeenCalledOnce();
  });
});

describe("space change procedures", () => {
  it("signals routines after a routine is removed", async () => {
    const publishSpaceChange = vi.fn(async () => {});
    const client = createRouterClient(
      createRouter({
        prisma: {
          space: unpausedSpace,
          routine: {
            findFirst: vi.fn(async () => ({ id: "routine-1", userId: actor.userId })),
            delete: vi.fn(async () => ({})),
          },
        },
        jobs: { cancel: vi.fn(async () => {}) },
        events: { publishSpaceChange },
      } as unknown as RouterDeps),
      { context: { actor } },
    );
    await client.routines.remove({ routineId: "routine-1" });
    expect(publishSpaceChange).toHaveBeenCalledExactlyOnceWith(actor.spaceId, "routines");
  });

  it("maps a created artifact to the artifacts signal", () => {
    expect(spaceChangesFor(["artifacts", "create"])).toEqual(["artifacts"]);
  });

  it.each(["choose", "dismissFocus"])(
    "signals runs after onboarding.%s, so an open Dashboard drops the card",
    (procedure) => {
      expect(spaceChangesFor(["onboarding", procedure])).toEqual(["runs"]);
    },
  );
});
