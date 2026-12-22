import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AdapterContext, JobPublisher } from "@rakazo/adapter-kit";
import {
  computerAllowanceCheckJob,
  createAdapterContext,
  SandboxSizeUnavailableError,
} from "@rakazo/adapter-kit";
import {
  FakeSandboxProvider,
  LocalAgentHomeStore,
  provisionComputer,
  SepayBillingProvider,
  sleepComputerIfIdle,
} from "@rakazo/adapters";
import type { ComputerSize } from "@rakazo/contracts";
import {
  BillingStatusSchema,
  PREPAID_COMPUTER_EXHAUSTED,
  TRIAL_SANDBOX_ALLOWANCE_CENTS,
} from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { asSystem, createDb, createThreadEvents, planComputerSize } from "@rakazo/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createBillingService } from "./billing.js";

const dbTests = process.env.VERIFY_DATABASE && process.env.DATABASE_URL ? describe : describe.skip;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** 10 credits are an hour of the small computer at the provider's 1.7 cents. */
const CREDIT_CENTS = 0.17;

type Plan = "trial" | "standard" | "pro";

/** A sized provider: a stopped machine takes the size it is started at, a running one keeps its. */
class SizedSandbox extends FakeSandboxProvider {
  readonly machines = new Map<string, ComputerSize>();
  readonly refused = new Set<ComputerSize>();
  own = false;
  ignoreRequestedSize = false;
  reportSizeOnProvision = true;
  metered = true;

  override describe() {
    return { ...super.describe(), id: "instabox" };
  }

  billsWhileRunning() {
    return this.metered;
  }

  async ownConnection() {
    return this.own;
  }

  async readComputerSize(ref: { id: string }) {
    return this.machines.get(ref.id);
  }

  override async provision(
    request: Parameters<FakeSandboxProvider["provision"]>[0] & { size?: ComputerSize },
    context: AdapterContext,
  ) {
    const id = `fake-${request.botId}`;
    const current = this.machines.get(id);
    const running = this.boxes.get(id)?.running === true;
    const wanted = running || this.ignoreRequestedSize ? undefined : request.size;
    if (wanted && wanted !== current && this.refused.has(wanted))
      throw new SandboxSizeUnavailableError("not_offered");
    const ref = await super.provision(request, context);
    const size = wanted ?? current ?? "standard";
    this.machines.set(ref.id, size);
    return {
      ...ref,
      kind: "instabox",
      ownConnection: this.own,
      ...(this.reportSizeOnProvision && { size }),
    };
  }

  /** The provider pausing a machine the app still records as running. */
  pauseBehindOurBack(botId: string) {
    const box = this.boxes.get(`fake-${botId}`);
    if (box) box.running = false;
  }
}

dbTests("computer credits and power levels on prepaid plans", () => {
  const stamp = `${process.pid}-${Date.now()}`;
  const created: string[] = [];
  const sepay = new SepayBillingProvider({
    apiKey: `sepay-credits-${stamp}`,
    bankCode: "MB",
    bankName: "MB Bank",
    accountNumber: "0123456789",
    accountHolder: "VNBOT TEST",
    orderCodePrefix: "VNBT",
    catalog: {
      currency: "vnd",
      tiers: {
        standard: { monthlyAmount: 100_000, annualAmount: 1_000_000 },
        pro: { monthlyAmount: 200_000, annualAmount: 2_000_000 },
      },
    },
  });
  const jobs = {
    enqueue: vi.fn(async () => undefined),
    enqueueIn: vi.fn(async () => undefined),
    enqueueManyIn: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    cancelIn: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  } as unknown as JobPublisher;
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  let dir: string;
  let owners = 0;

  async function configure(prepaid: { creditCents?: number } = { creditCents: CREDIT_CENTS }) {
    const paid = { computerHours: 10, storageGB: 1 };
    const path = join(dir, `config-${owners}-${Math.random()}.json`);
    await writeFile(
      path,
      JSON.stringify({
        benefits: [],
        prepaid: {
          trial: {
            days: 7,
            referralDays: 1,
            computerAllowanceCents: 85,
            computerHours: 5,
            storageGB: 1,
          },
          standard: {
            ...paid,
            monthlyVnd: 100_000,
            computerAllowanceCents: 339.83,
            computerSizes: ["small", "standard"],
          },
          pro: {
            ...paid,
            monthlyVnd: 200_000,
            computerAllowanceCents: 680,
            computerSizes: ["small", "standard", "large"],
          },
          ...prepaid,
        },
      }),
    );
    vi.stubEnv("COMMERCE_CONFIG_PATH", path);
  }

  beforeAll(async () => {
    db = createDb(process.env.DATABASE_URL!);
    prisma = asSystem(db.prisma);
    dir = await mkdtemp(join(tmpdir(), "computer-credits-"));
  });

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2030-03-10T08:00:00Z"));
    await configure();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await prisma.computerRun.deleteMany({ where: { computerId: { startsWith: `cr-${stamp}` } } });
    await prisma.organization.deleteMany({ where: { id: { in: created } } });
    await prisma.user.deleteMany({ where: { id: { in: created } } });
    await db.prisma.$disconnect();
    await db.pool.end();
    await rm(dir, { recursive: true, force: true });
  });

  async function joinSpace(organizationId: string, userId: string, role: "owner" | "member") {
    const id = role === "owner" ? userId : `member-${userId}`;
    const data = { id, organizationId, userId, role, createdAt: new Date() };
    await prisma.member.create({ data });
    await prisma.spaceMember.create({ data: { ...data, spaceId: organizationId } });
  }

  /** An organization on `plan` with its owner's Team Computer, never started. */
  async function tenant(plan: Plan, account: { byokInterval?: "year" } = {}) {
    owners += 1;
    const id = `cr-${stamp}-${owners}`;
    const now = new Date();
    const ends = new Date(+now + (account.byokInterval ? 365 : 30) * DAY);
    created.push(id);
    await prisma.user.create({
      data: { id, name: "Owner", email: `${id}@example.test`, emailVerified: true },
    });
    await prisma.organization.create({ data: { id, name: "Credits", slug: id, createdAt: now } });
    await prisma.space.create({ data: { id, organizationId: id, name: "Credits" } });
    await joinSpace(id, id, "owner");
    await prisma.billingAccount.create({
      data: {
        organizationId: id,
        customerId: id,
        prepaid: true,
        status: plan === "trial" ? "trialing" : "active",
        ...(plan === "trial"
          ? { trialEndsAt: ends }
          : { byokTier: plan, byokPriceCents: 100_000, paidAt: now }),
        ...account,
        currentPeriodStartsAt: now,
        currentPeriodEndsAt: ends,
      },
    });
    await prisma.computer.create({
      data: { id, spaceId: id, userId: id, scopeKey: id, homeKey: id, kind: "instabox" },
    });
    await prisma.bot.create({
      data: {
        id,
        spaceId: id,
        userId: id,
        name: "Fixture",
        color: "test",
        computerId: id,
        thread: { create: { spaceId: id, userId: id } },
      },
    });

    const actor = {
      userId: id,
      spaceId: id,
      email: `${id}@example.test`,
      isDeploymentOwner: false,
    };
    const sandbox = new SizedSandbox();
    const service = createBillingService({
      prisma,
      provider: sepay,
      sandbox,
      jobs,
      webOrigin: "https://app.vnbot.test",
    });
    const deps = {
      prisma,
      sandbox,
      home: new LocalAgentHomeStore(dir),
      jobs,
      events: createThreadEvents(prisma),
      dataDir: dir,
    };
    return {
      id,
      actor,
      sandbox,
      service,
      status: async () => BillingStatusSchema.parse(await service.status(actor)),
      credits: async () => (await service.status(actor)).computerCredits,
      setting: () => service.computerSizeSetting(actor, "account"),
      choose: (size: ComputerSize) => service.saveComputerSizeSetting(actor, "account", size),
      next: () => planComputerSize(prisma, id),
      start: () => provisionComputer(deps, id, createAdapterContext(actor, id, "credits-test")),
      sleep: () => sleepComputerIfIdle(deps, id, false),
      allowanceDeadline: () => sleepComputerIfIdle(deps, id, true),
      ran: (size: ComputerSize, hours: number) =>
        prisma.computerRun.create({
          data: {
            computerId: id,
            spaceId: id,
            userId: id,
            kind: "instabox",
            size,
            startedAt: new Date(),
            endedAt: new Date(Date.now() + hours * HOUR),
          },
        }),
      runs: () =>
        prisma.computerRun.findMany({
          where: { computerId: id },
          orderBy: { startedAt: "asc" },
          select: { size: true },
        }),
    };
  }

  const advance = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms));

  it("shows exactly the configured credits before anything is used", async () => {
    for (const [plan, total] of [
      ["trial", 500],
      ["standard", 1999],
      ["pro", 4000],
    ] as const) {
      const t = await tenant(plan);
      expect(await t.credits()).toEqual({ left: total, total });
      const status = await t.status();
      expect(status.cloudPricing?.trialCredits).toBe(500);
      expect(status.byokTiers?.map((offer) => offer.computerCredits)).toEqual([1999, 4000]);
    }
  });

  it.each([
    ["small", 10, 10],
    ["standard", 5, 20],
    ["large", 2.5, 40],
  ] as const)(
    "spends the same credits for the same cost at the %s size",
    async (size, hours, rate) => {
      const t = await tenant("pro");
      // Each of these is 17 cents at the provider.
      await t.ran(size, hours);
      advance(DAY);
      expect(await t.credits()).toEqual({ left: 3900, total: 4000 });
      expect((await t.setting())?.credits).toMatchObject({
        left: 3900,
        levels: expect.arrayContaining([{ size, creditsPerHour: rate }]),
      });
    },
  );

  it("rounds what is left down", async () => {
    const t = await tenant("standard");
    await t.ran("small", 1.001);
    advance(DAY);
    // 1999 less 10.01 credits.
    expect((await t.credits())?.left).toBe(1988);
  });

  it("stops the computer at zero credits", async () => {
    const t = await tenant("trial");
    await t.ran("small", 50);
    advance(3 * DAY);
    expect(await t.credits()).toEqual({ left: 0, total: 500 });
    await expect(t.start()).rejects.toThrow(PREPAID_COMPUTER_EXHAUSTED);
  });

  it("refuses to start when a trial has half a credit left", async () => {
    const t = await tenant("trial");
    await t.ran("small", 49.95);
    advance(3 * DAY);
    expect(await t.credits()).toEqual({ left: 0, total: 500 });
    await expect(t.start()).rejects.toThrow(PREPAID_COMPUTER_EXHAUSTED);
  });

  it.each([
    { credits: true, state: "suspended" },
    { credits: false, state: "running" },
  ])(
    "checks the last fraction at the stop deadline (credits=$credits)",
    async ({ credits, state }) => {
      if (!credits) await configure({});
      const t = await tenant("trial");
      await t.ran("small", 49);
      advance(3 * DAY);
      await t.start();
      const duration = credits ? Math.ceil((15_301 * HOUR) / 17_000) : HOUR;
      expect(jobs.enqueue).toHaveBeenCalledWith(
        computerAllowanceCheckJob(t.id, new Date(Date.now() + duration)),
      );
      advance(0.9 * HOUR);
      await t.allowanceDeadline();
      expect((await prisma.computer.findUniqueOrThrow({ where: { id: t.id } })).state).toBe(
        "running",
      );
      advance(0.05 * HOUR);
      await t.allowanceDeadline();
      expect((await prisma.computer.findUniqueOrThrow({ where: { id: t.id } })).state).toBe(state);
    },
  );

  it.each(["no credits", "non-prepaid", "own account", "unmetered"] as const)(
    "keeps fractional allowance behavior for %s",
    async (mode) => {
      if (mode === "no credits") await configure({});
      const t = await tenant("trial");
      if (mode === "non-prepaid") {
        await prisma.billingAccount.update({
          where: { organizationId: t.id },
          data: { prepaid: false },
        });
      }
      t.sandbox.own = mode === "own account";
      t.sandbox.metered = mode !== "unmetered";
      const allowanceHours = mode === "non-prepaid" ? TRIAL_SANDBOX_ALLOWANCE_CENTS / 1.7 : 50;
      await t.ran("small", allowanceHours - 0.05);
      advance(8 * DAY);
      await t.start();
      await t.allowanceDeadline();
      expect((await prisma.computer.findUniqueOrThrow({ where: { id: t.id } })).state).toBe(
        "running",
      );
    },
  );

  it("holds a trial to the small computer through the API", async () => {
    const t = await tenant("trial");
    await expect(t.choose("standard")).rejects.toThrow("does not include");
    await expect(t.choose("large")).rejects.toThrow("does not include");
    await expect(t.service.saveComputerSizeSetting(t.actor, "space", "standard")).rejects.toThrow(
      "does not include",
    );
    await expect(t.next()).resolves.toBe("small");
    expect(await t.setting()).toMatchObject({
      size: "small",
      available: ["small"],
      credits: {
        levels: [
          { size: "small", creditsPerHour: 10 },
          { size: "standard", creditsPerHour: 20, plan: "standard" },
          { size: "large", creditsPerHour: 40, plan: "pro" },
        ],
      },
    });
  });

  it("offers Standard small and standard, and keeps large for Pro", async () => {
    const t = await tenant("standard");
    await expect(t.next()).resolves.toBe("standard");
    await expect(t.choose("large")).rejects.toThrow("does not include");
    await expect(t.service.saveComputerSizeSetting(t.actor, "space", "large")).rejects.toThrow(
      "does not include",
    );
    await t.choose("small");
    await expect(t.next()).resolves.toBe("small");
    expect(await t.setting()).toMatchObject({
      size: "small",
      available: ["small", "standard"],
      credits: { levels: expect.arrayContaining([expect.objectContaining({ plan: "pro" })]) },
    });
  });

  it("offers Pro all three, and a downgrade falls back to the largest the plan has", async () => {
    const t = await tenant("pro");
    await expect(t.next()).resolves.toBe("standard");
    for (const size of ["small", "standard", "large"] as const) {
      await t.choose(size);
      await expect(t.next()).resolves.toBe(size);
    }
    await prisma.billingAccount.update({
      where: { organizationId: t.id },
      data: { byokTier: "standard" },
    });
    await expect(t.next()).resolves.toBe("standard");
    expect(await t.setting()).toMatchObject({ size: "standard", savedSize: "large" });
  });

  it("meters each stretch at its own size when the size changes mid-period", async () => {
    const t = await tenant("pro");
    await t.start();
    advance(HOUR);
    await t.sleep();
    await t.choose("large");
    await t.start();
    advance(HOUR);
    await t.sleep();
    expect(await t.runs()).toEqual([{ size: "standard" }, { size: "large" }]);
    expect((await t.credits())?.left).toBe(4000 - 20 - 40);
  });

  it("only names visible bots in restarts and backup warnings", async () => {
    const t = await tenant("pro");
    await t.start();
    await t.choose("large");
    await prisma.computer.update({
      where: { id: t.id },
      data: { scope: "dedicated", backupSkippedReason: "bytes", backupSkippedLimit: 5n },
    });
    await prisma.bot.update({ where: { id: t.id }, data: { access: "selected" } });
    const { actor } = await tenant("pro");
    await joinSpace(t.id, actor.userId, "member");
    const setting = () => t.service.computerSizeSetting({ ...actor, spaceId: t.id }, "space");
    expect((await setting())?.credits?.restarts).toEqual([]);
    expect((await setting())?.backupWarnings).toBeUndefined();
    await prisma.bot.update({ where: { id: t.id }, data: { access: "space" } });
    expect((await setting())?.credits?.restarts).toMatchObject([{ botId: t.id, name: "Fixture" }]);
    expect((await setting())?.backupWarnings).toMatchObject([{ name: "Fixture" }]);
  });

  it("offers a restart while a running computer keeps its old size", async () => {
    const t = await tenant("pro");
    await t.start();
    await t.choose("large");
    const pending = { botId: t.id, name: null, runningSize: "standard", nextSize: "large" };
    expect((await t.setting())?.credits?.restarts).toEqual([pending]);
    // Using the running computer neither resizes it nor changes its rate.
    advance(HOUR);
    await t.start();
    expect((await t.credits())?.left).toBe(4000 - 20);
    await t.sleep();
    await t.start();
    expect((await t.setting())?.credits?.restarts).toEqual([]);
    expect(await t.runs()).toEqual([{ size: "standard" }, { size: "large" }]);
  });

  it("meters the new size when the provider paused and resized a computer unseen", async () => {
    const t = await tenant("pro");
    await t.start();
    await t.choose("large");
    t.sandbox.pauseBehindOurBack(t.id);
    advance(HOUR);
    await t.start();
    advance(HOUR);
    await t.sleep();
    expect(await t.runs()).toEqual([{ size: "standard" }, { size: "large" }]);
  });

  it.each([
    { prepaid: true, credits: true, ownConnection: false, split: true },
    { prepaid: true, credits: false, ownConnection: false, split: false },
    { prepaid: false, credits: true, ownConnection: false, split: false },
    { prepaid: true, credits: true, ownConnection: true, split: false },
  ])(
    "meters a confirmed resize after a failed probe (prepaid=$prepaid credits=$credits own=$ownConnection)",
    async ({ prepaid, credits, ownConnection, split }) => {
      if (!credits) await configure({});
      const t = await tenant("pro");
      if (!prepaid) {
        await prisma.billingAccount.update({
          where: { organizationId: t.id },
          data: { prepaid: false },
        });
      }
      t.sandbox.own = ownConnection;
      if (split) await t.choose("small");
      const initial = (await t.start()).size;
      advance(HOUR);
      await t.start();
      t.sandbox.pauseBehindOurBack(t.id);
      t.sandbox.machines.set(`fake-${t.id}`, "large");
      t.sandbox.ignoreRequestedSize = true;
      const status = vi
        .spyOn(t.sandbox, "isRunning")
        .mockRejectedValue(Object.assign(new Error("status unavailable"), { status: 403 }));
      await expect(t.start()).resolves.toMatchObject({ size: "large" });
      status.mockRestore();
      advance(HOUR);
      await t.sleep();
      expect(await t.runs()).toEqual(
        split ? [{ size: "small" }, { size: "large" }] : [{ size: initial }],
      );
      if (split) expect((await t.credits())?.left).toBe(4000 - 10 - 40);
    },
  );

  it("checks again after a start that did not report its size", async () => {
    const t = await tenant("pro");
    await t.choose("large");
    t.sandbox.ignoreRequestedSize = true;
    t.sandbox.reportSizeOnProvision = false;
    const readSize = vi.spyOn(t.sandbox, "readComputerSize").mockResolvedValueOnce(undefined);
    await expect(t.start()).resolves.toMatchObject({ size: "standard" });
    expect(readSize).toHaveBeenCalledTimes(2);
    advance(HOUR);
    expect((await t.credits())?.left).toBe(4000 - 20);
  });

  it.each([
    ["small", 10],
    ["large", 40],
  ] as const)(
    "meters the requested %s while unknown and corrects the same interval on a live status read",
    async (requested, credits) => {
      const t = await tenant("pro");
      await t.choose(requested);
      t.sandbox.ignoreRequestedSize = true;
      t.sandbox.reportSizeOnProvision = false;
      const readSize = vi
        .spyOn(t.sandbox, "readComputerSize")
        .mockRejectedValueOnce(new Error("status unavailable"))
        .mockResolvedValue(undefined);
      await t.start();
      advance(HOUR);
      expect((await t.credits())?.left).toBe(4000 - credits);
      expect(await prisma.computer.findUniqueOrThrow({ where: { id: t.id } })).toMatchObject({
        runningSize: requested,
        runningSizeConfirmed: false,
      });
      expect(readSize).toHaveBeenCalledTimes(2);
      readSize.mockRestore();
      await expect(t.start()).resolves.toMatchObject({ size: "standard" });
      expect((await t.credits())?.left).toBe(4000 - 20);
      expect(await prisma.computer.findUniqueOrThrow({ where: { id: t.id } })).toMatchObject({
        runningSize: "standard",
        runningSizeConfirmed: true,
      });
      expect(await t.runs()).toEqual([{ size: "standard" }]);
    },
  );

  it("splits the interval when a live status read confirms a different size", async () => {
    const t = await tenant("pro");
    await t.choose("small");
    await t.start();
    advance(HOUR);
    await t.start();
    t.sandbox.machines.set(`fake-${t.id}`, "large");
    await expect(t.start()).resolves.toMatchObject({ size: "large" });
    advance(HOUR);
    expect((await t.credits())?.left).toBe(4000 - 10 - 40);
    expect(await t.runs()).toEqual([{ size: "small" }, { size: "large" }]);
  });

  it.each(["no credits", "non-prepaid", "own account", "unmetered"] as const)(
    "keeps the legacy size fallback for %s",
    async (mode) => {
      if (mode === "no credits") await configure({});
      const t = await tenant("pro");
      if (mode === "non-prepaid") {
        await prisma.billingAccount.update({
          where: { organizationId: t.id },
          data: { prepaid: false },
        });
      }
      t.sandbox.own = mode === "own account";
      t.sandbox.metered = mode !== "unmetered";
      t.sandbox.reportSizeOnProvision = false;
      const readSize = vi.spyOn(t.sandbox, "readComputerSize");
      await t.start();
      await t.start();
      expect(readSize).not.toHaveBeenCalled();
      expect(await t.runs()).toEqual([{ size: "standard" }]);
    },
  );

  it.each([
    { plan: "standard", refusesResize: true },
    { plan: "standard", refusesResize: false },
    { plan: "trial", refusesResize: false },
  ] as const)(
    "pauses and keeps an oversized computer after a downgrade to $plan (refusal=$refusesResize)",
    async ({ plan, refusesResize }) => {
      const t = await tenant("pro");
      await t.choose("large");
      const ref = await t.start();
      const file = new Uint8Array([1, 2, 3]);
      const machine = t.sandbox.boxes.get(ref.id)!;
      machine.files.set("work.txt", { content: file, executable: false });
      advance(HOUR);
      await t.sleep();
      await prisma.billingAccount.update({
        where: { organizationId: t.id },
        data:
          plan === "standard"
            ? { byokTier: "standard" }
            : { status: "trialing", trialEndsAt: new Date(Date.now() + DAY), paidAt: null },
      });
      if (refusesResize) t.sandbox.refused.add("standard");
      else t.sandbox.ignoreRequestedSize = true;
      await expect(t.start()).rejects.toMatchObject({ code: "COMPUTER_PLAN_SIZE_UNAVAILABLE" });
      expect(machine.running).toBe(false);
      expect(await prisma.computer.findUniqueOrThrow({ where: { id: t.id } })).toMatchObject({
        providerRef: ref.providerRef,
        state: "stopped",
      });
      expect(machine.files.get("work.txt")?.content).toEqual(file);
      expect(await t.runs()).toEqual([{ size: "large" }]);
      t.sandbox.refused.clear();
      t.sandbox.ignoreRequestedSize = false;
      await expect(t.start()).resolves.toMatchObject({
        providerRef: ref.providerRef,
        size: plan === "trial" ? "small" : "standard",
      });
    },
  );

  it("checks the current plan before reusing a running computer", async () => {
    const t = await tenant("pro");
    await t.choose("large");
    const ref = await t.start();
    await prisma.billingAccount.update({
      where: { organizationId: t.id },
      data: { byokTier: "standard" },
    });
    await expect(t.start()).rejects.toMatchObject({ code: "COMPUTER_PLAN_SIZE_UNAVAILABLE" });
    expect(t.sandbox.boxes.get(ref.id)?.running).toBe(false);
  });

  it.each(["no credits", "non-prepaid", "own account", "unmetered"] as const)(
    "preserves the provider's fallback for %s",
    async (mode) => {
      if (mode === "no credits") await configure({});
      const t = await tenant("standard");
      if (mode === "non-prepaid") {
        await prisma.billingAccount.update({
          where: { organizationId: t.id },
          data: { prepaid: false },
        });
      }
      t.sandbox.own = mode === "own account";
      t.sandbox.metered = mode !== "unmetered";
      t.sandbox.machines.set(`fake-${t.id}`, "large");
      t.sandbox.ignoreRequestedSize = true;
      await expect(t.start()).resolves.toMatchObject({ size: "large" });
    },
  );

  it.each(["large", "small"] as const)(
    "meters the size it has when the provider refuses %s",
    async (refused) => {
      const t = await tenant("pro");
      await t.start();
      await t.sleep();
      advance(HOUR);
      await t.choose(refused);
      t.sandbox.refused.add(refused);
      await t.start();
      const before = (await t.credits())!.left;
      advance(HOUR);
      await t.sleep();
      expect(await t.runs()).toEqual([{ size: "standard" }, { size: "standard" }]);
      expect((await t.credits())?.left).toBe(before - 20);
    },
  );

  it("leaves a computer on its owner's own provider account at Standard", async () => {
    const t = await tenant("pro");
    await t.choose("large");
    await prisma.computer.update({ where: { id: t.id }, data: { ownConnection: true } });
    await expect(t.next()).resolves.toBe("standard");
  });

  it("changes nothing without a credit value, whatever sizes are configured", async () => {
    await configure({});
    const t = await tenant("pro");
    await prisma.user.update({ where: { id: t.id }, data: { computerSize: "large" } });
    await expect(t.next()).resolves.toBe("standard");
    await expect(t.setting()).resolves.toBeNull();
    await expect(t.choose("small")).rejects.toThrow("unavailable");
    const status = await t.status();
    expect(status.computerCredits).toBeUndefined();
    expect(status.cloudPricing?.trialCredits).toBeUndefined();
    expect(status.byokTiers?.map((offer) => offer.computerCredits)).toEqual([undefined, undefined]);
  });

  it("says when new credits arrive only when they will by themselves", async () => {
    const monthly = await tenant("standard");
    expect((await monthly.credits())?.arrivesAt).toBeUndefined();

    const yearly = await tenant("standard", { byokInterval: "year" });
    expect((await yearly.credits())?.arrivesAt).toBe("2030-04-10T08:00:00.000Z");

    const order = await monthly.service.createOrder(monthly.actor, {
      tier: "standard",
      interval: "month",
    });
    const synthetic = sepay.buildSyntheticPrepaidWebhook({
      orderCode: order.code,
      amountMinor: order.amount,
    });
    const parsed = await sepay.parseWebhook(synthetic.rawBody, synthetic.headers);
    if (typeof parsed !== "object" || parsed === null || !("prepaidTransfer" in parsed))
      throw new Error("Expected a bank transfer");
    await monthly.service.settlePrepaidTransfer(parsed.prepaidTransfer);
    expect((await monthly.credits())?.arrivesAt).toBe("2030-04-09T08:00:00.000Z");
  });
});
