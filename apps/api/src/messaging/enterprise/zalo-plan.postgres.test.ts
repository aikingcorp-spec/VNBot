// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EncryptedSecretStore,
  GraphileJobPublisher,
  InMemoryRealtimeFanout,
  migrateJobQueue,
  ZaloChannel,
} from "@rakazo/adapters";
import type { Emit } from "@rakazo/adapters/channel-test-support";
import { ChannelRelay, ChannelWorker, deferred } from "@rakazo/adapters/channel-test-support";
import type { PrismaClient } from "@rakazo/db";
import {
  asSystem,
  createDb,
  listCustomerChannels,
  provisionMessagingIdentity,
  runAsSystem,
} from "@rakazo/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const url = process.env.DATABASE_URL;
const DAY = 86_400_000;
describe.skipIf(!url || !process.env.VERIFY_DATABASE)("Zalo and the plan that pays for it", () => {
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  let jobs: GraphileJobPublisher;
  let channel: ZaloChannel;
  let dir: string;
  const realtime = new InMemoryRealtimeFanout();
  const organizations: string[] = [];
  const users: string[] = [];

  beforeAll(async () => {
    await migrateJobQueue(process.env.DATABASE_MIGRATION_URL ?? url!);
    db = createDb(url!);
    prisma = asSystem(db.prisma);
    jobs = new GraphileJobPublisher(db.pool);
    // The real setting is one row that every suite shares.
    const sold = new Proxy(prisma, {
      get: (target, key) =>
        key === "deploymentSettings"
          ? { findUnique: async () => ({ prepaidPlansEnabled: true }) }
          : Reflect.get(target, key),
    });
    const encryptionKey = "test-channel-key";
    channel = new ZaloChannel({
      prisma: sold,
      secrets: new EncryptedSecretStore(encryptionKey),
      jobs,
      realtime,
      encryptionKey,
      origin: undefined,
    });
    dir = await mkdtemp(join(tmpdir(), "zalo-plan-"));
    const resources = { computerAllowanceCents: 1, computerHours: 1, storageGB: 1 };
    await writeFile(
      join(dir, "config.json"),
      JSON.stringify({
        benefits: [],
        prepaid: {
          trial: { ...resources, days: 7, referralDays: 1, personalZalo: 1, idleZaloDays: 3 },
          standard: { ...resources, monthlyVnd: 100_000, personalZalo: 1 },
          pro: { ...resources, monthlyVnd: 200_000, personalZalo: 2 },
        },
      }),
    );
  });
  beforeEach(() => {
    vi.stubEnv("COMMERCE_CONFIG_PATH", join(dir, "config.json"));
  });
  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    await prisma.messagingIdentity.deleteMany({ where: { userId: { in: users } } });
    await prisma.organization.deleteMany({ where: { id: { in: organizations } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await jobs.close();
    await realtime.close();
    await db.prisma.$disconnect();
    await db.pool.end();
  });

  async function shop() {
    const owner = await runAsSystem("create plan fixture", () =>
      provisionMessagingIdentity(db.prisma, {
        provider: "email",
        address: `plan-${randomUUID()}@example.test`,
      }),
    );
    const { organizationId } = await prisma.space.findUniqueOrThrow({
      where: { id: owner.spaceId },
    });
    organizations.push(organizationId);
    users.push(owner.userId);
    const actor = {
      spaceId: owner.spaceId,
      userId: owner.userId,
      email: "shop@example.test",
      isDeploymentOwner: false,
    };
    const plan = async (data: { status: string; byokTier?: string; endsAt: Date }) => {
      const { endsAt, ...rest } = data;
      const values = { ...rest, prepaid: true, trialEndsAt: endsAt, currentPeriodEndsAt: endsAt };
      await prisma.billingAccount.upsert({
        where: { organizationId },
        create: { organizationId, customerId: `plan-${organizationId}`, ...values },
        update: values,
      });
    };
    const begin = (way: "bot" | "personal") => channel.begin(actor, { way, botId: owner.botId });
    const connections = async () =>
      (await channel.list(actor, "cloud")).connections.map(({ id, status, lastError }) => ({
        id,
        status,
        lastError,
      }));
    return { actor, owner, plan, begin, connections };
  }
  const later = () => new Date(Date.now() + DAY);

  function offlineWorker(hooks: {
    connections?: ZaloChannel;
    pollingOnWake?: string;
    launch?: () => void;
    failFirst?: boolean;
    starts?: (number | undefined)[];
    live?: (count: number) => void;
    ready?: (id: string, emit: Emit) => void;
  }) {
    let live = 0;
    const started = new Set<string>();
    return new ChannelWorker(
      hooks.connections ?? channel,
      ".",
      () => {
        hooks.launch?.();
        return {
          available: () => true,
          known: Promise.resolve(),
          open(emit, signal) {
            const done = deferred<void>();
            hooks.live?.(++live);
            let stopped = false;
            const end = () => {
              if (stopped) return;
              stopped = true;
              hooks.live?.(--live);
              done.resolve();
            };
            signal.addEventListener("abort", end, { once: true });
            return {
              stop: end,
              exited: done.promise,
              async call(command) {
                if (command.type === "describe")
                  return { ways: ["personal" as const, "bot" as const] };
                if (command.type === "send") return { handle: randomUUID() };
                if (command.type !== "start") return {};
                const c = command.credentials;
                const id = c.way === "personal" ? c.session : c.way === "bot" ? c.token : undefined;
                if (!id) throw new Error("Expected the synthetic receiver's account ID");
                hooks.starts?.push(command.since);
                if (hooks.failFirst) {
                  hooks.failFirst = false;
                  await emit({ type: "status", error: "unavailable" });
                  return {};
                }
                await emit({ type: "ready", account: id });
                hooks.ready?.(id, emit);
                const polling = id === hooks.pollingOnWake && started.has(id);
                started.add(id);
                return { resting: c.way === "bot" && !polling };
              },
            };
          },
        };
      },
      async function* () {
        yield { source: "offline", version: "1.0.0" };
      },
    );
  }
  it("bounds simultaneous live webhook receivers at restart", async () => {
    const s = await shop();
    await s.plan({ status: "active", byokTier: "standard", endsAt: later() });
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      const { id } = await s.begin("bot");
      ids.push(id);
      const row = await prisma.messagingInstallation.findUniqueOrThrow({ where: { id } });
      await channel.replace(row, { way: "bot", token: id }, "connected");
    }
    let peak = 0;
    const worker = offlineWorker({
      live: (count) => {
        peak = Math.max(peak, count);
      },
    });
    const ram = vi.spyOn(process, "constrainedMemory").mockReturnValue(120 * 1024 * 1024);
    const stop = await worker.start();
    try {
      expect(peak).toBeLessThanOrEqual(1);
    } finally {
      ram.mockRestore();
      await stop();
      await prisma.messagingInstallation.deleteMany({ where: { id: { in: ids } } });
    }
  });

  it("shares memory across shops and replaces just the changed lease while a bot place stays free", async () => {
    const ids: string[] = [];
    for (const s of await Promise.all([shop(), shop(), shop()])) {
      await s.plan({ status: "active", byokTier: "standard", endsAt: later() });
      const { id } = await s.begin("personal");
      ids.push(id);
      const row = await prisma.messagingInstallation.findUniqueOrThrow({ where: { id } });
      await channel.replace(row, { way: "personal", session: id }, "connected");
    }
    const starts: string[] = [];
    const counts: number[] = [];
    let programs = 0;
    const worker = offlineWorker({
      launch: () => programs++,
      live: (count) => counts.push(count),
      ready: (id) => starts.push(id),
    });
    // Of three places, only two can be held by listeners.
    const ram = vi.spyOn(process, "constrainedMemory").mockReturnValue(360 * 1024 * 1024);
    const stop = await worker.start();
    try {
      await vi.waitFor(() => expect(starts).toEqual(ids));
      const first = await prisma.messagingInstallation.findUniqueOrThrow({
        where: { id: ids[0]! },
      });
      await channel.replace(first, { way: "personal", session: first.id }, "connected");
      await vi.waitFor(() => expect(starts).toEqual([...ids, first.id]));
      expect(counts).toEqual([1, 2, 3, 2, 3]);
      expect(programs).toBe(1);
    } finally {
      ram.mockRestore();
      await stop();
      await prisma.messagingInstallation.deleteMany({ where: { id: { in: ids } } });
    }
  });

  it("drains two personal messages in order when the worker restarts during the first", async () => {
    const s = await shop();
    await s.plan({ status: "active", byokTier: "standard", endsAt: later() });
    const { id } = await s.begin("personal");
    const row = await prisma.messagingInstallation.findUniqueOrThrow({ where: { id } });
    await channel.replace(row, { way: "personal", session: id }, "connected");
    const blocked = deferred<void>();
    const release = deferred<void>();
    const received: string[] = [];
    const unsubscribe = await channel.listen(async (_, message) => {
      received.push(message.content);
      if (message.content === "first") {
        blocked.resolve();
        await release.promise;
      }
    });
    const ready = deferred<Emit>();
    const worker = offlineWorker({ ready: (_, emit) => ready.resolve(emit) });
    const stop = await worker.start();
    try {
      const emit = await ready.promise;
      const input = (text: string) =>
        emit({
          type: "inbound",
          message: {
            chat: "buyer",
            sender: "buyer",
            name: "Buyer",
            event: text,
            text,
            self: false,
            audienceChecked: true,
          },
        });
      const first = input("first");
      await blocked.promise;
      const settled = Promise.allSettled([first, input("second")]);
      const stopping = stop();
      release.resolve();
      await stopping;
      const status = (await settled).map((p) => p.status);
      const stopAgain = await worker.start();
      await stopAgain();
      expect({ received, status }).toEqual({
        received: ["first", "second"],
        status: ["fulfilled", "fulfilled"],
      });
    } finally {
      release.resolve();
      await stop();
      await unsubscribe();
      await prisma.messagingInstallation.deleteMany({ where: { id } });
    }
  });
  it("answers what was written during a restart, and knows its own cut-off reply", async () => {
    const s = await shop();
    await s.plan({ status: "active", byokTier: "standard", endsAt: later() });
    const { id } = await s.begin("personal");
    const row = await prisma.messagingInstallation.findUniqueOrThrow({ where: { id } });
    await channel.replace(row, { way: "personal", session: id }, "connected");
    await prisma.messagingInstallation.update({
      where: { id },
      data: { updatedAt: new Date(Date.now() - DAY) },
    });
    const taken: { text: string; self: boolean; history: boolean }[] = [];
    const unsubscribe = await channel.listen(async (_, message, { self, history }) => {
      taken.push({ text: message.content, self, history });
    });
    const ready = deferred<Emit>();
    const worker = offlineWorker({ ready: (_, emit) => ready.resolve(emit) });
    const stop = await worker.start();
    const cutOff = randomUUID();
    try {
      const emit = await ready.promise;
      const recovered = (text: string, minutesAgo: number, self = false) =>
        emit({
          type: "inbound",
          message: {
            chat: "buyer",
            sender: self ? id : "buyer",
            name: "Buyer",
            event: randomUUID(),
            text,
            self,
            audienceChecked: true,
            recovered: true,
            readyAt: Date.now(),
            time: Date.now() - minutesAgo * 60_000,
          },
        });
      await recovered("long ago", 60);
      await recovered("during the restart", 1);
      await prisma.messagingOutbound.create({
        data: {
          kind: "team",
          threadId: `zalo~${id}:biz:user:buyer`,
          body: "Reply",
          status: "sent",
          deliveryStatus: "unknown",
          idempotencyKey: cutOff,
        },
      });
      await recovered("Reply", 1, true);
      await prisma.messagingOutbound.deleteMany({ where: { idempotencyKey: cutOff } });
      await recovered("the shop itself", 1, true);
      expect(taken).toEqual([
        { text: "long ago", self: false, history: true },
        { text: "during the restart", self: false, history: false },
        { text: "the shop itself", self: true, history: false },
      ]);
    } finally {
      await prisma.messagingOutbound.deleteMany({ where: { idempotencyKey: cutOff } });
      await stop();
      await unsubscribe();
      await prisma.messagingInstallation.deleteMany({ where: { id } });
    }
  });
  it("hands a stuck receiver to the other worker inside one lease without overlap", async () => {
    const s = await shop();
    await s.plan({ status: "active", byokTier: "standard", endsAt: later() });
    const { id } = await s.begin("personal");
    const row = await prisma.messagingInstallation.findUniqueOrThrow({ where: { id } });
    await channel.replace(row, { way: "personal", session: id }, "connected");
    const blocked = deferred<void>();
    const unfreeze = deferred<void>();
    const unsubscribe = await channel.listen(async () => {
      blocked.resolve();
      await unfreeze.promise;
    });
    const first = deferred<Emit>();
    const next = deferred<void>();
    const live = [0, 0];
    let peak = 0;
    const track = (n: number) => (count: number) => {
      live[n] = count;
      peak = Math.max(peak, live[0]! + live[1]!);
    };
    const stopFirst = await offlineWorker({
      ready: (_, emit) => first.resolve(emit),
      live: track(0),
    }).start();
    const stopNext = await offlineWorker({ ready: () => next.resolve(), live: track(1) }).start();
    try {
      const emit = await first.promise;
      const pending = Promise.allSettled([
        emit({
          type: "inbound",
          message: {
            chat: "buyer",
            sender: "buyer",
            name: "Buyer",
            event: randomUUID(),
            text: "Question",
            self: false,
            audienceChecked: true,
          },
        }),
      ]);
      await blocked.promise;
      await stopFirst();
      await next.promise;
      expect(peak).toBe(1);
      unfreeze.resolve();
      await pending;
    } finally {
      unfreeze.resolve();
      await stopNext();
      await stopFirst();
      await unsubscribe();
      await prisma.messagingInstallation.deleteMany({ where: { id } });
    }
  }, 40000);

  it("preserves a place for webhook replies when a waking bot falls back to polling", async () => {
    const s = await shop();
    await s.plan({ status: "active", byokTier: "standard", endsAt: later() });
    const connections = new ZaloChannel({ ...channel.deps, origin: "https://shop.example.com" });
    const relay = new ChannelRelay(connections.deps);
    const setup = async (way: "personal" | "bot") => {
      const { id } = await s.begin(way);
      const row = await prisma.messagingInstallation.findUniqueOrThrow({ where: { id } });
      await channel.replace(
        row,
        way === "personal" ? { way, session: id } : { way, token: id },
        "connected",
      );
      return id;
    };
    const personal = await setup("personal");
    const first = await setup("bot");
    const second = await setup("bot");
    const ids = [personal, first, second];
    const starts: string[] = [];
    const ram = vi.spyOn(process, "constrainedMemory").mockReturnValue(240 * 1024 * 1024);
    const worker = offlineWorker({
      connections,
      pollingOnWake: first,
      ready: (id) => starts.push(id),
    });
    const stop = await worker.start();
    const keys: string[] = [];
    const send = async (id: string) => {
      const row = await prisma.messagingInstallation.findUniqueOrThrow({ where: { id } });
      const threadId = "zalo~" + id + ":biz:user:buyer";
      await prisma.externalConversation.create({
        data: {
          spaceId: s.owner.spaceId,
          userId: s.owner.userId,
          botId: s.owner.botId,
          provider: "zalo",
          workspaceId: "biz:" + id,
          externalKey: "user:buyer",
          conversationId: threadId,
          channelPaused: false,
          channelInboundAt: new Date(),
        },
      });
      const claimedAt = new Date();
      const key = randomUUID();
      keys.push(key);
      const out = await prisma.messagingOutbound.create({
        data: {
          kind: "team",
          threadId,
          body: "Reply",
          status: "sent",
          claimedAt,
          idempotencyKey: key,
        },
      });
      return relay.send(row, {
        type: "send",
        chat: "buyer",
        text: "Reply",
        group: false,
        byPerson: false,
        outboundId: out.id,
        claimedAt: claimedAt.getTime(),
      });
    };
    try {
      await vi.waitFor(() => expect(starts).toEqual(ids));
      await send(first);
      expect(starts.at(-1)).toBe(first);
      await expect(send(second)).resolves.toMatchObject({ handle: expect.any(String) });
    } finally {
      ram.mockRestore();
      await stop();
      await prisma.messagingOutbound.deleteMany({ where: { idempotencyKey: { in: keys } } });
      await prisma.messagingInstallation.deleteMany({ where: { id: { in: ids } } });
    }
  }, 65000);

  it("keeps a distinct staff reply despite an unconfirmed send", async () => {
    const s = await shop();
    await s.plan({ status: "active", byokTier: "standard", endsAt: later() });
    const { id } = await s.begin("personal");
    const row = await prisma.messagingInstallation.findUniqueOrThrow({ where: { id } });
    await channel.replace(row, { way: "personal", session: id }, "connected");
    await prisma.messagingInstallation.update({
      where: { id },
      data: { updatedAt: new Date(Date.now() - DAY) },
    });
    const taken: { text: string; self: boolean; history: boolean }[] = [];
    const unsubscribe = await channel.listen(async (_, message, { self, history }) => {
      taken.push({ text: message.content, self, history });
    });
    const ready = deferred<Emit>();
    const worker = offlineWorker({ ready: (_, emit) => ready.resolve(emit) });
    const stop = await worker.start();
    const cutOff = randomUUID();
    try {
      const emit = await ready.promise;
      const recovered = (text: string, minutesAgo: number, self = false) =>
        emit({
          type: "inbound",
          message: {
            chat: "buyer",
            sender: self ? id : "buyer",
            name: "Buyer",
            event: randomUUID(),
            text,
            self,
            audienceChecked: true,
            recovered: true,
            readyAt: Date.now(),
            time: Date.now() - minutesAgo * 60_000,
          },
        });
      await prisma.messagingOutbound.create({
        data: {
          kind: "team",
          threadId: `zalo~${id}:biz:user:buyer`,
          body: "Reply",
          createdAt: new Date(Date.now() - 120000),
          status: "sent",
          deliveryStatus: "unknown",
          idempotencyKey: cutOff,
        },
      });
      await recovered("the shop itself", 1, true);
      expect(taken).toEqual([{ text: "the shop itself", self: true, history: false }]);
    } finally {
      await prisma.messagingOutbound.deleteMany({ where: { idempotencyKey: cutOff } });
      await stop();
      await unsubscribe();
      await prisma.messagingInstallation.deleteMany({ where: { id } });
    }
  });
  it("asks for missed messages on the first successful login after a transient outage", async () => {
    const s = await shop();
    await s.plan({ status: "active", byokTier: "standard", endsAt: later() });
    const { id } = await s.begin("personal");
    const row = await prisma.messagingInstallation.findUniqueOrThrow({ where: { id } });
    await channel.replace(row, { way: "personal", session: id }, "connected");
    const starts: (number | undefined)[] = [];
    const ready = deferred<void>();
    const worker = offlineWorker({ failFirst: true, starts, ready: () => ready.resolve() });
    const stop = await worker.start();
    try {
      await ready.promise;
      expect(starts[0]).toBeTypeOf("number");
      expect(starts.at(-1)).toEqual(starts[0]);
    } finally {
      await stop();
      await prisma.messagingInstallation.deleteMany({ where: { id } });
    }
  }, 12000);

  it("still signs out an idle trial waiting for worker capacity", async () => {
    const s = await shop();
    await s.plan({ status: "trialing", endsAt: later() });
    const { id } = await s.begin("personal");
    const row = await prisma.messagingInstallation.findUniqueOrThrow({ where: { id } });
    await channel.replace(row, { way: "personal", session: id }, "connected");
    try {
      await prisma.messagingInstallation.update({
        where: { id },
        data: {
          channelState: "starting",
          channelError: "server_full",
          updatedAt: new Date(Date.now() - 4 * DAY),
        },
      });
      await runAsSystem("release idle trial", () => channel.releaseUnused());
      expect(await s.connections()).toMatchObject([{ status: "error", lastError: "idle" }]);
    } finally {
      await prisma.messagingInstallation.deleteMany({ where: { id } });
    }
  });

  it("verifies raw OA bytes in the API and accepts a customer message without a child", async () => {
    const s = await shop();
    await s.plan({ status: "active", byokTier: "standard", endsAt: later() });
    const oa = new ZaloChannel({ ...channel.deps, origin: "https://shop.example.com" });
    const { id } = await oa.begin(s.actor, { way: "oa", botId: s.owner.botId });
    const row = await prisma.messagingInstallation.findUniqueOrThrow({ where: { id } });
    await oa.replace(
      row,
      { way: "oa", appId: "12", oaSecret: "test", account: "shop" },
      "connected",
    );
    const seen: string[] = [];
    const unsubscribe = await oa.listen(async (_, message) => {
      seen.push(message.content);
    });
    const timestamp = Date.now();
    const raw =
      JSON.stringify(
        {
          app_id: "12",
          timestamp,
          event_name: "user_send_text",
          sender: { id: "buyer" },
          recipient: { id: "shop" },
          message: { msg_id: "one", text: "Xin chào" },
        },
        null,
        2,
      ) + "\n";
    const signature =
      "mac=" +
      createHash("sha256")
        .update("12" + raw + timestamp + "test")
        .digest("hex");
    const post = async (body: string, header?: string) =>
      (
        await oa.surface().handleInstallationWebhook(
          "zalo",
          id,
          new Request("https://shop.example.com", {
            method: "POST",
            headers: header ? { "x-zevent-signature": header } : {},
            body,
          }),
        )
      )?.status;
    try {
      expect(await post(raw)).toBe(401);
      expect(await post(raw, "0".repeat(64))).toBe(401);
      expect(await post(raw.trim(), signature)).toBe(401);
      expect(seen).toEqual([]);
      expect(await post(raw, signature)).toBe(200);
      expect(seen).toEqual(["Xin chào"]);
    } finally {
      await unsubscribe();
      await prisma.messagingInstallation.deleteMany({ where: { id } });
    }
  });

  it("a restart before the idle cutoff does not count as a customer", async () => {
    const s = await shop();
    await s.plan({ status: "trialing", endsAt: new Date(Date.now() + 6 * DAY) });
    const { id } = await s.begin("personal");
    const row = await prisma.messagingInstallation.findUniqueOrThrow({ where: { id } });
    await channel.replace(row, { way: "personal", session: id }, "connected");
    await prisma.messagingInstallation.update({
      where: { id },
      data: {
        createdAt: new Date(Date.now() - 2 * DAY),
        updatedAt: new Date(Date.now() - 2 * DAY),
      },
    });
    const ready = deferred<void>();
    const worker = offlineWorker({ ready: () => ready.resolve() });
    const stop = await worker.start();
    try {
      await ready.promise;
      await runAsSystem("release after four idle days", () =>
        channel.releaseUnused(new Date(Date.now() + 2 * DAY)),
      );
      expect(await s.connections()).toMatchObject([{ status: "error", lastError: "idle" }]);
    } finally {
      await stop();
      await prisma.messagingInstallation.deleteMany({ where: { id } });
    }
  });
  it("reports the receiver that a full worker cannot restore to its shop", async () => {
    const shops = await Promise.all([shop(), shop()]);
    const active = new Set<string>();
    for (const s of shops) {
      await s.plan({ status: "active", byokTier: "standard", endsAt: later() });
      const { id } = await s.begin("personal");
      const row = await prisma.messagingInstallation.findUniqueOrThrow({ where: { id } });
      await channel.replace(row, { way: "personal", session: id }, "connected");
    }
    const worker = offlineWorker({
      ready: (id) => {
        active.add(id);
      },
    });
    const ram = vi.spyOn(process, "constrainedMemory").mockReturnValue(120 * 1024 * 1024);
    const stop = await worker.start();
    try {
      await vi.waitFor(() => expect(active.size).toBe(1));
      const visible = (await Promise.all(shops.map((s) => s.connections()))).flat();
      expect(visible.filter((c) => active.has(c.id))).toMatchObject([
        { status: "connected", lastError: null },
      ]);
      const refused = visible.filter((c) => !active.has(c.id));
      expect(refused.map(({ status, lastError }) => ({ status, lastError }))).toEqual([
        { status: "starting", lastError: "server_full" },
      ]);
      ram.mockRestore();
      await stop();
      const stopLarger = await worker.start();
      try {
        await vi.waitFor(async () =>
          expect((await Promise.all(shops.map((s) => s.connections()))).flat()).toMatchObject([
            { status: "connected", lastError: null },
            { status: "connected", lastError: null },
          ]),
        );
      } finally {
        await stopLarger();
      }
    } finally {
      ram.mockRestore();
      await stop();
    }
  });

  it("omitting optional channel limits keeps a trial unlimited until it ends", async () => {
    const resources = { computerAllowanceCents: 1, computerHours: 1, storageGB: 1 };
    const file = join(dir, "legacy.json");
    await writeFile(
      file,
      JSON.stringify({
        benefits: [],
        prepaid: {
          trial: { ...resources, days: 7, referralDays: 1 },
          standard: { ...resources, monthlyVnd: 100000 },
          pro: { ...resources, monthlyVnd: 200000 },
        },
      }),
    );
    vi.stubEnv("COMMERCE_CONFIG_PATH", file);
    const s = await shop();
    await s.plan({ status: "trialing", endsAt: later() });
    const { id } = await s.begin("personal");
    await s.begin("personal");
    await prisma.messagingInstallation.update({
      where: { id },
      data: { channelState: "connected", updatedAt: new Date(Date.now() - 4 * DAY) },
    });
    await runAsSystem("release idle trials", () => channel.releaseUnused());
    expect(await channel.isActive(id)).toBe(true);
    await s.plan({ status: "trialing", endsAt: new Date(0) });
    expect(await channel.isActive(id)).toBe(false);
  });
  it("carries as many personal accounts as the plan allows, and none once it ends", async () => {
    const { actor, plan, begin, connections } = await shop();
    await plan({ status: "trialing", endsAt: later() });
    const first = await begin("personal");
    await expect(begin("personal")).rejects.toMatchObject({ code: "plan_limit" });
    expect((await channel.list(actor, "cloud")).ways).toContainEqual({
      way: "personal",
      unavailableReason: "plan_limit",
    });
    const bot = await begin("bot");
    const connected = async (id: string) =>
      (await listCustomerChannels(channel.deps.prisma, actor)).find(
        (row) => row.id === `zalo/biz:${id}`,
      )?.connected;
    await prisma.messagingInstallation.updateMany({
      where: { id: { in: [first.id, bot.id] } },
      data: { channelState: "connected" },
    });
    expect(await connected(first.id)).toBe(true);
    await plan({ status: "trialing", endsAt: new Date(Date.now() - 1000) });
    expect(await connected(first.id)).toBe(false);
    expect(await connected(bot.id)).toBe(false);
    expect(await channel.isActive(first.id)).toBe(false);
    expect(await connections()).toContainEqual({
      id: first.id,
      status: "paused",
      lastError: "plan_ended",
    });
    await expect(begin("bot")).rejects.toMatchObject({ code: "plan_ended" });

    // Paying brings it back as it was; a smaller plan keeps the one connected first.
    await plan({ status: "active", byokTier: "pro", endsAt: later() });
    expect(await channel.isActive(first.id)).toBe(true);
    const second = await begin("personal");
    expect(await channel.isActive(second.id)).toBe(true);
    await plan({ status: "active", byokTier: "standard", endsAt: later() });
    expect(await channel.isActive(first.id)).toBe(true);
    expect(await channel.isActive(second.id)).toBe(false);
    await prisma.messagingInstallation.update({
      where: { id: second.id },
      data: { channelState: "connected" },
    });
    expect(await connected(first.id)).toBe(true);
    expect(await connected(second.id)).toBe(false);
    expect(await connected(bot.id)).toBe(true);
  });

  it("signs out a trial's personal account nobody writes to, and no other", async () => {
    const connected = async (status: string, wrote?: Date) => {
      const { owner, plan, begin, connections } = await shop();
      await plan({ status, byokTier: "standard", endsAt: later() });
      const { id } = await begin("personal");
      await prisma.messagingInstallation.update({
        where: { id },
        data: { channelState: "connected" },
      });
      await prisma.$executeRaw`UPDATE messaging_installations SET "updatedAt" = ${new Date(Date.now() - 4 * DAY)} WHERE id = ${id}`;
      if (wrote)
        await prisma.externalConversation.create({
          data: {
            provider: "zalo",
            workspaceId: `biz:${id}`,
            externalKey: "user:abc",
            conversationId: `zalo~${id}:biz:user:abc`,
            spaceId: owner.spaceId,
            userId: owner.userId,
            botId: owner.botId,
            channelInboundAt: wrote,
          },
        });
      return async () => (await connections())[0];
    };
    const unused = await connected("trialing");
    const used = await connected("trialing", new Date(Date.now() - DAY));
    const paid = await connected("active");
    await runAsSystem("release unused channels", () => channel.releaseUnused());
    expect(await unused()).toMatchObject({ status: "error", lastError: "idle" });
    expect(await used()).toMatchObject({ status: "connected", lastError: null });
    expect(await paid()).toMatchObject({ status: "connected", lastError: null });
  });

  it("takes a Zalo Bot message at its address only with the word Zalo was given", async () => {
    const { plan, begin } = await shop();
    await plan({ status: "active", byokTier: "standard", endsAt: later() });
    const { id } = await begin("bot");
    const row = await prisma.messagingInstallation.findUniqueOrThrow({ where: { id } });
    await channel.replace(row, { way: "bot", token: "1:sample", secret: "word" }, "connected");
    const deliver = vi.fn(async () => {});
    const stop = await channel.listen(deliver);
    const post = async (word: string, body: unknown) =>
      (
        await channel.surface().handleInstallationWebhook(
          "zalo",
          id,
          new Request("https://shop.example.com", {
            method: "POST",
            headers: { "x-bot-api-secret-token": word },
            body: JSON.stringify(body),
          }),
        )
      )?.status;
    const message = {
      event_name: "message.text.received",
      message: {
        message_id: "m1",
        date: Date.now(),
        from: { id: "abc", display_name: "Customer", is_bot: false },
        chat: { id: "abc", chat_type: "PRIVATE" },
        text: "Hello",
      },
    };
    try {
      expect(await post("other", message)).toBe(401);
      expect(await post("word", { test: true })).toBe(200);
      expect(deliver).not.toHaveBeenCalled();
      expect(await post("word", message)).toBe(200);
      expect(deliver).toHaveBeenCalledTimes(1);
      await plan({ status: "active", endsAt: new Date(Date.now() - 1000) });
      expect(await post("word", message)).toBe(503);
      expect(deliver).toHaveBeenCalledTimes(1);
    } finally {
      await stop();
    }
  });
});
