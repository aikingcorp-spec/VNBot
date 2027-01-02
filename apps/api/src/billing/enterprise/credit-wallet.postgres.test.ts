// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SandboxProvider } from "@rakazo/adapter-kit";
import {
  computerAllowance,
  migrateJobQueue,
  SepayBillingProvider,
  sandboxAllowance,
} from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { creditBalances } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import type { PrismaClient } from "@rakazo/db";
import {
  applyPrepaidOrderPeriod,
  asSystem,
  createDb,
  grantComputerCredits,
  recordPrepaidTransfer,
} from "@rakazo/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminContext } from "../../cli/admin/admin-command.js";
import { billingRefundRecordCommand } from "../../cli/admin/enterprise/billing-prepaid-command.js";
import { createBillingService } from "../billing.js";

const dbTests = process.env.VERIFY_DATABASE && process.env.DATABASE_URL ? describe : describe.skip;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** One credit is 1,000 micros, so an hour of the small computer is 17 credits. */
const CREDIT_CENTS = 0.1;
const CREDIT = 1_000;
const START = new Date("2031-03-10T08:00:00Z");
const TOP_UP = { vndPerCredit: 300, minCredits: 50, stepCredits: 50, maxCredits: 1_000 };
const REFERRAL = { trial: 10, standard: 40, pro: 90, friend: 7 };

const sandbox = {
  describe: () => ({ id: "instabox" }),
  billsWhileRunning: () => true,
} as unknown as SandboxProvider;

dbTests("gifted and bought computer credits", () => {
  const stamp = `${process.pid}-${Date.now()}`;
  const created: string[] = [];
  const sepay = new SepayBillingProvider({
    apiKey: `sepay-wallet-${stamp}`,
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
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  let service: ReturnType<typeof createBillingService>;
  const onCreditsAdded = vi.fn<(organizationId: string) => void>();
  let dir: string;
  let tenants = 0;

  async function configure(
    credits: object | undefined = { topUp: TOP_UP, referral: REFERRAL },
    prepaid: object = {},
  ) {
    const paid = { computerHours: 10, storageGB: 1 };
    const path = join(dir, `config-${Math.random()}.json`);
    await writeFile(
      path,
      JSON.stringify({
        benefits: [],
        prepaid: {
          creditCents: CREDIT_CENTS,
          ...(credits && { credits: { giftMonths: 2, ...credits } }),
          vatRates: [{ ratePercent: 8, effectiveAt: "2030-01-01T00:00:00Z" }],
          trial: {
            days: 7,
            referralDays: 3,
            referralLimit: 3,
            computerAllowanceCents: 10,
            computerHours: 5,
            storageGB: 1,
          },
          standard: { ...paid, monthlyVnd: 100_000, computerAllowanceCents: 20 },
          pro: { ...paid, monthlyVnd: 200_000, computerAllowanceCents: 50 },
          ...prepaid,
        },
      }),
    );
    vi.stubEnv("COMMERCE_CONFIG_PATH", path);
  }

  beforeAll(async () => {
    db = createDb(process.env.DATABASE_URL!);
    prisma = asSystem(db.prisma);
    dir = await mkdtemp(join(tmpdir(), "credit-wallet-"));
    service = createBillingService({
      prisma,
      onCreditsAdded,
      provider: sepay,
      sandbox,
      webOrigin: "https://app.vnbot.test",
      jobs: { enqueueIn: async () => undefined },
    });
  });

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(START);
    await configure();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await prisma.computerRun.deleteMany({ where: { spaceId: { in: created } } });
    await prisma.organization.deleteMany({ where: { id: { in: created } } });
    await prisma.user.deleteMany({ where: { id: { in: created } } });
    await db.prisma.$disconnect();
    await db.pool.end();
    await rm(dir, { recursive: true, force: true });
  });

  const at = (ms: number) => new Date(+START + ms);

  /** An organization whose plan period began at START, or one that has not chosen a plan. */
  async function tenant(plan?: "trial" | "standard" | "pro", interval: "month" | "year" = "month") {
    tenants += 1;
    const id = `wallet-${stamp}-${tenants}`;
    created.push(id);
    await prisma.user.create({
      data: { id, name: "Owner", email: `${id}@example.test`, emailVerified: true },
    });
    await prisma.organization.create({ data: { id, name: "Wallet", slug: id, createdAt: START } });
    await prisma.space.create({ data: { id, organizationId: id, name: "Wallet" } });
    const member = { id, organizationId: id, userId: id, role: "owner", createdAt: START };
    await prisma.member.create({ data: member });
    await prisma.spaceMember.create({ data: { ...member, spaceId: id } });
    await prisma.modelCreditAccount.create({ data: { organizationId: id, mode: "byok" } });
    if (plan) {
      const trial = plan === "trial";
      const ends = at((trial ? 7 : interval === "year" ? 365 : 31) * DAY);
      await prisma.billingAccount.create({
        data: {
          organizationId: id,
          customerId: `prepaid_${id}`,
          prepaid: true,
          status: trial ? "trialing" : "active",
          byokTier: trial ? "standard" : plan,
          byokInterval: interval,
          byokPriceCents: 100_000,
          currentPeriodStartsAt: START,
          currentPeriodEndsAt: ends,
          trialEndsAt: trial ? ends : null,
          subscribedAt: START,
          paidAt: trial ? null : START,
        },
      });
    }
    const actor: Actor = {
      userId: id,
      spaceId: id,
      email: `${id}@example.test`,
      isDeploymentOwner: false,
    };
    return { id, actor };
  }

  /** The small computer running between two moments counted from START. */
  const ran = (organizationId: string, fromHours: number, toHours: number) =>
    prisma.computerRun.create({
      data: {
        computerId: `wallet-${stamp}-${randomUUID()}`,
        spaceId: organizationId,
        userId: organizationId,
        kind: "instabox",
        size: "small",
        startedAt: at(fromHours * HOUR),
        endedAt: at(toHours * HOUR),
      },
    });

  const grant = (
    organizationId: string,
    kind: "gift" | "bought",
    credits: number,
    expiresAt?: Date,
  ) =>
    prisma.$transaction((tx) =>
      grantComputerCredits(tx, {
        organizationId,
        kind,
        amountMicros: credits * CREDIT,
        source: `test:${randomUUID()}`,
        expiresAt,
      }),
    );

  async function balance(organizationId: string, save = false) {
    const allowance = (await sandboxAllowance(
      { prisma, sandbox },
      organizationId,
      new Date(),
      save,
    ))!;
    const { left, gift, bought } = creditBalances(allowance, CREDIT_CENTS);
    return { plan: left, gift: gift?.left ?? 0, bought: bought?.left ?? 0 };
  }

  const refusal = async (organizationId: string) =>
    (await computerAllowance({ prisma, sandbox }, { spaceId: organizationId, kind: "instabox" }))
      ?.refusal;

  const pay = async (orderCode: string, amountMinor: number, eventId?: number) => {
    const webhook = sepay.buildSyntheticPrepaidWebhook({ orderCode, amountMinor, eventId });
    const parsed = await sepay.parseWebhook(webhook.rawBody, webhook.headers);
    if (typeof parsed !== "object" || !parsed || !("prepaidTransfer" in parsed))
      throw new Error("Expected a transfer");
    return service.settlePrepaidTransfer(parsed.prepaidTransfer);
  };

  it("spends the plan first, then gifts, then bought credits, and never a debt", async () => {
    const { id } = await tenant("standard");
    await grant(id, "bought", 100);
    await grant(id, "gift", 30, at(60 * DAY));

    await ran(id, 0, 10); // 170 of the plan's 200
    vi.setSystemTime(at(10 * HOUR));
    expect(await balance(id)).toEqual({ plan: 30, gift: 30, bought: 100 });

    await ran(id, 10, 13); // 221
    vi.setSystemTime(at(13 * HOUR));
    expect(await balance(id, true)).toEqual({ plan: 0, gift: 9, bought: 100 });
    expect(await balance(id, true)).toEqual({ plan: 0, gift: 9, bought: 100 });

    await ran(id, 13, 15); // 255
    vi.setSystemTime(at(15 * HOUR));
    expect(await balance(id, true)).toEqual({ plan: 0, gift: 0, bought: 75 });
    expect(await refusal(id)).toBeNull();

    await ran(id, 15, 20); // 340, 10 more than there was
    vi.setSystemTime(at(20 * HOUR));
    expect(await balance(id)).toEqual({ plan: 0, gift: 0, bought: 0 });
    expect(await refusal(id)).toBeTruthy();
    await grant(id, "bought", 50);
    expect(await balance(id, true)).toEqual({ plan: 0, gift: 0, bought: 50 });
    expect(await refusal(id)).toBeNull();
  });

  it("leaves use from before the first credits out", async () => {
    const { id } = await tenant("trial");
    await ran(id, 0, 8); // 136 of 100
    vi.setSystemTime(at(8 * HOUR));
    await grant(id, "gift", 40, at(60 * DAY));
    expect(await balance(id)).toEqual({ plan: 0, gift: 40, bought: 0 });
  });

  it("takes last month's extra use from the credits when the plan's month renews", async () => {
    const { id } = await tenant("standard", "year");
    await grant(id, "bought", 100);
    expect(await balance(id, true)).toEqual({ plan: 200, gift: 0, bought: 100 });
    await ran(id, 1, 14); // 221
    // Nothing looked at the balance until the next month had begun.
    vi.setSystemTime(new Date("2031-04-10T09:00:00Z"));
    expect(await balance(id)).toEqual({ plan: 200, gift: 0, bought: 79 });
    expect(await balance(id, true)).toEqual({ plan: 200, gift: 0, bought: 79 });
    expect(await balance(id, true)).toEqual({ plan: 200, gift: 0, bought: 79 });
  });

  it("charges a gift that ended for the use it covered, and drops the rest", async () => {
    const { id } = await tenant("standard");
    await grant(id, "gift", 30, at(14 * HOUR));
    await grant(id, "bought", 100);
    await ran(id, 0, 13); // 221
    vi.setSystemTime(at(13 * HOUR));
    await balance(id, true);
    vi.setSystemTime(at(20 * HOUR));
    expect(await balance(id, true)).toEqual({ plan: 0, gift: 0, bought: 100 });
  });

  it("takes credits once when several computers settle together", async () => {
    const { id } = await tenant("standard");
    await grant(id, "bought", 100);
    await ran(id, 0, 14); // 238
    vi.setSystemTime(at(14 * HOUR));
    await Promise.all(Array.from({ length: 6 }, () => balance(id, true)));
    expect(await balance(id)).toEqual({ plan: 0, gift: 0, bought: 62 });
  });

  it("keeps credits while no plan runs and offers them again with the next one", async () => {
    const { id, actor } = await tenant("standard");
    await grant(id, "bought", 100);
    await ran(id, 0, 13);
    vi.setSystemTime(at(13 * HOUR));
    await balance(id, true);
    vi.setSystemTime(at(40 * DAY));
    expect(await refusal(id)).toBeTruthy();
    const lapsed = await service.status(actor);
    expect(lapsed.state).toBe("canceled");
    expect(lapsed.keptCredits).toBe(79);
    const order = await service.createOrder(actor, { tier: "standard", interval: "month" });
    expect(await pay(order.code, order.amount)).toMatchObject({ outcome: "applied" });
    expect(await balance(id, true)).toEqual({ plan: 200, gift: 0, bought: 79 });
    expect((await service.status(actor)).keptCredits).toBeUndefined();
  });

  it("sells credits beside the plan, once per payment", async () => {
    const { id, actor } = await tenant("standard");
    const before = await prisma.billingAccount.findUniqueOrThrow({ where: { organizationId: id } });
    expect(await service.status(actor)).toMatchObject({ topUp: { ...TOP_UP, vatRatePercent: 8 } });

    for (const credits of [0, 49, 75, 1_050])
      await expect(service.createTopUpOrder(actor, credits)).rejects.toMatchObject({
        kind: "BAD_REQUEST",
      });
    const order = await service.createTopUpOrder(actor, 100);
    expect(order).toMatchObject({ credits: 100, amount: 32_400, tierName: "100 credits" });
    expect((await service.createTopUpOrder(actor, 100)).id).toBe(order.id);

    expect(await pay(order.code, 32_000, 41)).toMatchObject({ outcome: "underpaid" });
    expect(await balance(id)).toMatchObject({ bought: 0 });
    expect(await pay(order.code, 400, 42)).toMatchObject({ outcome: "credits", credits: 100 });
    expect(await pay(order.code, 400, 42)).toMatchObject({ granted: false });
    expect(onCreditsAdded.mock.calls.filter(([org]) => org === id)).toHaveLength(1);
    expect(await balance(id)).toEqual({ plan: 200, gift: 0, bought: 100 });
    const after = await prisma.billingAccount.findUniqueOrThrow({ where: { organizationId: id } });
    expect(after).toEqual(before);
    expect(await service.getOrder(actor, order.id)).toMatchObject({
      status: "paid",
      credits: 100,
      periodEndsAt: null,
    });
    // An upgrade later deducts the running plan, never the credits.
    expect(await service.listInvoices(actor)).toMatchObject([{ credits: 100, status: "paid" }]);

    const more = await service.createTopUpOrder(actor, 50);
    expect(await pay(more.code, more.amount * 2)).toMatchObject({ credits: 100 });
    expect(await balance(id)).toMatchObject({ bought: 200 });
  });

  it("hides top-ups where they are not on sale or no plan runs", async () => {
    const lapsed = await tenant();
    await expect(service.createTopUpOrder(lapsed.actor, 100)).rejects.toMatchObject({
      kind: "CONFLICT",
    });
    expect((await service.status(lapsed.actor)).topUp).toBeUndefined();
    const { actor } = await tenant("standard");
    await configure({});
    expect(await service.status(actor)).not.toHaveProperty("topUp");
    expect(await service.status(actor)).not.toHaveProperty("friendInvites");
    await expect(service.createTopUpOrder(actor, 100)).rejects.toMatchObject({ kind: "NOT_FOUND" });
  });

  const inviteCode = async (inviter: { actor: Actor }) =>
    new URL((await service.status(inviter.actor)).friendInvites!.url!).searchParams.get("ref")!;

  const refund = (id: string, amount: number) =>
    billingRefundRecordCommand.parse([id, String(amount)], { reason: "Synthetic" })!({
      prisma,
      pool: db.pool,
      env: { realtimeDatabaseUrl: process.env.DATABASE_URL! },
    } as AdminContext);

  const buy = async ({ actor }: { actor: Actor }, tier: "standard" | "pro") => {
    const order = await service.createOrder(actor, { tier, interval: "month" });
    await pay(order.code, order.amount);
    return order;
  };

  it.each([
    ["standard", 40],
    ["pro", 90],
  ] as const)(
    "brings the inviter a friend's %s plan once, and the friend a gift",
    async (tier, worth) => {
      const inviter = await tenant("pro");
      const friend = await tenant();
      expect(await service.claimReferral(friend.actor, await inviteCode(inviter))).toBe(true);
      expect((await service.status(friend.actor)).friendInvites).toMatchObject({ canClaim: false });
      await buy(friend, tier);
      expect(await balance(inviter.id)).toMatchObject({ gift: worth });
      expect(await balance(friend.id)).toMatchObject({ gift: 7 });
      await buy(friend, "pro");
      expect(await balance(inviter.id)).toMatchObject({ gift: worth });
      expect(await balance(friend.id)).toMatchObject({ gift: 7 });
      expect((await service.status(inviter.actor)).friendInvites).toMatchObject({
        used: 1,
        limit: 3,
        earnedCredits: worth,
        credits: { trial: 10, standard: 40, pro: 90 },
        friendCredits: 7,
      });
    },
  );

  it("counts what the friend's trial already brought", async () => {
    const inviter = await tenant("standard");
    const friend = await tenant();
    await service.claimReferral(friend.actor, await inviteCode(inviter));
    await prisma.referral.update({
      where: { organizationId: friend.id },
      data: { outcome: "trial_credits", rewardedAt: new Date() },
    });
    await buy(friend, "pro");
    expect(await balance(inviter.id)).toMatchObject({ gift: 80 });
  });

  it("stops at the invite limit, even when the last friends pay together", async () => {
    const inviter = await tenant("standard");
    const code = await inviteCode(inviter);
    const friends = await Promise.all(Array.from({ length: 5 }, () => tenant()));
    for (const friend of friends) await service.claimReferral(friend.actor, code);
    await Promise.all(friends.map((friend) => buy(friend, "standard")));
    expect(await balance(inviter.id)).toMatchObject({ gift: 120 });
    for (const friend of friends) expect(await balance(friend.id)).toMatchObject({ gift: 7 });
    const invites = (await service.status(inviter.actor)).friendInvites;
    expect(invites).toMatchObject({ used: 3, earnedCredits: 120 });
    expect(invites).not.toHaveProperty("url");
  });

  it("refuses an own code, an unknown code and a claim after paying", async () => {
    const inviter = await tenant("standard");
    const code = await inviteCode(inviter);
    expect(await service.claimReferral(inviter.actor, code)).toBe(false);
    const friend = await tenant();
    expect(await service.claimReferral(friend.actor, "nobody99")).toBe(false);
    const paying = await tenant("standard");
    expect(await service.claimReferral(paying.actor, code)).toBe(false);
    const trialing = await tenant("trial");
    expect(await service.claimReferral(trialing.actor, code)).toBe(true);
  });

  it("withdraws a refunded payment's gifts and bought credits", async () => {
    const inviter = await tenant("standard");
    const friend = await tenant();
    await service.claimReferral(friend.actor, await inviteCode(inviter));
    const plan = await buy(friend, "standard");
    const topUp = await service.createTopUpOrder(friend.actor, 50);
    await pay(topUp.code, topUp.amount);
    expect(await balance(friend.id)).toMatchObject({ gift: 7, bought: 50 });

    await refund(plan.id, 1_000);
    expect(await balance(inviter.id)).toMatchObject({ gift: 40 });
    await refund(plan.id, plan.amount - 1_000);
    expect(await balance(inviter.id)).toMatchObject({ gift: 0 });
    // Bought credits wait for the next plan.
    await buy(friend, "standard");
    expect(await balance(friend.id)).toMatchObject({ gift: 0, bought: 50 });
    await refund(topUp.id, topUp.amount);
    expect(await balance(friend.id)).toMatchObject({ bought: 0 });
  });

  it("ends a plan and gives up its founding place only once everything is refunded", async () => {
    const founding = {
      id: `refund-${stamp}`,
      months: 3,
      endsAt: at(60 * DAY).toISOString(),
      redemptionLimit: 1,
      monthlyVnd: { standard: 80_000, pro: 160_000 },
    };
    await configure(undefined, { founding });
    const buyer = await tenant();
    const visitor = await tenant();
    const price = async (actor: Actor) =>
      (await service.status(actor)).byokTiers?.find((t) => t.tier === "standard")
        ?.monthlyPriceCents;
    const order = await buy(buyer, "standard");
    expect([order.amount, await price(visitor.actor)]).toEqual([86_400, 108_000]);

    expect((await refund(order.id, 1_000)).json).toMatchObject({ planEnded: false });
    expect((await service.status(buyer.actor)).state).toBe("active");
    expect(await price(visitor.actor)).toBe(108_000);

    vi.setSystemTime(at(DAY));
    const result = await refund(order.id, order.amount - 1_000);
    expect(result.json).toMatchObject({ planEnded: true });
    expect(result.text).toContain("Gói đã dừng.");
    expect((await service.status(buyer.actor)).state).toBe("canceled");
    expect(await price(visitor.actor)).toBe(86_400);
    // The place went back, so the refunded buyer pays the list price like anyone who left.
    expect(await price(buyer.actor)).toBe(108_000);
    const again = await buy(buyer, "standard");
    expect(again.amount).toBe(108_000);
    expect(await service.status(buyer.actor)).toMatchObject({ state: "active" });
    expect(await balance(buyer.id)).toMatchObject({ plan: 200 });
  });

  it("refunds a renewal without touching the month that runs, then ends both", async () => {
    const buyer = await tenant();
    const first = await buy(buyer, "standard");
    const next = await buy(buyer, "standard");
    const ends = async () => (await service.status(buyer.actor)).currentPeriodEndsAt;
    const firstEnd = (await service.getOrder(buyer.actor, first.id)).periodEndsAt;
    const nextEnd = await ends();

    const early = await refund(first.id, first.amount);
    expect(early.json).toMatchObject({ planEnded: false });
    expect(early.text).toContain(next.code);
    expect(await ends()).toBe(nextEnd);

    const other = await tenant();
    const kept = await buy(other, "standard");
    const renewal = await buy(other, "standard");
    expect((await refund(renewal.id, renewal.amount)).json).toMatchObject({ planEnded: true });
    expect(await service.status(other.actor)).toMatchObject({
      state: "active",
      currentPeriodEndsAt: (await service.getOrder(other.actor, kept.id)).periodEndsAt,
    });
    vi.setSystemTime(new Date(+new Date(firstEnd!) + HOUR));
    expect(await applyPrepaidOrderPeriod(prisma, { orderId: renewal.id })).toBe("skipped");
    expect((await service.status(other.actor)).state).toBe("canceled");
    vi.setSystemTime(at(HOUR));

    expect((await refund(next.id, next.amount)).json).toMatchObject({ planEnded: true });
    expect((await service.status(buyer.actor)).state).toBe("canceled");
  });

  it("checks the running computers as soon as a refund ends the plan", async () => {
    await migrateJobQueue(process.env.DATABASE_URL!);
    const buyer = await tenant();
    const order = await buy(buyer, "standard");
    const computer = await prisma.computer.create({
      data: {
        userId: buyer.id,
        spaceId: buyer.id,
        homeKey: buyer.id,
        scopeKey: buyer.id,
        kind: "instabox",
        state: "running",
      },
    });
    const checks = async () =>
      (
        await db.pool.query(
          "SELECT payload FROM graphile_worker._private_jobs WHERE payload::text LIKE $1",
          [`%${computer.id}%`],
        )
      ).rows.length;
    await refund(order.id, 1_000);
    expect(await checks()).toBe(0);
    await refund(order.id, order.amount - 1_000);
    expect(await checks()).toBe(1);
    expect(await refusal(buyer.id)).toBeTruthy();
  });

  it("tells the operator what an upgrade's refund leaves unreturned", async () => {
    const buyer = await tenant();
    await buy(buyer, "standard");
    vi.setSystemTime(at(DAY));
    const upgrade = await buy(buyer, "pro");
    expect(upgrade.credit).toBeGreaterThan(0);
    const result = await refund(upgrade.id, upgrade.amount);
    expect(result.json).toMatchObject({ planEnded: true });
    expect(result.text).toContain(`${upgrade.credit} đ`);
    expect((await service.status(buyer.actor)).state).toBe("canceled");
  });

  it("keeps the founding price for the months left after a top-up", async () => {
    await configure(undefined, {
      founding: {
        id: `early-${stamp}`,
        months: 3,
        endsAt: at(20 * DAY).toISOString(),
        redemptionLimit: 5,
        monthlyVnd: { standard: 80_000, pro: 160_000 },
      },
    });
    const buyer = await tenant("trial");
    const first = await buy(buyer, "standard");
    const topUp = await service.createTopUpOrder(buyer.actor, 50);
    await pay(topUp.code, topUp.amount);
    const next = await service.createOrder(buyer.actor, { tier: "standard", interval: "month" });
    expect([first.amount, next.amount]).toEqual([86_400, 86_400]);
  });

  it("counts an hour once when the switch to a renewed plan runs late", async () => {
    const { id, actor } = await tenant("standard");
    await grant(id, "bought", 100);
    await balance(id, true);
    const end = 31 * 24;
    vi.setSystemTime(at((end - 24) * HOUR));
    const order = await service.createOrder(actor, { tier: "standard", interval: "month" });
    await pay(order.code, order.amount);
    await ran(id, end - 12, end + 1);
    vi.setSystemTime(at((end + 1) * HOUR));
    await balance(id, true);
    expect(await applyPrepaidOrderPeriod(prisma, { orderId: order.id })).toBe("applied");
    expect(await balance(id, true)).toEqual({ plan: 183, gift: 0, bought: 96 });
  });

  it("splits a computer that runs through an upgrade between both plans", async () => {
    const { id, actor } = await tenant("standard");
    await grant(id, "bought", 100);
    const run = await prisma.computerRun.create({
      data: {
        computerId: `wallet-${stamp}-${randomUUID()}`,
        spaceId: id,
        userId: id,
        kind: "instabox",
        size: "small",
        startedAt: START,
        lastSeenAt: at(12 * HOUR),
      },
    });
    vi.setSystemTime(at(13 * HOUR));
    await balance(id, true);
    const order = await service.createOrder(actor, { tier: "pro", interval: "month" });
    await pay(order.code, order.amount);
    await balance(id, true);
    vi.setSystemTime(at(14 * HOUR));
    await prisma.computerRun.update({ where: { id: run.id }, data: { endedAt: at(14 * HOUR) } });
    expect(await balance(id, true)).toEqual({ plan: 483, gift: 0, bought: 79 });
  });

  it("spends each credit only on use from when it was valid", async () => {
    const early = await tenant("standard");
    await ran(early.id, 0, 13); // 221, of which 17 after the 12th hour
    vi.setSystemTime(at(12 * HOUR));
    await grant(early.id, "bought", 100); // 204 were used by now
    vi.setSystemTime(at(13 * HOUR));
    expect(await balance(early.id, true)).toEqual({ plan: 0, gift: 0, bought: 83 });

    vi.setSystemTime(START);
    const ending = await tenant("standard");
    await grant(ending.id, "gift", 30, at(13 * HOUR));
    await grant(ending.id, "bought", 100);
    await ran(ending.id, 0, 14); // 21 on the gift, then 17 after it ended
    vi.setSystemTime(at(14 * HOUR));
    expect(await balance(ending.id, true)).toEqual({ plan: 0, gift: 0, bought: 83 });
  });

  it("keeps what a deleted Space used spent", async () => {
    const { id } = await tenant("standard");
    await grant(id, "bought", 100);
    const space = `${id}-extra`;
    await prisma.space.create({ data: { id: space, organizationId: id, name: "Extra" } });
    await prisma.computerRun.create({
      data: {
        computerId: `wallet-${stamp}-${randomUUID()}`,
        spaceId: space,
        kind: "instabox",
        size: "small",
        startedAt: START,
        endedAt: at(13 * HOUR),
      },
    });
    vi.setSystemTime(at(13 * HOUR));
    expect(await balance(id, true)).toEqual({ plan: 0, gift: 0, bought: 79 });
    await prisma.space.delete({ where: { id: space } });
    expect(await balance(id, true)).toEqual({ plan: 0, gift: 0, bought: 79 });
  });

  it("still counts friends whose organization was deleted", async () => {
    const inviter = await tenant("standard");
    const code = await inviteCode(inviter);
    for (let i = 0; i < 4; i += 1) {
      const friend = await tenant();
      await service.claimReferral(friend.actor, code);
      await buy(friend, "standard");
      await prisma.organization.delete({ where: { id: friend.id } });
    }
    expect(await balance(inviter.id)).toMatchObject({ gift: 120 });
    expect((await service.status(inviter.actor)).friendInvites).toMatchObject({ used: 3 });
  });

  it("settles an invite with the next payment when the first could not", async () => {
    const inviter = await tenant("standard");
    const friend = await tenant();
    await service.claimReferral(friend.actor, await inviteCode(inviter));
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT code FROM referral_codes WHERE "organizationId" = ${inviter.id} FOR UPDATE`;
        await buy(friend, "standard");
      },
      { timeout: 20_000 },
    );
    expect(await balance(inviter.id)).toMatchObject({ gift: 0 });
    vi.setSystemTime(at(HOUR));
    // Worth the first plan, and gone with the first plan's money only.
    const upgrade = await buy(friend, "pro");
    expect(await balance(inviter.id)).toMatchObject({ gift: 40 });
    await refund(upgrade.id, upgrade.amount);
    expect(await balance(inviter.id)).toMatchObject({ gift: 40 });
    await buy(friend, "standard");
    expect(await balance(friend.id)).toMatchObject({ gift: 7 });
  }, 30_000);

  it("asks again for money returned before a top-up was paid", async () => {
    const { id, actor } = await tenant("standard");
    const order = await service.createTopUpOrder(actor, 100);
    await pay(order.code, 32_000, 51);
    const payments = () =>
      prisma.billingPayment.findMany({
        where: { orderId: order.id },
        orderBy: { amountMinor: "asc" },
      });
    await refund((await payments())[0]!.id, 32_000);
    expect(await pay(order.code, 400, 52)).toMatchObject({ outcome: "underpaid" });
    expect(await balance(id)).toMatchObject({ bought: 0 });
    expect(await pay(order.code, 32_000, 53)).toMatchObject({ outcome: "credits", credits: 100 });
    // One instalment back is not the whole order.
    await refund((await payments())[0]!.id, 400);
    expect(await balance(id)).toMatchObject({ bought: 100 });
    const last = (await payments()).find((payment) => payment.outcome === "applied")!;
    await refund(last.id, 32_000);
    expect(await balance(id)).toMatchObject({ bought: 0 });
  });

  it("never charges the next plan for a computer that stopped late after the last one", async () => {
    const { id, actor } = await tenant("standard");
    await grant(id, "bought", 100);
    await balance(id, true);
    const end = 31 * 24;
    await ran(id, end - 12, end + 1); // 204 before the plan ended, 221 with the hour after it
    vi.setSystemTime(at((end + 48) * HOUR));
    const order = await service.createOrder(actor, { tier: "standard", interval: "month" });
    await pay(order.code, order.amount);
    expect(await balance(id, true)).toEqual({ plan: 200, gift: 0, bought: 96 });
  });

  it("takes no credits for time a computer turns out not to have run", async () => {
    const { id } = await tenant("standard");
    await grant(id, "bought", 100);
    await balance(id, true);
    const run = await prisma.computerRun.create({
      data: {
        computerId: `wallet-${stamp}-${randomUUID()}`,
        spaceId: id,
        userId: id,
        kind: "instabox",
        size: "small",
        startedAt: START,
        lastSeenAt: at(12 * HOUR),
      },
    });
    vi.setSystemTime(at(14 * HOUR));
    // Shown as if it still ran, but not taken yet.
    expect(await balance(id, true)).toMatchObject({ plan: 0 });
    await prisma.computerRun.update({
      where: { id: run.id },
      data: { endedAt: at(12 * HOUR), endReason: "gone" },
    });
    expect(await balance(id, true)).toEqual({ plan: 0, gift: 0, bought: 96 });
  });

  it("counts a rewarded trial friend whose organization was deleted", async () => {
    const inviter = await tenant("standard");
    const code = await inviteCode(inviter);
    await prisma.phoneTrialGrant.create({
      data: {
        phoneNumber: `+849${Date.now()}`,
        userId: `deleted-${stamp}`,
        organizationId: `deleted-${stamp}`,
        rewardedInviterId: inviter.id,
      },
    });
    for (let i = 0; i < 3; i += 1) {
      const friend = await tenant();
      await service.claimReferral(friend.actor, code);
      await buy(friend, "standard");
    }
    expect(await balance(inviter.id)).toMatchObject({ gift: 80 });
    await prisma.phoneTrialGrant.deleteMany({ where: { rewardedInviterId: inviter.id } });
  });

  it("withdraws the inviter's gift for a refunded friend who deleted the organization", async () => {
    const inviter = await tenant("standard");
    const friend = await tenant();
    await service.claimReferral(friend.actor, await inviteCode(inviter));
    const order = await buy(friend, "standard");
    const payment = await prisma.billingPayment.findFirstOrThrow({ where: { orderId: order.id } });
    await prisma.organization.delete({ where: { id: friend.id } });
    await refund(payment.id, 1_000);
    expect(await balance(inviter.id)).toMatchObject({ gift: 40 });
    await refund(payment.id, order.amount - 1_000);
    expect(await balance(inviter.id)).toMatchObject({ gift: 0 });
  });

  it("withdraws a gift when two instalments are refunded at once after deletion", async () => {
    const inviter = await tenant("standard");
    const friend = await tenant();
    await service.claimReferral(friend.actor, await inviteCode(inviter));
    const order = await service.createOrder(friend.actor, { tier: "standard", interval: "month" });
    await pay(order.code, 1_000, 61);
    await pay(order.code, order.amount - 1_000, 62);
    const payments = await prisma.billingPayment.findMany({ where: { orderId: order.id } });
    expect(await balance(inviter.id)).toMatchObject({ gift: 40 });
    await prisma.organization.delete({ where: { id: friend.id } });
    await Promise.all(payments.map(({ id, amountMinor }) => refund(id, amountMinor)));
    expect(await balance(inviter.id)).toMatchObject({ gift: 0 });
  });

  it("gives nothing for a waiting invite whose first plan was refunded, and keeps the place", async () => {
    const inviter = await tenant("standard");
    const code = await inviteCode(inviter);
    const friend = await tenant();
    await service.claimReferral(friend.actor, code);
    let first: { id: string; amount: number };
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM referrals WHERE "organizationId" = ${friend.id} FOR UPDATE`;
        first = await buy(friend, "standard");
      },
      { timeout: 20_000 },
    );
    vi.setSystemTime(at(HOUR));
    await refund(first!.id, first!.amount);
    await buy(friend, "pro");
    expect(await balance(inviter.id)).toMatchObject({ gift: 0 });
    for (let i = 0; i < 3; i += 1) {
      const other = await tenant();
      await service.claimReferral(other.actor, code);
      await buy(other, "standard");
    }
    expect(await balance(inviter.id)).toMatchObject({ gift: 120 });
  }, 30_000);

  it("never brings spent credits back when a newer purchase is refunded", async () => {
    const { id, actor } = await tenant("standard");
    const older = await service.createTopUpOrder(actor, 50);
    await pay(older.code, older.amount);
    vi.setSystemTime(at(HOUR));
    const newer = await service.createTopUpOrder(actor, 100);
    await pay(newer.code, newer.amount);
    await ran(id, 0, 16); // 272, so 72 beyond the plan
    vi.setSystemTime(at(16 * HOUR));
    expect(await balance(id, true)).toMatchObject({ bought: 78 });
    await refund(newer.id, newer.amount);
    expect(await balance(id, true)).toMatchObject({ bought: 0 });
  });

  it("gives a yearly plan's month its own allowance when nothing was checked in it", async () => {
    const { id, actor } = await tenant();
    const order = await service.createOrder(actor, { tier: "standard", interval: "year" });
    await pay(order.code, order.amount);
    await grant(id, "bought", 100);
    const month = 31 * 24;
    await ran(id, month - 12, month + 1); // 204 before the reset, 17 after it
    vi.setSystemTime(new Date("2031-05-20T08:00:00Z"));
    expect(await balance(id, true)).toEqual({ plan: 200, gift: 0, bought: 96 });
  });

  it("gives a renewed plan its own allowance after a lapse when nothing was checked in it", async () => {
    const { id, actor } = await tenant();
    const first = await service.createOrder(actor, { tier: "standard", interval: "month" });
    await pay(first.code, first.amount);
    await grant(id, "bought", 100);
    const next = await service.createOrder(actor, { tier: "standard", interval: "month" });
    await pay(next.code, next.amount);
    const month = 31 * 24;
    await ran(id, month - 12, month + 1);
    vi.setSystemTime(at((month + 2) * HOUR));
    await applyPrepaidOrderPeriod(prisma, { orderId: next.id });
    vi.setSystemTime(at(90 * DAY));
    const back = await service.createOrder(actor, { tier: "standard", interval: "month" });
    await pay(back.code, back.amount);
    expect(await balance(id, true)).toEqual({ plan: 200, gift: 0, bought: 96 });
  });

  it("counts an operator's extra allowance from when it was added, checked or not", async () => {
    const both = [await tenant("standard"), await tenant("standard")];
    for (const { id } of both) {
      await grant(id, "bought", 100);
      await balance(id, true);
      await ran(id, 0, 13); // 21 beyond the plan
    }
    vi.setSystemTime(at(13 * HOUR));
    for (const { id } of both)
      await prisma.computerAllowanceGrant.create({
        data: { organizationId: id, amountCents: 3, createdAt: new Date() },
      });
    expect(await balance(both[0]!.id, true)).toEqual({ plan: 30, gift: 0, bought: 79 });
    vi.setSystemTime(at(40 * DAY));
    for (const { actor } of both) await buy({ actor }, "standard");
    for (const { id } of both) expect(await balance(id, true)).toMatchObject({ bought: 79 });
  });

  it("ends an unrecorded run when its Space is deleted", async () => {
    vi.useRealTimers();
    const { id } = await tenant("standard");
    const space = `${id}-extra`;
    await prisma.space.create({ data: { id: space, organizationId: id, name: "Extra" } });
    const run = await prisma.computerRun.create({
      data: {
        computerId: `wallet-${stamp}-${randomUUID()}`,
        spaceId: space,
        kind: "instabox",
        size: "small",
        startedAt: new Date(Date.now() - HOUR),
      },
    });
    await prisma.space.delete({ where: { id: space } });
    const ended = await prisma.computerRun.findUniqueOrThrow({ where: { id: run.id } });
    expect(ended).toMatchObject({ organizationId: id, endReason: "deleted" });
    expect(Math.abs(Date.now() - +ended.endedAt!)).toBeLessThan(5_000);
    await prisma.computerRun.delete({ where: { id: run.id } });
  });

  it("gives no waiting reward when the first plan is refunded at the same moment", async () => {
    const inviter = await tenant("standard");
    const friend = await tenant();
    await service.claimReferral(friend.actor, await inviteCode(inviter));
    let first: { id: string; amount: number };
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM referrals WHERE "organizationId" = ${friend.id} FOR UPDATE`;
        first = await buy(friend, "standard");
      },
      { timeout: 20_000 },
    );
    vi.setSystemTime(at(HOUR));
    const renewal = await service.createOrder(friend.actor, {
      tier: "standard",
      interval: "month",
    });
    await Promise.all([pay(renewal.code, renewal.amount), refund(first!.id, first!.amount)]);
    expect(await balance(inviter.id)).toMatchObject({ gift: 0 });
  }, 30_000);

  it("keeps a running plan's allowance when the price list changes", async () => {
    const { id, actor } = await tenant();
    await buy({ actor }, "standard");
    await grant(id, "bought", 100);
    await ran(id, 0, 13); // 221
    vi.setSystemTime(at(13 * HOUR));
    for (const computerAllowanceCents of [15, 40]) {
      const paid = { computerHours: 10, storageGB: 1, monthlyVnd: 100_000 };
      await configure(undefined, { standard: { ...paid, computerAllowanceCents } });
      expect(await balance(id, true)).toEqual({ plan: 0, gift: 0, bought: 79 });
    }
  });

  it("counts a renewal that began before a late switch and an upgrade", async () => {
    const { id, actor } = await tenant();
    await buy({ actor }, "standard");
    await grant(id, "bought", 100);
    const renewal = await buy({ actor }, "standard");
    const month = 31 * 24;
    await ran(id, month - 12, month + 1); // 204 on the first period, 17 on the renewal
    vi.setSystemTime(at((month + 1) * HOUR));
    await buy({ actor }, "pro");
    expect(await applyPrepaidOrderPeriod(prisma, { orderId: renewal.id })).toBe("skipped");
    expect(await balance(id, true)).toEqual({ plan: 500, gift: 0, bought: 96 });
  });

  it("gives an operator's extra in full after a computer stopped late", async () => {
    const { id } = await tenant("standard");
    await ran(id, 0, 13); // 21 beyond the plan, with no credits to pay for it
    vi.setSystemTime(at(13 * HOUR));
    expect(await refusal(id)).toBeTruthy();
    await prisma.computerAllowanceGrant.create({
      data: { organizationId: id, amountCents: 1, createdAt: new Date() },
    });
    expect(await refusal(id)).toBeNull();
    expect(await balance(id)).toMatchObject({ plan: 10 });
  });

  it("tells a yearly plan's months apart when it was bought before credits existed", async () => {
    const { id, actor } = await tenant();
    await configure(undefined, { creditCents: undefined, credits: undefined });
    const year = await service.createOrder(actor, { tier: "standard", interval: "year" });
    await pay(year.code, year.amount);
    await configure();
    const month = 31 * 24;
    vi.setSystemTime(at((month - 13) * HOUR));
    await ran(id, month - 12, month + 1);
    await grant(id, "bought", 100);
    vi.setSystemTime(at((month + 2) * HOUR));
    expect(await balance(id)).toEqual({ plan: 183, gift: 0, bought: 96 });
    vi.setSystemTime(new Date("2031-06-20T08:00:00Z"));
    expect(await balance(id)).toEqual({ plan: 200, gift: 0, bought: 96 });
  });

  const priced = (standard: number, pro = 50) => {
    const paid = { computerHours: 10, storageGB: 1 };
    return configure(undefined, {
      standard: { ...paid, monthlyVnd: 100_000, computerAllowanceCents: standard },
      pro: { ...paid, monthlyVnd: 200_000, computerAllowanceCents: pro },
    });
  };

  it.each([
    ["standard", "pro", 279, 100],
    ["pro", "standard", 0, 79],
  ] as const)(
    "uses the paid plan from its first moment when the switch from %s to %s is late",
    async (from, to, plan, bought) => {
      const { id, actor } = await tenant();
      const year = await service.createOrder(actor, { tier: from, interval: "year" });
      await pay(year.code, year.amount);
      await grant(id, "bought", 100);
      const next = await service.createOrder(actor, { tier: to, interval: "month" });
      await pay(next.code, next.amount);
      const begins = +new Date("2032-03-10T08:00:00Z") - +START;
      vi.setSystemTime(at(begins + 1_000));
      await balance(id, true);
      await applyPrepaidOrderPeriod(prisma, { orderId: next.id });
      await ran(id, begins / HOUR, begins / HOUR + 13);
      vi.setSystemTime(at(begins + 13 * HOUR));
      expect(await balance(id, true)).toEqual({ plan, gift: 0, bought });
    },
  );

  it("keeps a yearly plan's allowance in every month when the price list changes", async () => {
    const { id, actor } = await tenant();
    const year = await service.createOrder(actor, { tier: "standard", interval: "year" });
    await pay(year.code, year.amount);
    await grant(id, "bought", 100);
    const month = 31 * 24;
    await ran(id, month - 1, month + 10);
    vi.setSystemTime(at((month + 10) * HOUR));
    for (const cents of [15, 20, 40]) {
      await priced(cents);
      expect(await balance(id, true)).toEqual({ plan: 30, gift: 0, bought: 100 });
    }
  });

  it("keeps the allowance a plan was bought with, credits beyond it or not", async () => {
    const { id, actor } = await tenant();
    await buy({ actor }, "standard");
    await ran(id, 0, 10); // 170
    vi.setSystemTime(at(10 * HOUR));
    for (const cents of [15, 40]) {
      await priced(cents);
      expect(await balance(id, true)).toEqual({ plan: 30, gift: 0, bought: 0 });
      expect(await refusal(id)).toBeNull();
    }
    await grant(id, "bought", 100);
    expect(await balance(id, true)).toEqual({ plan: 30, gift: 0, bought: 100 });
  });

  it("keeps the allowance a renewal was paid with, however late it switches", async () => {
    const { id, actor } = await tenant();
    await buy({ actor }, "standard");
    await grant(id, "bought", 100);
    const renewal = await service.createOrder(actor, { tier: "standard", interval: "year" });
    await pay(renewal.code, renewal.amount);
    const month = 31 * 24;
    await priced(15);
    vi.setSystemTime(at(month * HOUR + 60_000));
    await applyPrepaidOrderPeriod(prisma, { orderId: renewal.id });
    await ran(id, month, month + 10);
    vi.setSystemTime(at((month + 10) * HOUR));
    expect(await balance(id, true)).toEqual({ plan: 30, gift: 0, bought: 100 });
  });

  it("opens a yearly plan's next month at the very moment it begins", async () => {
    const { id, actor } = await tenant();
    const year = await service.createOrder(actor, { tier: "standard", interval: "year" });
    await pay(year.code, year.amount);
    await ran(id, 0, 13);
    const month = 31 * DAY;
    vi.setSystemTime(at(month - 1));
    expect(await refusal(id)).toBeTruthy();
    vi.setSystemTime(at(month));
    expect(await refusal(id)).toBeNull();
    expect(await balance(id)).toMatchObject({ plan: 200 });
  });

  const members = async (organizationId: string, count: number) => {
    for (let i = 0; i < count; i++) {
      const { id } = await tenant();
      await prisma.member.create({
        data: {
          id: `${organizationId}-${i}`,
          organizationId,
          userId: id,
          role: "member",
          createdAt: START,
        },
      });
    }
  };

  const transfer = (code: string | null, amountMinor: number, occurredAt = new Date()) => ({
    providerEventId: randomUUID(),
    orderCode: code,
    content: code ?? "Transfer",
    amountMinor,
    currency: "vnd",
    direction: "in" as const,
    accountNumber: "0123456789",
    occurredAt,
  });

  it.each([
    ["pro", "month", 0, 1],
    ["standard", "year", 0, 1],
    ["pro", "month", 1, 2],
  ] as const)(
    "includes all replaced time when settling %s/%s after %i earlier months",
    async (tier, interval, before, after) => {
      const buyer = await tenant();
      if (before) await buy(buyer, "standard");
      const next = await service.createOrder(buyer.actor, { tier, interval });
      for (let i = 0; i < after; i++) await buy(buyer, "standard");
      expect(await pay(next.code, next.amount)).toMatchObject({ outcome: "applied" });
      const order = await prisma.billingOrder.findUniqueOrThrow({ where: { id: next.id } });
      const price = next.amount + (next.credit ?? 0);
      const period = (interval === "month" ? 31 : 366) * DAY;
      const value = next.amount + (before + after) * 108_000;
      expect(+order.periodEndsAt! - +START).toBe(
        period + Math.floor(((value - price) * (period / 60000)) / price) * 60000,
      );
      expect(order.amountMinor).toBeGreaterThanOrEqual(0);
      expect(order.receivedMinor).toBe(next.amount);
      expect(
        await prisma.billingAccountingRecord.findUniqueOrThrow({ where: { orderId: order.id } }),
      ).toMatchObject({ amountMinor: next.amount });
    },
  );

  const monthly = (actor: Actor) =>
    service.createOrder(actor, { tier: "standard", interval: "month" });

  it("keeps a second order with a reused bank reference available for review", async () => {
    const a = await monthly((await tenant()).actor);
    const b = await monthly((await tenant()).actor);
    const referenceCode = randomUUID();
    await service.settlePrepaidTransfer({ ...transfer(a.code, a.amount), referenceCode });
    const another = { ...transfer(b.code, b.amount), referenceCode: " " + referenceCode + " " };
    expect.soft((await service.settlePrepaidTransfer(another)).outcome).toBe("unmatched");
    const held = await prisma.billingPayment.findFirstOrThrow({
      where: { providerEventId: another.providerEventId },
    });
    expect(held).toMatchObject({ outcome: "unmatched", orderId: null, matchedCode: b.code });
    expect(
      (
        await recordPrepaidTransfer(prisma, {
          provider: held.provider,
          transfer: another,
          unmatchedPaymentId: held.id,
        })
      ).granted,
    ).toBe(true);
  });

  it("separates an unrelated feed entry with empty content from a coded payment", async () => {
    const order = await monthly((await tenant()).actor);
    await service.settlePrepaidTransfer({ ...transfer(null, order.amount), content: "" });
    expect(
      (await service.settlePrepaidTransfer({ ...transfer(order.code, order.amount), content: "" }))
        .outcome,
    ).toBe("applied");
  });

  it.each([true, false])(
    "counts a concurrent report with missing fields once, feed first %s",
    async (feedFirst) => {
      const { actor } = await tenant();
      const order = await monthly(actor);
      const feed = { ...transfer(order.code, order.amount / 2), referenceCode: randomUUID() };
      const webhook = {
        ...transfer(order.code, order.amount / 2),
        accountNumber: "0123 456789",
        occurredAt: undefined,
        referenceCode: "   ",
      };
      const results = await Promise.all(
        (feedFirst ? [feed, webhook] : [webhook, feed]).map((report) =>
          service.settlePrepaidTransfer(report),
        ),
      );
      expect(results.map((r) => r.outcome).sort()).toEqual(["underpaid", "unmatched"]);
      expect(await service.getOrder(actor, order.id)).toMatchObject({
        status: "underpaid",
        receivedAmount: order.amount / 2,
      });
    },
  );

  it("retains a trace of reports with the same reference and different event IDs", async () => {
    const { actor } = await tenant();
    const order = await monthly(actor);
    const report = { ...transfer(order.code, order.amount / 2), referenceCode: randomUUID() };
    await service.settlePrepaidTransfer(report);
    const other = { ...report, providerEventId: randomUUID() };
    await service.settlePrepaidTransfer(other);
    await service.settlePrepaidTransfer(other);
    expect(
      await prisma.billingPayment.count({ where: { providerEventId: other.providerEventId } }),
    ).toBe(1);
    expect((await service.getOrder(actor, order.id)).receivedAmount).toBe(report.amountMinor);
  });

  it("matches the buyer's invoice and pending VAT record to money kept across the base price", async () => {
    await migrateJobQueue(process.env.DATABASE_URL!);
    const { actor } = await tenant();
    const order = await monthly(actor);
    await pay(order.code, order.amount * 2);
    const check = async (amount: number) => {
      expect.soft((await service.listInvoices(actor))[0]?.amount).toBe(amount);
      expect
        .soft(
          await prisma.billingAccountingRecord.findUniqueOrThrow({ where: { orderId: order.id } }),
        )
        .toMatchObject({ amountMinor: amount, vatRatePercent: 8 });
    };
    await check(2 * order.amount);
    await refund(order.id, order.amount * 1.5);
    await check(order.amount / 2);
    await refund(order.id, 1000);
    await check(order.amount / 2 - 1000);
    expect((await service.status(actor)).currentPeriodEndsAt).toBe(at(31 * DAY).toISOString());
    await refund(order.id, order.amount / 2 - 1000);
    await check(0);
  });

  it("reports all the value carried into an upgrade that cost no extra money", async () => {
    const buyer = await tenant();
    const order = await service.createOrder(buyer.actor, { tier: "pro", interval: "month" });
    const first = await buy(buyer, "standard");
    await buy(buyer, "standard");
    await buy(buyer, "standard");
    await pay(order.code, order.amount);
    const total = first.amount * 3;
    const paid = await service.getOrder(buyer.actor, order.id);
    expect(paid.periodEndsAt).toBe(at(77.5 * DAY).toISOString());
    expect((await service.listInvoices(buyer.actor)).find((i) => i.id === order.id)?.amount).toBe(
      order.amount,
    );
    vi.setSystemTime(at(HOUR));
    const next = await service.createOrder(buyer.actor, { tier: "pro", interval: "year" });
    expect(next.credit).toBe(total + order.amount - 1000);
    const result = await refund(order.id, order.amount);
    expect(result.text).toContain(`${total} đ`);
  });

  it("preserves the length and price of a queued overpayment moved to a shorter month", async () => {
    await migrateJobQueue(process.env.DATABASE_URL!);
    const { actor } = await tenant();
    const overpay = async () => {
      const order = await monthly(actor);
      await pay(order.code, 2 * order.amount);
      return order;
    };
    const first = await overpay();
    const next = await overpay();
    await refund(first.id, first.amount);
    expect
      .soft((await service.createOrder(actor, { tier: "pro", interval: "year" })).credit)
      .toBe(first.amount * 3);
    await refund(next.id, next.amount);
    expect((await service.status(actor)).currentPeriodEndsAt).toBe(at(62 * DAY).toISOString());
  });

  it("does not let a partial return leave surplus time in a live upgrade", async () => {
    const buyer = await tenant();
    const order = await monthly(buyer.actor);
    await pay(order.code, order.amount * 1.5);
    const upgrade = await buy(buyer, "pro");
    await expect(refund(order.id, order.amount / 2)).rejects.toThrow(upgrade.code);
  });

  it("keeps identical legacy reports with blank memos assignable only once", async () => {
    const a = await monthly((await tenant()).actor);
    const b = await monthly((await tenant()).actor);
    const provider = sepay.describe().id;
    const referenceCode = randomUUID();
    const assign = async (code: string) => {
      const report = { ...transfer(null, a.amount), referenceCode, content: "" };
      const { orderCode, ...details } = report;
      const payment = await prisma.billingPayment.create({
        data: { ...details, matchedCode: orderCode, provider, outcome: "unmatched" },
      });
      return recordPrepaidTransfer(prisma, {
        provider,
        transfer: { ...report, orderCode: code },
        unmatchedPaymentId: payment.id,
      });
    };
    expect((await assign(a.code)).granted).toBe(true);
    expect((await assign(b.code)).granted).toBe(false);
  });

  it("holds an ambiguous second report for the operator until confirmed", async () => {
    const buyer = await tenant();
    const order = await service.createOrder(buyer.actor, { tier: "standard", interval: "month" });
    const first = transfer(order.code, order.amount / 2);
    const second = { ...first, providerEventId: randomUUID(), occurredAt: at(1000) };
    expect(await service.settlePrepaidTransfer({ ...first, providerEventId: "703" })).toMatchObject(
      { outcome: "underpaid" },
    );
    expect(await service.settlePrepaidTransfer(second)).toMatchObject({ outcome: "unmatched" });
    expect((await service.getOrder(buyer.actor, order.id)).receivedAmount).toBe(first.amountMinor);
    const held = await prisma.billingPayment.findFirstOrThrow({
      where: { providerEventId: second.providerEventId },
    });
    expect(
      await recordPrepaidTransfer(prisma, {
        provider: held.provider,
        transfer: second,
        unmatchedPaymentId: held.id,
      }),
    ).toMatchObject({ outcome: "applied" });
  });

  it("reviews an ambiguous second report without bank time when only one channel supplied a reference", async () => {
    const { actor } = await tenant();
    const order = await service.createOrder(actor, { tier: "standard", interval: "month" });
    const half = transfer(order.code, order.amount / 2);
    await service.settlePrepaidTransfer({ ...half, referenceCode: randomUUID() });
    expect(
      await service.settlePrepaidTransfer({
        ...half,
        providerEventId: randomUUID(),
        occurredAt: undefined,
      }),
    ).toMatchObject({ outcome: "unmatched" });
    expect((await service.getOrder(actor, order.id)).receivedAmount).toBe(half.amountMinor);
  });

  it("keeps only one assignable payment per identical bank report before an order is known", async () => {
    const report = { ...transfer(null, 12345), referenceCode: randomUUID() };
    const results = await Promise.all(
      [report, { ...report, providerEventId: randomUUID() }].map((t) =>
        service.settlePrepaidTransfer(t),
      ),
    );
    expect(results.map((r) => r.outcome).sort()).toEqual(["duplicate_event", "unmatched"]);
    expect(
      await prisma.billingPayment.count({
        where: { referenceCode: report.referenceCode, outcome: "unmatched" },
      }),
    ).toBe(1);
  });

  it("requires settling the upgrade before refunding the period it replaced", async () => {
    const buyer = await tenant();
    const first = await buy(buyer, "standard");
    const upgrade = await buy(buyer, "pro");
    await expect(refund(first.id, first.amount)).rejects.toThrow(upgrade.code);
    expect(
      await prisma.billingRefundRecord.count({ where: { payment: { orderId: first.id } } }),
    ).toBe(0);
    await refund(upgrade.id, upgrade.amount);
    expect((await refund(first.id, first.amount)).text).toContain("Đã ghi nhận");
  });

  it("returns surplus minutes once and keeps the original plan value", async () => {
    await migrateJobQueue(process.env.DATABASE_URL!);
    const buyer = await tenant();
    const order = await service.createOrder(buyer.actor, { tier: "standard", interval: "month" });
    await pay(order.code, 2 * order.amount);
    await refund(order.id, order.amount / 2);
    expect((await service.status(buyer.actor)).currentPeriodEndsAt).toBe(
      at(46.5 * DAY).toISOString(),
    );
    await refund(order.id, order.amount / 2);
    expect((await service.status(buyer.actor)).currentPeriodEndsAt).toBe(
      at(31 * DAY).toISOString(),
    );
    expect(
      (await service.createOrder(buyer.actor, { tier: "pro", interval: "month" })).credit,
    ).toBe(order.amount);
  });

  it("reports spent extra time and brings a queued renewal forward", async () => {
    await migrateJobQueue(process.env.DATABASE_URL!);
    const buyer = await tenant();
    const first = await service.createOrder(buyer.actor, { tier: "standard", interval: "month" });
    await pay(first.code, first.amount * 2);
    const renewal = await buy(buyer, "standard");
    vi.setSystemTime(at(41 * DAY));
    const result = await refund(first.id, first.amount);
    expect(result.json).toMatchObject({ usedMinutes: 10 * 1440, removedMinutes: 21 * 1440 });
    expect(await service.getOrder(buyer.actor, renewal.id)).toMatchObject({
      periodStartsAt: at(41 * DAY).toISOString(),
      periodEndsAt: at(72 * DAY).toISOString(),
    });
    expect((await service.status(buyer.actor)).currentPeriodEndsAt).toBe(
      at(72 * DAY).toISOString(),
    );
  });

  it("returns only the unused surplus credits and reports the spent share", async () => {
    const { actor, id } = await tenant("standard");
    const order = await service.createTopUpOrder(actor, 100);
    await pay(order.code, 2 * order.amount);
    await ran(id, 0, 20);
    vi.setSystemTime(at(20 * HOUR));
    expect(await balance(id, true)).toMatchObject({ bought: 60 });
    const result = await refund(order.id, order.amount);
    expect(await balance(id, true)).toMatchObject({ bought: 0 });
    expect(result.text).toContain("40 credits");
    expect(result.json).toMatchObject({ usedCredits: 40, removedCredits: 60 });
  });

  it("keeps a late top-up beside the balance at plan expiry", async () => {
    const { actor, id } = await tenant("standard");
    const order = await service.createTopUpOrder(actor, 100);
    await grant(id, "bought", 50);
    vi.setSystemTime(at(32 * DAY));
    await pay(order.code, order.amount);
    expect((await service.status(actor)).keptCredits).toBe(150);
    await refund(order.id, order.amount);
    expect((await service.status(actor)).keptCredits).toBe(50);
  });

  it("uses the latest bank time for instalments reported in reverse", async () => {
    await configure(undefined, {
      vatRates: [
        { ratePercent: 8, effectiveAt: "2030-01-01T00:00:00Z" },
        { ratePercent: 10, effectiveAt: at(DAY + HOUR).toISOString() },
      ],
    });
    const { actor } = await tenant();
    const order = await service.createOrder(actor, { tier: "standard", interval: "month" });
    vi.setSystemTime(at(2 * DAY));
    await service.settlePrepaidTransfer(transfer(order.code, 60_000, at(DAY + HOUR + 1)));
    await service.settlePrepaidTransfer(transfer(order.code, 50_000, at(DAY + HOUR - 1)));
    expect(
      await prisma.billingAccountingRecord.findUniqueOrThrow({ where: { orderId: order.id } }),
    ).toMatchObject({ amountMinor: 110_000, vatRatePercent: 10 });
  });

  it("honors a timely extra quote without redeeming another campaign month", async () => {
    const founding = {
      id: randomUUID(),
      months: 3,
      endsAt: at(20 * DAY).toISOString(),
      redemptionLimit: 5,
      monthlyVnd: { standard: 80_000, pro: 160_000 },
    };
    await configure(undefined, { founding });
    const buyer = await tenant();
    await buy(buyer, "standard");
    await buy(buyer, "standard");
    const make = () => service.createOrder(buyer.actor, { tier: "standard", interval: "month" });
    const third = await make();
    vi.setSystemTime(at(DAY + 1));
    const next = await make();
    expect(next.id).not.toBe(third.id);
    await service.settlePrepaidTransfer(transfer(third.code, third.amount, at(DAY - 1)));
    expect(await pay(next.code, next.amount)).toMatchObject({
      outcome: "applied",
      amountMinor: next.amount,
    });
    expect(
      await prisma.billingOrder.count({
        where: { organizationId: buyer.id, campaign: founding.id, status: "paid" },
      }),
    ).toBe(3);
    expect((await make()).amount).toBe(108_000);
  });

  it("a refunded period kept by a later one is not deducted from an upgrade", async () => {
    const buyer = await tenant();
    const first = await buy(buyer, "standard");
    await buy(buyer, "standard");
    await refund(first.id, first.amount);
    const after = await service.createOrder(buyer.actor, { tier: "pro", interval: "year" });
    expect(after.credit).toBeLessThanOrEqual(first.amount);
  });

  it("a partly refunded plan is deducted only for the money kept", async () => {
    const buyer = await tenant();
    const first = await buy(buyer, "standard");
    await refund(first.id, first.amount - 1000);
    const up = await service.createOrder(buyer.actor, { tier: "pro", interval: "month" });
    expect(up.credit ?? 0).toBeLessThanOrEqual(1000);
  });

  it("an extra transfer already sent back is no longer shown as overpaid", async () => {
    const buyer = await tenant();
    const first = await buy(buyer, "standard");
    await pay(first.code, 50_000, process.pid * 1000 + 1);
    expect((await service.getOrder(buyer.actor, first.id)).overpaidAmount).toBe(50_000);
    await refund(first.id, 50_000);
    const read = await service.getOrder(buyer.actor, first.id);
    expect(read.overpaidAmount).toBeUndefined();
  });

  it("money sent before the deadline keeps the price when the bank report is late", async () => {
    await configure(undefined, {
      founding: {
        id: `late-${stamp}`,
        months: 3,
        endsAt: at(DAY).toISOString(),
        redemptionLimit: 5,
        monthlyVnd: { standard: 80_000, pro: 160_000 },
      },
    });
    const buyer = await tenant();
    const order = await service.createOrder(buyer.actor, { tier: "standard", interval: "month" });
    const occurredAt = new Date(Date.parse(order.expiresAt) - 10 * 60_000);
    vi.setSystemTime(new Date(Date.parse(order.expiresAt) + 60_000));
    const result = await service.settlePrepaidTransfer({
      providerEventId: `late-${stamp}`,
      orderCode: order.code,
      amountMinor: order.amount,
      currency: "vnd",
      direction: "in",
      content: order.code,
      accountNumber: "0123456789",
      occurredAt,
    });
    expect(result.outcome).toBe("applied");
  });

  it("six people on Standard may renew, and may pay the same plan yearly", async () => {
    const buyer = await tenant();
    await buy(buyer, "standard");
    await members(buyer.id, 5);
    await service.createOrder(buyer.actor, { tier: "standard", interval: "month" });
    await service.createOrder(buyer.actor, { tier: "standard", interval: "year" });
  });

  it("six people on Standard may renew the same plan a day late", async () => {
    const buyer = await tenant();
    const order = await buy(buyer, "standard");
    await members(buyer.id, 5);
    const paid = await service.getOrder(buyer.actor, order.id);
    vi.setSystemTime(new Date(Date.parse(paid.periodEndsAt!) + DAY));
    await service.createOrder(buyer.actor, { tier: "standard", interval: "month" });
  });

  it("an operator cannot assign a transfer another one is refunding", async () => {
    const eventId = process.pid * 1000 + 2;
    const buyer = await tenant();
    const order = await service.createOrder(buyer.actor, { tier: "standard", interval: "month" });
    await pay("VNBTAAAAAAAA", order.amount, eventId);
    const payment = await prisma.billingPayment.findFirstOrThrow({
      where: { providerEventId: String(eventId) },
    });
    const hold = deferred<void>();
    const ready = deferred<void>();
    const refunding = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM billing_payments WHERE id=${payment.id} FOR UPDATE`;
      await tx.billingRefundRecord.create({
        data: {
          paymentId: payment.id,
          amountVnd: order.amount,
          reason: "Synthetic",
          operator: "test",
        },
      });
      ready.resolve();
      await hold.promise;
    });
    await ready.promise;
    const assigning = recordPrepaidTransfer(prisma, {
      provider: "sepay",
      unmatchedPaymentId: payment.id,
      transfer: {
        providerEventId: String(eventId),
        orderCode: order.code,
        amountMinor: order.amount,
        currency: "vnd",
        direction: "in",
        content: "x",
        accountNumber: payment.accountNumber ?? undefined,
      },
    }).then(
      (r) => r.outcome,
      (e) => String(e.message),
    );
    // Until it waits for the payment the refund holds.
    await vi.waitFor(async () => {
      const [{ waiting }] = await prisma.$queryRaw<[{ waiting: number }]>`
        SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND query LIKE '%billing_payments%'`;
      expect(waiting).toBeGreaterThan(0);
    });
    hold.resolve();
    await refunding;
    const outcome = await assigning;
    expect(outcome).toContain("đã hoàn lại");
    await prisma.billingRefundRecord.deleteMany({ where: { paymentId: payment.id } });
    await prisma.billingPayment.delete({ where: { id: payment.id } });
  });

  it("a part payment sent back before the order was paid does not lower a fully paid plan", async () => {
    const buyer = await tenant();
    const order = await service.createOrder(buyer.actor, { tier: "standard", interval: "month" });
    await pay(order.code, 50_000, process.pid * 1000 + 11);
    await refund(order.id, 50_000);
    await pay(order.code, 108_000, process.pid * 1000 + 12);
    const up = await service.createOrder(buyer.actor, { tier: "pro", interval: "month" });
    expect(up.credit).toBe(108_000);
  });

  it("returning a surplus transfer leaves an open upgrade quote alone", async () => {
    const buyer = await tenant();
    const order = await buy(buyer, "standard");
    await pay(order.code, 50_000, process.pid * 1000 + 13);
    const quote = await service.createOrder(buyer.actor, { tier: "pro", interval: "month" });
    vi.setSystemTime(at(HOUR));
    const extra = await prisma.billingPayment.findFirstOrThrow({
      where: { orderId: order.id, outcome: "duplicate_order" },
    });
    await refund(extra.id, 50_000);
    vi.setSystemTime(at(20 * HOUR));
    const settled = await pay(quote.code, quote.amount, process.pid * 1000 + 14);
    expect(settled.outcome).toBe("applied");
  });
});
