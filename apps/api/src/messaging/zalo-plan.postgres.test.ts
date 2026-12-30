import { randomUUID } from "node:crypto";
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
import { ChannelWorker, deferred } from "@rakazo/adapters/channel-test-support";
import type { PrismaClient } from "@rakazo/db";
import { asSystem, createDb, provisionMessagingIdentity, runAsSystem } from "@rakazo/db";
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
    live?: (count: number) => void;
    ready?: (id: string, emit: Emit) => void;
  }) {
    let live = 0;
    return new ChannelWorker(
      channel,
      ".",
      (_, emit, signal) => {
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
            if (command.type === "describe") return { ways: ["personal" as const, "bot" as const] };
            if (command.type !== "start") return {};
            const c = command.credentials;
            const id = c.way === "personal" ? c.session : c.way === "bot" ? c.token : undefined;
            if (!id) throw new Error("Expected the synthetic receiver's account ID");
            await emit({ type: "ready", account: id });
            hooks.ready?.(id, emit);
            return { resting: c.way === "bot" };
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
    await begin("bot");

    await plan({ status: "trialing", endsAt: new Date(Date.now() - 1000) });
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
