// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BackgroundJob, JobPublisher } from "@rakazo/adapter-kit";
import { createAdapterContext } from "@rakazo/adapter-kit";
import {
  createAccountingNotices,
  createLifecycleEmailSender,
  createTransferReconciliationJob,
  EmailEmulator,
  emulatedZbsSender,
  FakeSandboxProvider,
  GraphileJobPublisher,
  LocalAgentHomeStore,
  migrateJobQueue,
  provisionComputer,
  SepayBillingProvider,
} from "@rakazo/adapters";
import { emailEdition, planExpiryEmail } from "@rakazo/auth";
import type { Actor } from "@rakazo/contracts";
import {
  BillingStatusSchema,
  PREPAID_COMPUTER_EXPIRED,
  SANDBOX_HOURLY_COST_MICROS,
} from "@rakazo/contracts";
import type { TrialStartLimits } from "@rakazo/contracts/commerce";
import { readCommerceConfig } from "@rakazo/contracts/commerce-config.server";
import { ClientError } from "@rakazo/core";
import { deferred } from "@rakazo/core/test-async";
import type { PrismaClient } from "@rakazo/db";
import {
  accountingInvoiceRetentionDays,
  applyPrepaidOrderPeriod,
  asSystem,
  clearTrialLimitCase,
  createDb,
  createThreadEvents,
  exemptTrialStarts,
  expireTrialLimitData,
  mediaAllowancePlan,
  planComputerSize,
  pruneAccountingInvoiceDetails,
  sandboxAllowancePlan,
  scrubLegacyTrialGrants,
  spaceHasModelAccess,
  speechAllowancePlan,
  verifyPhoneAndGrantTrial,
  withSecurityRequest,
} from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AdminContext } from "../../cli/admin/admin-command.js";
import { parseAdminArgs } from "../../cli/admin/commands.js";
import {
  billingPrepaidPaymentsCommand,
  billingSimulatePrepaidCommand,
} from "../../cli/admin/enterprise/billing-prepaid-command.js";
import {
  companyInvoiceIssued,
  companyInvoiceList,
} from "../../cli/admin/enterprise/company-invoice.js";
import { actSignedRemoteHost } from "../../enterprise/remote-registry-server.js";
import { createBillingService } from "../billing.js";
import { demoPioneer, simulateDemoOrder } from "./demo-launch.js";
import { markInvoiceIssued, saveInvoiceDetails } from "./invoice-details.js";
import { hasFoundingPlace, prepaidStorageLimits } from "./prepaid-pricing.js";
import type { TrialBrowser } from "./trial-start.js";
import { trialNetwork } from "./trial-start.js";

const dbTests = process.env.VERIFY_DATABASE && process.env.DATABASE_URL ? describe : describe.skip;

dbTests("prepaid billing and cardless phone-verified trial", () => {
  const stamp = `${process.pid}-${Date.now()}`;
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];
  const limitTestPhones: string[] = [];
  const exemptedNetworkKeys: string[] = [];
  const sentCodes: { phoneNumber: string; code: string }[] = [];
  const scheduledEmails: Array<{ kind: string; userId: string; claimKey?: string }> = [];
  const realtimePublished: Array<{ channel: string; event: unknown }> = [];
  const queuedJobs: BackgroundJob[] = [];

  const phoneSender = emulatedZbsSender(
    { missing: "+84955555550", invalid: "+84955555551" },
    (phoneNumber, code) => sentCodes.push({ phoneNumber, code }),
  );

  const sepayConfig = {
    apiKey: `sepay-test-key-${stamp}`,
    bankCode: "MB",
    bankName: "MB Bank",
    accountNumber: "0123456789",
    accountHolder: "VNBOT TEST",
    // Not the default, so an order made without the configured prefix would never match a transfer.
    orderCodePrefix: "VNBT",
    catalog: {
      currency: "vnd",
      tiers: {
        standard: { monthlyAmount: 299_000, annualAmount: 2_990_000 },
        pro: { monthlyAmount: 799_000, annualAmount: 7_990_000 },
      },
    },
  };
  const sepay = new SepayBillingProvider(sepayConfig);

  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  let service: ReturnType<typeof createBillingService>;
  const onCreditsAdded = vi.fn<(organizationId: string) => void>();

  async function createTenant(suffix: string): Promise<{
    actor: Actor;
    userId: string;
    organizationId: string;
    spaceId: string;
  }> {
    const userId = `prepaid-u-${suffix}-${stamp}`;
    const organizationId = `prepaid-org-${suffix}-${stamp}`;
    const spaceId = `prepaid-sp-${suffix}-${stamp}`;
    const email = `prepaid-${suffix}-${stamp}@vnbot.test`;
    const createdAt = new Date();
    await prisma.user.create({
      data: { id: userId, name: `User ${suffix}`, email, emailVerified: true, createdAt },
    });
    await prisma.organization.create({
      data: { id: organizationId, name: `Org ${suffix}`, slug: organizationId, createdAt },
    });
    await prisma.space.create({
      data: { id: spaceId, organizationId, name: "Personal", isDefault: true },
    });
    await prisma.member.create({
      data: {
        id: `prepaid-m-${suffix}-${stamp}`,
        organizationId,
        userId,
        role: "owner",
        createdAt,
      },
    });
    createdUserIds.push(userId);
    createdOrgIds.push(organizationId);
    return {
      userId,
      organizationId,
      spaceId,
      actor: { userId, spaceId, email, isDeploymentOwner: false },
    };
  }

  const verifyPhone = (userId: string) =>
    prisma.user.update({ where: { id: userId }, data: { phoneVerifiedAt: new Date() } });

  async function sendWebhook(
    orderCode: string,
    amountMinor: number,
    eventId?: number,
    billing = service,
  ) {
    const synthetic = sepay.buildSyntheticPrepaidWebhook({
      orderCode,
      amountMinor,
      eventId,
    });
    const parsed = await sepay.parseWebhook(synthetic.rawBody, synthetic.headers);
    if (typeof parsed !== "object" || parsed === null || !("prepaidTransfer" in parsed)) {
      throw new Error("Expected prepaidTransfer from SePay webhook parser");
    }
    return billing.settlePrepaidTransfer(parsed.prepaidTransfer);
  }

  beforeAll(() => {
    db = createDb(process.env.DATABASE_URL!);
    prisma = asSystem(db.prisma);
    service = createBillingService({
      prisma,
      onCreditsAdded,
      provider: sepay,
      phoneVerification: phoneSender,
      webOrigin: "https://app.vnbot.test",
      realtime: {
        describe: () => ({
          id: "test-realtime",
          contractVersion: "1",
          adapterVersion: "0",
          capabilities: { distributed: false, push: false },
        }),
        async publish(channel, event) {
          realtimePublished.push({ channel, event });
        },
        subscribe: async () => async () => undefined,
        close: async () => undefined,
      },
      jobs: {
        enqueueIn: async (_tx, job) => {
          queuedJobs.push(job);
        },
      },
      scheduleLifecycleEmail: async (kind, target, _dueAt, options) => {
        scheduledEmails.push({
          kind,
          userId: target.userId,
          claimKey: options && "claimKey" in options ? options.claimKey : undefined,
        });
      },
    });
  });

  it("shares a send budget across tenants and API instances until midnight in Vietnam", async () => {
    const owners = await Promise.all(["a", "b", "c"].map((id) => createTenant(`budget-${id}`)));
    const send = vi.fn(async () => {});
    const issue = (i: number) =>
      withSecurityRequest({ ip: `192.0.2.${i + 10}` }, () =>
        createBillingService({
          prisma,
          provider: sepay,
          webOrigin: "https://example.test",
          phoneVerification: { describe: phoneSender.describe, send },
          phoneVerificationDailyLimit: 1,
        }).requestTrialCode(owners[i]!.actor, `095000002${i}`),
      );
    const warn = vi.spyOn(getLogger(), "warn");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2099-03-02T16:59:59Z"));
      const attempts = await Promise.allSettled([issue(0), issue(1)]);
      expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
      await expect(issue(2)).rejects.toMatchObject({
        kind: "TOO_MANY_REQUESTS",
        message: "Hệ thống tạm hết lượt gửi mã hôm nay, thử lại sau",
      });
      expect(send).toHaveBeenCalledTimes(1);
      expect(
        warn.mock.calls.filter(([message]) => message === "Daily phone verification limit reached"),
      ).toEqual([["Daily phone verification limit reached"]]);
      vi.setSystemTime(new Date("2099-03-02T17:00:00Z"));
      await issue(2);
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      warn.mockRestore();
      await prisma.rateLimit.deleteMany({
        where: {
          key: { startsWith: "phone-trial:" },
          lastRequest: {
            in: [
              BigInt(Date.parse("2099-03-01T17:00:00Z")),
              BigInt(Date.parse("2099-03-02T17:00:00Z")),
            ],
          },
        },
      });
    }
  });

  it("limits trial requests by IP across accounts for an hour", async () => {
    const a = await createTenant("ip-a"),
      b = await createTenant("ip-b");
    const limited = createBillingService({
      prisma,
      provider: sepay,
      webOrigin: "https://example.test",
      phoneVerification: phoneSender,
      phoneVerificationIpHourlyLimit: 1,
    });
    const issue = (actor: Actor, ip: string) =>
      withSecurityRequest({ ip }, () => limited.requestTrialCode(actor, "invalid"));
    const ip = `2001:db8:${process.pid.toString(16).slice(-4)}::5`;
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const start = Date.parse("2035-01-01T00:00:00Z");
      vi.setSystemTime(start);
      await expect(issue(a.actor, ip)).rejects.toMatchObject({ code: "PHONE_NUMBER_INVALID" });
      await expect(issue(b.actor, ip)).rejects.toMatchObject({ kind: "TOO_MANY_REQUESTS" });
      await expect(issue(b.actor, "192.0.2.55")).rejects.toMatchObject({
        code: "PHONE_NUMBER_INVALID",
      });
      vi.setSystemTime(start + 60 * 60_000);
      await expect(issue(b.actor, ip)).rejects.toMatchObject({ code: "PHONE_NUMBER_INVALID" });
    } finally {
      vi.useRealTimers();
    }
  });

  afterAll(async () => {
    for (const orgId of createdOrgIds) {
      await prisma.organization.deleteMany({ where: { id: orgId } });
    }
    for (const userId of createdUserIds) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.phoneCodeLimit.deleteMany({
      where: {
        phoneNumber: {
          in: [
            ...referralPhones,
            ...limitTestPhones,
            "+84911122233",
            "+84950000020",
            "+84950000021",
            "+84950000022",
            "+84912345678",
            "+84987654321",
            "+84987654320",
            "+84955555550",
            "+84955555551",
          ],
        },
      },
    });
    await prisma.phoneTrialGrant.deleteMany({ where: { userId: { in: createdUserIds } } });
    await prisma.trialLimitCase.deleteMany({ where: { userId: { in: createdUserIds } } });
    await prisma.trialLimitExemption.deleteMany({
      where: { subjectKey: { in: exemptedNetworkKeys } },
    });
    await db.prisma.$disconnect();
    await db.pool.end();
  });

  it("E02/B23 reopens the same payment after competing checkouts", async () => {
    const { actor } = await createTenant("two-tabs");
    const pay = () => service.createOrder(actor, { tier: "standard", interval: "month" });
    const [first, second] = await Promise.all([pay(), pay()]);
    expect(second.id).toBe(first.id);
    expect(second.payment.qrUrl).toBe(first.payment.qrUrl);
    // Only the time left on the original quote can change between reads.
    const beforeRead = Date.now();
    const reopened = await service.getOrder(actor, first.id);
    const expiry = Date.parse(first.expiresAt);
    expect(reopened.refreshAfterMs).toBeGreaterThanOrEqual(expiry - Date.now());
    expect(reopened.refreshAfterMs).toBeLessThanOrEqual(expiry - beforeRead);
    expect(reopened).toEqual({ ...first, refreshAfterMs: reopened.refreshAfterMs });
  });

  async function withPricing(
    run: () => Promise<void>,
    referralComputer: {
      referralComputerAllowanceCents?: number;
      creditCents?: number;
      supportUrl?: string;
      referralLimit?: number;
      startLimits?: Omit<TrialStartLimits, "device"> & {
        device?: { mode: "off" | "observe" | "enforce"; limit?: number };
      };
    } = {},
    pricingYear = 2027,
  ) {
    const dir = await mkdtemp(join(tmpdir(), "pricing-"));
    const path = join(dir, "config.json");
    await writeFile(
      path,
      JSON.stringify({
        benefits: [],
        prepaid: {
          creditCents: referralComputer.creditCents,
          supportUrl: referralComputer.supportUrl,
          trial: {
            days: 30,
            referralDays: 15,
            ...referralComputer,
            computerAllowanceCents: 34,
            computerHours: 20,
            storageGB: 10,
          },
          standard: {
            monthlyVnd: 590000,
            computerAllowanceCents: 511,
            computerHours: 150,
            storageGB: 50,
          },
          pro: {
            monthlyVnd: 1290000,
            computerAllowanceCents: 1021,
            computerHours: 300,
            storageGB: 100,
          },
          vatRates: [
            { effectiveAt: "1970-01-01T00:00:00Z", ratePercent: 8 },
            { effectiveAt: `${pricingYear}-01-01T00:00:00+07:00`, ratePercent: 10 },
          ],
          founding: {
            months: 3,
            id: dir,
            endsAt: `${pricingYear}-01-16T17:00:00Z`,
            redemptionLimit: 50,
            monthlyVnd: { standard: 390000, pro: 890000 },
          },
        },
      }),
    );
    vi.stubEnv("COMMERCE_CONFIG_PATH", path);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${pricingYear}-01-16T16:59:59Z`));
    try {
      await run();
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    }
  }

  it("leaves self-host provider quotes untaxed without commerce config", async () => {
    const { actor } = await createTenant("self-host-vat");
    const order = await service.createOrder(actor, { tier: "standard", interval: "month" });
    expect(order.amount).toBe(299000);
    expect(order.vatRatePercent).toBeUndefined();
    expect(order.foundingMonths).toBeUndefined();
  });

  it("publishes showcase copy and counts a pending reservation once", async () => {
    const dir = await mkdtemp(join(tmpdir(), "showcase-"));
    const path = join(dir, "config.json");
    const resources = { computerAllowanceCents: 29, computerHours: 47, storageGB: 11 };
    const showcase = {
      banner: { title: "Example campaign", cta: "Compare" },
      tiers: { trial: { tagline: "Example trial" } },
      rows: [{ label: "Example option", values: { trial: true } }],
    };
    const endsAt = new Date(Date.now() + 86_400_000).toISOString();
    await writeFile(
      path,
      JSON.stringify({
        benefits: [],
        showcase,
        prepaid: {
          trial: { ...resources, days: 12, referralDays: 4 },
          standard: { ...resources, monthlyVnd: 318_000 },
          pro: { ...resources, monthlyVnd: 636_000, annualExtraDiscountPercent: 7 },
          vatRates: [{ effectiveAt: "2000-01-01T00:00:00Z", ratePercent: 5 }],
          founding: {
            id: dir,
            endsAt,
            redemptionLimit: 2,
            months: 3,
            monthlyVnd: { standard: 212_000, pro: 424_000 },
          },
        },
      }),
    );
    vi.stubEnv("COMMERCE_CONFIG_PATH", path);
    try {
      const buyer = await createTenant("showcase-buyer");
      const visitor = await createTenant("showcase-visitor");
      await verifyPhone(buyer.userId);
      for (const [tier, expected] of [
        ["standard", 3_339_000],
        ["pro", 6_210_540],
      ] as const) {
        const { actor } = await createTenant(`annual-${tier}`);
        const quote = (await service.status(actor)).byokTiers?.find((t) => t.tier === tier);
        expect(quote?.annualPriceCents).toBe(expected);
        const order = await service.createOrder(actor, { tier, interval: "year" });
        expect(order.amount).toBe(expected);
        expect(order.foundingMonths).toBeUndefined();
      }
      const status = async () => BillingStatusSchema.parse(await service.status(visitor.actor));
      expect((await status()).cloudPricing).toMatchObject({
        showcase,
        foundingEndsAt: endsAt,
        foundingRemainingSlots: 2,
        foundingTotalSlots: 2,
      });
      const order = await service.createOrder(buyer.actor, { tier: "standard", interval: "month" });
      expect((await status()).cloudPricing?.foundingRemainingSlots).toBe(1);
      expect(await sendWebhook(order.code, order.amount)).toMatchObject({ outcome: "applied" });
      expect((await status()).cloudPricing?.foundingRemainingSlots).toBe(1);
    } finally {
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("adds VAT at Vietnam midnight and never discounts yearly orders", () =>
    withPricing(async () => {
      for (const [tier, interval, before, after, closed] of [
        ["standard", "month", 421200, 429000, 649000],
        ["standard", "year", 6372000, 6490000, 6490000],
        ["pro", "month", 961200, 979000, 1419000],
        ["pro", "year", 13932000, 14190000, 14190000],
      ] as const) {
        for (const [when, expected] of [
          ["2026-12-31T16:59:59Z", before],
          ["2026-12-31T17:00:00Z", after],
          ["2027-01-16T16:59:59Z", after],
          ["2027-01-16T17:00:00Z", closed],
        ] as const) {
          vi.setSystemTime(new Date(when));
          const { actor } = await createTenant(tier + interval + Date.now());
          const status = await service.status(actor);
          expect(status.cloudPricing?.nextVatAt).toBe(
            expected === before ? "2027-01-01T00:00:00+07:00" : undefined,
          );
          const quote = status.byokTiers?.find((t) => t.tier === tier);
          expect(interval === "month" ? quote?.monthlyPriceCents : quote?.annualPriceCents).toBe(
            expected,
          );
          const order = await service.createOrder(actor, { tier, interval });
          expect(order.amount).toBe(expected);
          expect(order.vatRatePercent).toBe(expected === before ? 8 : 10);
          expect(order.foundingMonths).toBe(
            interval === "month" && expected !== closed ? 3 : undefined,
          );
        }
      }
    }));

  it("adds 8% to monthly list prices after all Founding payments are used", () =>
    withPricing(async () => {
      const { actor } = await createTenant("list-before-switch");
      for (const date of ["2026-10-10", "2026-11-09", "2026-12-09"]) {
        vi.setSystemTime(new Date(`${date}T00:00:00Z`));
        await payInFull(actor, "standard", "month");
      }
      expect((await service.status(actor)).byokTiers?.map((t) => t.monthlyPriceCents)).toEqual([
        637200, 1393200,
      ]);
      expect(
        (await service.createOrder(actor, { tier: "standard", interval: "month" })).amount,
      ).toBe(637200);
    }));

  it("honors the 8% pre-midnight QR and invoice through its TTL before quoting 10%", async () => {
    // PostgreSQL checks the pending invoice against its real clock, outside the fake timers.
    const year = new Date().getUTCFullYear() + 1;
    const midnight = Date.parse(`${year}-01-01T00:00:00+07:00`);
    await withPricing(
      async () => {
        vi.setSystemTime(new Date(midnight - 1_000));
        const { actor } = await createTenant("midnight");
        const order = await service.createOrder(actor, { tier: "standard", interval: "month" });
        expect(order.amount).toBe(421200);
        expect(Date.parse(order.expiresAt)).toBe(Date.now() + 86400000);
        vi.setSystemTime(new Date(midnight + 1_000));
        expect(await service.getOrder(actor, order.id)).toMatchObject({
          amount: 421200,
          vatRatePercent: 8,
        });
        await service.requestCompanyInvoice(actor, {
          orderId: order.id,
          details: {
            companyName: "Example",
            taxId: "0000000000",
            address: "Test address",
            email: "vat@example.test",
          },
        });
        expect(await sendWebhook(order.code, 421200)).toMatchObject({ outcome: "applied" });
        const invoice = await companyInvoiceList.parse([order.code], {})!({
          prisma,
        } as AdminContext);
        expect(invoice.json).toMatchObject({
          invoice: { amountMinor: 421200, vatRatePercent: 8, vatMinor: 31200 },
        });
        expect((await payInFull(actor, "standard", "month")).amount).toBe(429000);
      },
      {},
      year,
    );
  });

  it("reprices expired partial payments at the current VAT rate before granting access", () =>
    withPricing(async () => {
      for (const [interval, oldTotal, total] of [
        ["month", 637200, 649000],
        ["year", 6372000, 6490000],
      ] as const) {
        vi.setSystemTime(new Date("2026-12-31T16:59:59Z"));
        const { actor } = await createTenant(`expired-vat-${interval}`);
        const order = await service.createOrder(actor, { tier: "standard", interval });
        expect(await sendWebhook(order.code, 100000)).toMatchObject({ outcome: "underpaid" });
        vi.setSystemTime(new Date(order.expiresAt));
        const reopened = await service.getOrder(actor, order.id);
        expect(reopened).toMatchObject({
          amount: total,
          vatRatePercent: 10,
          receivedAmount: 100000,
        });
        expect(reopened.foundingMonths).toBeUndefined();
        expect(reopened.payment.qrUrl).toContain(`amount=${total - 100000}`);
        expect((await service.listInvoices(actor))[0]?.amount).toBe(total);
        expect(await sendWebhook(order.code, oldTotal - 100000)).toMatchObject({
          outcome: "underpaid",
          remainingMinor: total - oldTotal,
        });
        expect(await sendWebhook(order.code, total - oldTotal)).toMatchObject({
          outcome: "applied",
        });
        expect(await service.getOrder(actor, order.id)).toMatchObject({
          status: "paid",
          amount: total,
          vatRatePercent: 10,
        });
      }
    }));

  it("stores the new rate when the first late transfer pays the entire invoice", () =>
    withPricing(async () => {
      vi.setSystemTime(new Date("2026-12-31T16:59:59Z"));
      const { actor } = await createTenant("late-vat");
      const order = await service.createOrder(actor, { tier: "standard", interval: "month" });
      vi.setSystemTime(new Date(order.expiresAt));
      expect(await sendWebhook(order.code, 649000)).toMatchObject({ outcome: "applied" });
      expect(await service.getOrder(actor, order.id)).toMatchObject({
        status: "paid",
        amount: 649000,
        vatRatePercent: 10,
      });
    }));

  it("charges Founding for three consecutive monthly payments and list for the fourth", () =>
    withPricing(async () => {
      const { actor } = await createTenant("continuous");
      for (const [month, amount] of [
        ["01-10", 429000],
        ["02-09", 429000],
        ["03-09", 429000],
        ["04-09", 649000],
      ] as const) {
        vi.setSystemTime(new Date(`2027-${month}T00:00:00Z`));
        expect((await payInFull(actor, "standard", "month")).amount).toBe(amount);
      }
    }));

  it("does not let overlapping quotes grant a fourth Founding month", () =>
    withPricing(async () => {
      vi.setSystemTime(new Date("2026-12-30T16:59:59Z"));
      const { actor } = await createTenant("overlap");
      await payInFull(actor, "standard", "month");
      vi.setSystemTime(new Date("2026-12-31T16:59:55Z"));
      await payInFull(actor, "standard", "month");
      const third = await service.createOrder(actor, { tier: "standard", interval: "month" });
      vi.setSystemTime(new Date("2026-12-31T17:00:01Z"));
      const reopened = await service.createOrder(actor, { tier: "standard", interval: "month" });
      expect(reopened.id).toBe(third.id);
      expect(reopened.amount).toBe(421200);
      expect(await sendWebhook(third.code, third.amount)).toMatchObject({ outcome: "applied" });
      expect(
        (await service.createOrder(actor, { tier: "standard", interval: "month" })).amount,
      ).toBe(649000);
    }));

  it("loses Founding after a lapse before payment three", () =>
    withPricing(async () => {
      const { actor } = await createTenant("lapsed");
      await payInFull(actor, "pro", "month");
      vi.setSystemTime(new Date("2027-02-10T00:00:00Z"));
      await payInFull(actor, "pro", "month");
      vi.setSystemTime(new Date("2027-03-17T00:00:00Z"));
      expect((await service.createOrder(actor, { tier: "pro", interval: "month" })).amount).toBe(
        1419000,
      );
    }));

  it("credits partial Founding transfers against list price after expiry", () =>
    withPricing(async () => {
      const { actor } = await createTenant("partial-founding");
      const order = await service.createOrder(actor, { tier: "standard", interval: "month" });
      expect(await sendWebhook(order.code, 100000)).toMatchObject({ outcome: "underpaid" });
      vi.setSystemTime(new Date("2027-02-01T00:00:00Z"));
      const reopened = await service.getOrder(actor, order.id);
      expect(reopened).toMatchObject({ amount: 649000, receivedAmount: 100000 });
      expect(reopened.payment.qrUrl).toContain("amount=549000");
      expect((await service.listInvoices(actor))[0]?.amount).toBe(649000);
      expect(await sendWebhook(order.code, 329000)).toMatchObject({
        outcome: "underpaid",
        remainingMinor: 220000,
      });
      expect(await sendWebhook(order.code, 220000)).toMatchObject({ outcome: "applied" });
    }));

  it("keeps a redeemed Founding place after organization deletion", () =>
    withPricing(async () => {
      const buyer = await createTenant("deleted-founding");
      const campaign = { ...(await readCommerceConfig()).prepaid!.founding!, redemptionLimit: 1 };
      const available = () => hasFoundingPlace(prisma, "another-buyer", campaign, new Date());
      const order = await service.createOrder(buyer.actor, { tier: "standard", interval: "month" });
      expect(await sendWebhook(order.code, order.amount)).toMatchObject({ outcome: "applied" });
      expect(await available()).toBe(false);
      await prisma.organization.delete({ where: { id: buyer.organizationId } });
      expect(await available()).toBe(false);
    }));

  it("keeps late transfer credit after releasing an unpaid Founding place", () =>
    withPricing(async () => {
      const { actor } = await createTenant("late-founding");
      const order = await service.createOrder(actor, { tier: "standard", interval: "month" });
      expect(Date.parse(order.expiresAt)).toBe(Date.now() + 1000);
      vi.setSystemTime(new Date(order.expiresAt));
      expect(await sendWebhook(order.code, order.amount)).toMatchObject({
        outcome: "underpaid",
        remainingMinor: 220000,
      });
      expect(await sendWebhook(order.code, 220000)).toMatchObject({ outcome: "applied" });
      expect((await service.getOrder(actor, order.id)).amount).toBe(649000);
    }));

  it("tells a buyer where to send the receipt until the order is paid", () =>
    withPricing(
      async () => {
        const { actor } = await createTenant("receipt");
        const order = await service.createOrder(actor, { tier: "standard", interval: "month" });
        expect(order.supportUrl).toBe("https://support.example.test/chat");
        vi.setSystemTime(new Date(order.expiresAt));
        expect(await service.getOrder(actor, order.id)).toMatchObject({
          status: "expired",
          supportUrl: "https://support.example.test/chat",
        });
        const paid = await payInFull(actor, "standard", "month");
        expect((await service.getOrder(actor, paid.id)).supportUrl).toBeUndefined();
        // Money beyond the price is returned by hand, against the receipt.
        await sendWebhook(
          paid.code,
          10_000,
          Number(`${process.pid}${String(Date.now()).slice(-6)}`),
        );
        expect(await service.getOrder(actor, paid.id)).toMatchObject({
          overpaidAmount: 10_000,
          supportUrl: "https://support.example.test/chat",
        });
      },
      { supportUrl: "https://support.example.test/chat" },
    ));

  it("assigns a transfer with the wrong content to its order at the price when it arrived", () =>
    withPricing(async () => {
      await migrateJobQueue(process.env.DATABASE_URL!);
      const context = {
        prisma,
        pool: db.pool,
        env: {
          sepayApiKey: sepayConfig.apiKey,
          sepayBankCode: sepayConfig.bankCode,
          sepayAccountNumber: sepayConfig.accountNumber,
          sepayAccountHolder: sepayConfig.accountHolder,
          sepayOrderCodePrefix: sepayConfig.orderCodePrefix,
          realtimeDatabaseUrl: process.env.DATABASE_URL!,
          billingAccountingEmail: "accounting@example.test",
        },
      } as unknown as AdminContext;
      const assign = (id: string, code: string, ...flags: string[]) =>
        parseAdminArgs(["billing", "assign-payment", id, code, ...flags])!.run(context);
      const lost = async (amount: number, eventId: number) => {
        expect(await sendWebhook("VNBTAAAAAAAA", amount, eventId)).toMatchObject({
          outcome: "unmatched",
        });
        return prisma.billingPayment.findFirstOrThrow({
          where: { providerEventId: String(eventId) },
        });
      };
      const base = Number(`${process.pid}${String(Date.now()).slice(-6)}`);
      const buyer = await createTenant("wrong-content");
      const order = await service.createOrder(buyer.actor, { tier: "standard", interval: "month" });
      const payment = await lost(order.amount, base + 1);
      vi.setSystemTime(new Date("2027-01-19T00:00:00Z"));

      expect((await assign(payment.id, order.code)).json).toMatchObject({
        confirmed: false,
        amountMinor: order.amount,
      });
      expect(await service.getOrder(buyer.actor, order.id)).toMatchObject({ receivedAmount: 0 });

      expect((await assign(payment.id, order.code, "--confirm")).json).toMatchObject({
        outcome: "applied",
        dueMinor: 0,
      });
      expect(await service.getOrder(buyer.actor, order.id)).toMatchObject({
        status: "paid",
        amount: 429000,
        periodStartsAt: "2027-01-19T00:00:00.000Z",
      });
      expect(await prisma.billingPayment.findUnique({ where: { id: payment.id } })).toMatchObject({
        orderId: order.id,
        outcome: "applied",
        receivedAt: payment.receivedAt,
      });
      const notices = await prisma.$queryRaw<unknown[]>`
        SELECT 1 FROM billing_accounting_notices WHERE "orderId" = ${order.id}`;
      expect(notices).toHaveLength(1);

      // The money is spent, and the bank reporting it again changes nothing.
      const other = await createTenant("wrong-content-other");
      const next = await service.createOrder(other.actor, { tier: "standard", interval: "month" });
      await expect(assign(payment.id, next.code, "--confirm")).rejects.toThrow("đã được dùng");
      expect(await sendWebhook("VNBTAAAAAAAA", order.amount, base + 1)).toMatchObject({
        outcome: "duplicate_event",
      });

      const part = await lost(100_000, base + 2);
      await expect(assign(part.id, order.code, "--confirm")).rejects.toThrow("đã được thanh toán");
      expect((await assign(part.id, next.code, "--confirm")).json).toMatchObject({
        outcome: "underpaid",
        dueMinor: next.amount - 100_000,
      });

      const returned = await lost(50_000, base + 3);
      await prisma.billingRefundRecord.create({
        data: { paymentId: returned.id, amountVnd: 1000, reason: "Synthetic", operator: "test" },
      });
      await expect(assign(returned.id, next.code, "--confirm")).rejects.toThrow("đã hoàn lại");
      expect(await prisma.billingPayment.findUnique({ where: { id: returned.id } })).toMatchObject({
        outcome: "unmatched",
        orderId: null,
      });
      await prisma.$executeRaw`DELETE FROM billing_accounting_notices WHERE "orderId" = ${order.id}`;
      await prisma.billingRefundRecord.deleteMany({ where: { paymentId: returned.id } });
      await prisma.billingPayment.deleteMany({
        where: { id: { in: [payment.id, part.id, returned.id] } },
      });
    }));

  it("shows a transfer that needs a check until it is settled or returned", () =>
    withPricing(async () => {
      const [buyer, other] = [await createTenant("held"), await createTenant("held-other")];
      const order = await service.createOrder(buyer.actor, { tier: "standard", interval: "month" });
      const theirs = await service.createOrder(other.actor, {
        tier: "standard",
        interval: "month",
      });
      expect((await service.getOrder(buyer.actor, order.id)).heldAmount).toBeUndefined();
      const held = await prisma.billingPayment.create({
        data: {
          provider: "sepay",
          providerEventId: `held-${order.id}`,
          matchedCode: order.code,
          amountMinor: 100_000,
          currency: "vnd",
          direction: "in",
          content: order.code,
          outcome: "unmatched",
        },
      });
      expect((await service.getOrder(buyer.actor, order.id)).heldAmount).toBe(100_000);
      expect((await service.getOrder(other.actor, theirs.id)).heldAmount).toBeUndefined();
      await prisma.billingRefundRecord.create({
        data: { paymentId: held.id, amountVnd: 100_000, reason: "Synthetic", operator: "test" },
      });
      expect((await service.getOrder(buyer.actor, order.id)).heldAmount).toBeUndefined();
      await prisma.billingRefundRecord.deleteMany({ where: { paymentId: held.id } });
      await prisma.billingPayment.delete({ where: { id: held.id } });
    }));

  it("holds an unpaid Founding place only for a verified phone, once per person", () =>
    withPricing(async () => {
      const campaign = { ...(await readCommerceConfig()).prepaid!.founding!, redemptionLimit: 2 };
      const available = (organizationId = "another-buyer") =>
        hasFoundingPlace(prisma, organizationId, campaign, new Date());
      const order = (actor: Actor) =>
        service.createOrder(actor, { tier: "standard", interval: "month" });
      const [first, second] = [await createTenant("hold-a"), await createTenant("hold-b")];
      const unverified = await order(first.actor);
      await order(second.actor);
      await order((await createTenant("hold-c")).actor);
      expect(await available()).toBe(true);

      await verifyPhone(second.userId);
      const other = await createTenant("hold-d");
      await order(other.actor);
      await prisma.billingOrder.updateMany({
        where: { organizationId: other.organizationId },
        data: { createdByUserId: second.userId },
      });
      expect(await available()).toBe(true);

      const third = await createTenant("hold-e");
      await verifyPhone(third.userId);
      await order(third.actor);
      expect(await available()).toBe(false);
      expect(await available(first.organizationId)).toBe(false);
      expect(await available(third.organizationId)).toBe(true);

      // The price on an open QR still stands for a buyer who pays without a verified phone.
      expect(await sendWebhook(unverified.code, unverified.amount)).toMatchObject({
        outcome: "applied",
      });
      expect(await available(first.organizationId)).toBe(true);
    }));

  it("reserves the last of 50 places once and quotes list for the next organization", () =>
    withPricing(async () => {
      const campaign = (await readCommerceConfig()).prepaid!.founding!.id;
      const ids = Array.from({ length: 49 }, (_, i) => `${stamp}-paid-${i}`);
      createdOrgIds.push(...ids);
      await prisma.organization.createMany({
        data: ids.map((id) => ({ id, name: id, slug: id, createdAt: new Date() })),
      });
      await prisma.billingOrder.createMany({
        data: ids.map((organizationId) => ({
          organizationId,
          campaign,
          status: "paid",
          paidAt: new Date(),
          orderCode: organizationId,
          tier: "standard",
          interval: "month",
          amountMinor: 390000,
          currency: "vnd",
          expiresAt: new Date(),
        })),
      });
      const yearly = await createTenant("annual");
      expect((await payInFull(yearly.actor, "standard", "year")).amount).toBe(6490000);
      const contenders = [await createTenant("last"), await createTenant("next")];
      for (const { userId } of contenders) await verifyPhone(userId);
      const orders = await Promise.allSettled(
        contenders.map(({ actor }) =>
          service.createOrder(actor, { tier: "pro", interval: "month" }),
        ),
      );
      const winners = orders.flatMap((result) =>
        result.status === "fulfilled" && result.value.amount === 979000 ? [result.value] : [],
      );
      expect(winners).toHaveLength(1);
      for (const result of orders)
        if (result.status === "rejected") expect(result.reason).toMatchObject({ code: "CONFLICT" });
      const last = winners[0]!;
      expect(await sendWebhook(last.code, last.amount)).toMatchObject({ outcome: "applied" });
      const b = await createTenant("sold-out");
      expect((await service.status(b.actor)).byokTiers?.map((t) => t.monthlyPriceCents)).toEqual([
        649000, 1419000,
      ]);
      expect((await service.createOrder(b.actor, { tier: "pro", interval: "year" })).amount).toBe(
        14190000,
      );
    }));

  it("enforces configured trial and paid allowances", () =>
    withPricing(async () => {
      const storageLimits = prepaidStorageLimits();
      await prisma.deploymentSettings.upsert({
        where: { id: "default" },
        create: { storageLimits },
        update: { storageLimits },
      });
      async function storage(id: string) {
        const [row] = await prisma.$queryRaw<
          { bytes: bigint }[]
        >`SELECT organization_storage_limit(${id}) AS bytes`;
        return Number(row?.bytes);
      }
      const owner = await createTenant("extended");
      const phone = "0911122233";
      await service.requestTrialCode(owner.actor, phone);
      const trial = await service.verifyTrialCode(owner.actor, {
        phone,
        code: sentCodes.at(-1)!.code,
      });
      expect(await storage(owner.organizationId)).toBe(10_000_000_000);
      expect(trial.trialDays).toBe(30);
      expect(Date.parse(trial.trialEndsAt!) - Date.now()).toBe(30 * 86400000);
      expect((await sandboxAllowancePlan(prisma, owner.organizationId))?.limitCents).toBe(34);
      for (const [tier, cents] of [
        ["standard", 511],
        ["pro", 1021],
      ] as const) {
        const buyer = await createTenant(`limit${tier}`);
        await payInFull(buyer.actor, tier, "month");
        expect(await storage(buyer.organizationId)).toBe(
          tier === "standard" ? 50_000_000_000 : 100_000_000_000,
        );
        expect((await sandboxAllowancePlan(prisma, buyer.organizationId))?.limitCents).toBe(cents);
        const computer = await prisma.computer.create({
          data: {
            userId: buyer.userId,
            spaceId: buyer.spaceId,
            homeKey: buyer.spaceId,
            scopeKey: buyer.spaceId,
            kind: "boat",
            size: "large",
          },
        });
        expect(await planComputerSize(prisma, computer.id)).toBe("standard");
      }
    }));

  const referralPhones = Array.from(
    { length: 26 },
    (_, i) => `+849100007${String(i).padStart(2, "0")}`,
  );

  async function verifyTrial(actor: Actor, phone: string) {
    await service.requestTrialCode(actor, phone);
    const code = sentCodes.findLast((sent) => sent.phoneNumber === phone)!.code;
    return service.verifyTrialCode(actor, { phone, code });
  }

  async function seedInvite(organizationId: string) {
    const code = `test-${organizationId}`;
    const referral = await prisma.referralCode.upsert({
      where: { organizationId },
      create: { code, organizationId },
      update: {},
    });
    return referral.code;
  }

  function expireTrial(trial: { trialEndsAt: string | null }) {
    vi.setSystemTime(Date.parse(trial.trialEndsAt!) + 1000);
  }

  it("stacks verified invites from the trial end or now and counts only the first three", () =>
    withPricing(
      async () => {
        const inviter = await createTenant("rounds");
        const trial = await verifyTrial(inviter.actor, referralPhones[0]!);
        const originalEnd = Date.parse(trial.trialEndsAt!);
        expect(trial.prepaidTrialInvite).toMatchObject({
          used: 0,
          limit: 3,
          extensionDays: 15,
          extensionComputerPercent: 29,
        });
        const code = new URL(trial.prepaidTrialInvite!.url!).searchParams.get("ref")!;

        const first = await createTenant("rounds-first");
        await service.claimReferral(first.actor, code);
        expect(
          await prisma.referral.findUnique({ where: { organizationId: first.organizationId } }),
        ).toMatchObject({
          outcome: null,
        });
        expect((await service.status(inviter.actor)).trialEndsAt).toBe(trial.trialEndsAt);
        await verifyTrial(first.actor, referralPhones[1]!);
        const once = await service.status(inviter.actor);
        expect(Date.parse(once.trialEndsAt!)).toBe(originalEnd + 15 * 86_400_000);
        expect(once.prepaidTrialInvite).toMatchObject({ used: 1, limit: 3 });

        const reused = await createTenant("rounds-reused");
        await service.claimReferral(reused.actor, code);
        await expect(verifyTrial(reused.actor, referralPhones[1]!)).rejects.toMatchObject({
          kind: "CONFLICT",
        });
        expect((await service.status(inviter.actor)).trialEndsAt).toBe(once.trialEndsAt);

        const second = await createTenant("rounds-second");
        await service.claimReferral(second.actor, code);
        await verifyTrial(second.actor, referralPhones[2]!);
        const twice = await service.status(inviter.actor);
        expect(Date.parse(twice.trialEndsAt!)).toBe(originalEnd + 30 * 86_400_000);
        expect((await sandboxAllowancePlan(prisma, inviter.organizationId))?.limitCents).toBe(54);
        expireTrial(twice);
        expect((await service.status(inviter.actor)).prepaidTrialInvite).toMatchObject({
          url: trial.prepaidTrialInvite!.url,
          used: 2,
          limit: 3,
        });

        const friends = await Promise.all(["a", "b"].map((id) => createTenant(`rounds-${id}`)));
        await Promise.all(friends.map(({ actor }) => service.claimReferral(actor, code)));
        const friendTrials = await Promise.all(
          friends.map(({ actor }, i) => verifyTrial(actor, referralPhones[3 + i]!)),
        );
        for (const friendTrial of friendTrials) expect(friendTrial.access).toBe(true);
        expect(
          await prisma.referral.count({
            where: { referrerOrganizationId: inviter.organizationId, outcome: "trial_extension" },
          }),
        ).toBe(3);
        expect(
          await prisma.referral.count({
            where: { referrerOrganizationId: inviter.organizationId, outcome: "declined" },
          }),
        ).toBe(1);
        const capped = await service.status(inviter.actor);
        expect(capped.access).toBe(true);
        expect(Date.parse(capped.trialEndsAt!) - Date.now()).toBe(15 * 86_400_000);
        expect(capped.prepaidTrialInvite).toMatchObject({ used: 3, limit: 3 });
        expect(capped.prepaidTrialInvite?.url).toBeUndefined();
        expect((await sandboxAllowancePlan(prisma, inviter.organizationId))?.limitCents).toBe(64);
      },
      { referralLimit: 3, referralComputerAllowanceCents: 10 },
    ));

  it("shows the invite bonus as exactly the configured credits", () =>
    withPricing(
      async () => {
        const owner = await createTenant("referral-credits");
        const trial = await verifyTrial(owner.actor, referralPhones[23]!);
        // 34 cents is 200 credits and 8.5 cents is 50.
        expect(trial.prepaidTrialInvite?.extensionCredits).toBe(50);
        expect(trial.prepaidTrialInvite?.extensionComputerPercent).toBeUndefined();
        const code = new URL(trial.prepaidTrialInvite!.url!).searchParams.get("ref")!;
        const friend = await createTenant("referral-credits-friend");
        await service.claimReferral(friend.actor, code);
        await verifyTrial(friend.actor, referralPhones[24]!);
        const sandbox = Object.assign(new FakeSandboxProvider(), { billsWhileRunning: () => true });
        const metered = createBillingService({
          prisma,
          provider: sepay,
          sandbox,
          webOrigin: "https://app.vnbot.test",
        });
        expect((await metered.status(owner.actor)).computerCredits).toEqual({
          left: 250,
          total: 250,
        });
      },
      { referralComputerAllowanceCents: 8.5, creditCents: 0.17 },
    ));

  it("offers only extra trial time when the invite bonus is below one credit", () =>
    withPricing(
      async () => {
        const owner = await createTenant("referral-fractional-credit");
        const trial = await verifyTrial(owner.actor, referralPhones[25]!);
        expect(trial.prepaidTrialInvite).toMatchObject({ extensionDays: 15 });
        expect(trial.prepaidTrialInvite).not.toHaveProperty("extensionCredits");
        expect(trial.prepaidTrialInvite).not.toHaveProperty("extensionComputerPercent");
      },
      { referralComputerAllowanceCents: 1, creditCents: 2 },
    ));

  it("defaults to one invite and adds only time with the old config", () =>
    withPricing(async () => {
      const owner = await createTenant("referral-default");
      const trial = await verifyTrial(owner.actor, referralPhones[5]!);
      expect(trial.prepaidTrialInvite).toMatchObject({ used: 0, limit: 1 });
      expect(trial.prepaidTrialInvite?.extensionComputerPercent).toBeUndefined();
      const code = new URL(trial.prepaidTrialInvite!.url!).searchParams.get("ref")!;
      const friend = await createTenant("referral-default-friend");
      await service.claimReferral(friend.actor, code);
      await verifyTrial(friend.actor, referralPhones[15]!);
      const extended = await service.status(owner.actor);
      expect(Date.parse(extended.trialEndsAt!) - Date.parse(trial.trialEndsAt!)).toBe(
        15 * 86_400_000,
      );
      expect((await sandboxAllowancePlan(prisma, owner.organizationId))?.limitCents).toBe(34);
      expireTrial(extended);
      const extra = await createTenant("referral-default-extra");
      await service.claimReferral(extra.actor, code);
      expect((await verifyTrial(extra.actor, referralPhones[16]!)).access).toBe(true);
      const expired = await service.status(owner.actor);
      expect(expired.trialEndsAt).toBe(extended.trialEndsAt);
      expect(expired.prepaidTrialInvite).toMatchObject({ used: 1, limit: 1 });
      expect(expired.prepaidTrialInvite?.url).toBeUndefined();
    }));

  it("lets a computer that spent the original allowance start again after an extension", () =>
    withPricing(
      async () => {
        const owner = await createTenant("referral-computer");
        const trial = await verifyTrial(owner.actor, referralPhones[6]!);
        const computer = await prisma.computer.create({
          data: {
            spaceId: owner.spaceId,
            userId: owner.userId,
            scopeKey: owner.spaceId,
            homeKey: owner.spaceId,
            kind: "fake",
          },
        });
        const bot = await prisma.bot.create({
          data: {
            spaceId: owner.spaceId,
            userId: owner.userId,
            name: "Fixture",
            color: "test",
            computerId: computer.id,
          },
        });
        await prisma.thread.create({
          data: { spaceId: owner.spaceId, userId: owner.userId, botId: bot.id },
        });
        const startedAt = new Date();
        await prisma.computerRun.create({
          data: {
            computerId: computer.id,
            spaceId: owner.spaceId,
            userId: owner.userId,
            kind: "fake",
            startedAt,
            endedAt: new Date(+startedAt + (34 * 10_000 * 3_600_000) / SANDBOX_HOURLY_COST_MICROS),
          },
        });
        const sandbox = Object.assign(new FakeSandboxProvider(), { billsWhileRunning: () => true });
        const dir = await mkdtemp(join(tmpdir(), "referral-computer-"));
        const jobs: JobPublisher = {
          enqueue: vi.fn(),
          enqueueIn: vi.fn(),
          enqueueManyIn: vi.fn(),
          cancel: vi.fn(),
          cancelIn: vi.fn(),
          close: vi.fn(),
        };
        const start = () =>
          provisionComputer(
            {
              prisma,
              sandbox,
              home: new LocalAgentHomeStore(dir),
              jobs,
              events: createThreadEvents(prisma),
              dataDir: dir,
            },
            computer.id,
            createAdapterContext(owner.actor, bot.id, "referral-test"),
          );
        try {
          expireTrial(trial);
          await expect(start()).rejects.toThrow(PREPAID_COMPUTER_EXPIRED);
          const code = await seedInvite(owner.organizationId);
          const friend = await createTenant("referral-computer-friend");
          await service.claimReferral(friend.actor, code);
          await verifyTrial(friend.actor, referralPhones[7]!);
          const plan = await sandboxAllowancePlan(prisma, owner.organizationId);
          expect(plan).toMatchObject({ limitCents: 44, since: startedAt });
          await expect(start()).resolves.toMatchObject({ kind: "fake" });
        } finally {
          await prisma.computerRun.deleteMany({ where: { computerId: computer.id } });
          await rm(dir, { recursive: true, force: true });
        }
      },
      { referralComputerAllowanceCents: 10 },
    ));

  it("counts a previous-release extension against the lifetime limit", () =>
    withPricing(async () => {
      const owner = await createTenant("legacy-referral");
      const trial = await verifyTrial(owner.actor, referralPhones[8]!);
      expireTrial(trial);
      const legacyEnd = new Date(Date.now() + 86_400_000);
      await prisma.billingAccount.update({
        where: { organizationId: owner.organizationId },
        data: {
          trialExtendedAt: new Date(),
          trialEndsAt: legacyEnd,
          currentPeriodEndsAt: legacyEnd,
        },
      });
      const legacy = await service.status(owner.actor);
      expect(legacy.access).toBe(true);
      expect(legacy.prepaidTrialInvite).toMatchObject({ used: 1, limit: 1 });
      expect(legacy.prepaidTrialInvite?.url).toBeUndefined();
      expireTrial(legacy);
      const code = await seedInvite(owner.organizationId);
      const friend = await createTenant("legacy-referral-friend");
      await service.claimReferral(friend.actor, code);
      expect((await verifyTrial(friend.actor, referralPhones[9]!)).access).toBe(true);
      expect((await service.status(owner.actor)).trialEndsAt).toBe(legacy.trialEndsAt);
    }));

  it("declines self-invites, shared organizations and inviters who already paid", () =>
    withPricing(async () => {
      const owner = await createTenant("referral-paid");
      const trial = await verifyTrial(owner.actor, referralPhones[10]!);
      expireTrial(trial);
      const invite = (await service.status(owner.actor)).prepaidTrialInvite!;
      const code = new URL(invite.url!).searchParams.get("ref")!;
      await service.claimReferral(owner.actor, code);
      expect(
        await prisma.referral.findUnique({ where: { organizationId: owner.organizationId } }),
      ).toBeNull();

      const member = await createTenant("referral-member");
      await prisma.member.create({
        data: {
          id: member.userId,
          organizationId: owner.organizationId,
          userId: member.userId,
          role: "member",
          createdAt: new Date(),
        },
      });
      await service.claimReferral(member.actor, code);
      await verifyTrial(member.actor, referralPhones[11]!);
      expect(
        await prisma.referral.findUnique({ where: { organizationId: member.organizationId } }),
      ).toBeNull();
      expect((await service.status(owner.actor)).access).toBe(false);

      const friend = await createTenant("referral-paid-friend");
      await service.claimReferral(friend.actor, code);
      await payInFull(owner.actor, "standard", "month");
      const paid = await service.status(owner.actor);
      vi.setSystemTime(Date.parse(paid.currentPeriodEndsAt!) + 1000);
      await verifyTrial(friend.actor, referralPhones[12]!);
      expect(
        await prisma.referral.findUnique({ where: { organizationId: friend.organizationId } }),
      ).toMatchObject({
        outcome: "declined",
      });
      const ended = await service.status(owner.actor);
      expect(ended.access).toBe(false);
      expect(ended.prepaidTrialInvite).toBeUndefined();
    }));

  it("keeps the friend's trial when writing the inviter's extension fails", () =>
    withPricing(async () => {
      const owner = await createTenant("referral-rollback");
      const trial = await verifyTrial(owner.actor, referralPhones[13]!);
      expireTrial(trial);
      const invite = (await service.status(owner.actor)).prepaidTrialInvite!;
      const friend = await createTenant("referral-rollback-friend");
      await service.claimReferral(friend.actor, new URL(invite.url!).searchParams.get("ref")!);
      const phone = referralPhones[14]!;
      await service.requestTrialCode(friend.actor, phone);
      const failing = createBillingService({
        prisma,
        provider: sepay,
        phoneVerification: phoneSender,
        webOrigin: "https://example.test",
        jobs: {
          enqueueIn: async (tx, job) => {
            if (
              job.name === "email.plan_expiry" &&
              job.payload.organizationId === owner.organizationId
            ) {
              await tx.$executeRawUnsafe("SELECT 1 / $1::integer", 0);
            }
          },
        },
      });
      const code = sentCodes.findLast((sent) => sent.phoneNumber === phone)!.code;
      await expect(failing.verifyTrialCode(friend.actor, { phone, code })).resolves.toMatchObject({
        access: true,
        state: "trialing",
      });
      expect((await service.status(owner.actor)).trialEndsAt).toBe(trial.trialEndsAt);
      expect(
        await prisma.referral.findUnique({ where: { organizationId: friend.organizationId } }),
      ).toMatchObject({
        outcome: "declined",
        rewardedAt: null,
      });
    }));

  async function invitedFriend(suffix: string, phone: number) {
    const owner = await createTenant(suffix);
    const trial = await verifyTrial(owner.actor, referralPhones[phone]!);
    const friend = await createTenant(`${suffix}-friend`);
    await service.claimReferral(
      friend.actor,
      new URL(trial.prepaidTrialInvite!.url!).searchParams.get("ref")!,
    );
    return {
      owner,
      trial,
      friend,
      verify: () => verifyTrial(friend.actor, referralPhones[phone + 1]!),
    };
  }

  it("keeps the friend's trial while the inviter's deletion holds the invite", () =>
    withPricing(async () => {
      const { owner, trial, friend, verify } = await invitedFriend("referral-deleting", 17);
      const released = deferred();
      const held = deferred();
      const deletion = prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM referrals WHERE "organizationId" = ${friend.organizationId} FOR UPDATE`;
          held.resolve();
          await released.promise;
        },
        { timeout: 20_000 },
      );
      await held.promise;
      try {
        await expect(verify()).resolves.toMatchObject({ access: true, state: "trialing" });
      } finally {
        released.resolve();
        await deletion;
      }
      expect((await service.status(owner.actor)).trialEndsAt).toBe(trial.trialEndsAt);
    }));

  it("moves the inviter's advance reminder and drops the one naming the old date", () =>
    withPricing(async () => {
      const { owner, trial, verify } = await invitedFriend("referral-reminder", 19);
      await verify();
      const extended = await service.status(owner.actor);
      const reminder = (end: string | null) => `plan-expiry:${end!.slice(0, 10)}`;
      expect(
        scheduledEmails.filter(({ userId }) => userId === owner.userId).map((e) => e.claimKey),
      ).toEqual([reminder(trial.trialEndsAt), reminder(extended.trialEndsAt)]);
      const email = new EmailEmulator();
      const send = createLifecycleEmailSender({
        prisma,
        email,
        kinds: ["plan-expiry"],
        jobs: { enqueue: vi.fn() },
      });
      vi.setSystemTime(Date.parse(extended.trialEndsAt!) - 86_400_000);
      for (const [end, sent] of [
        [trial.trialEndsAt, 0],
        [extended.trialEndsAt, 1],
      ] as const) {
        await send({
          kind: "plan-expiry",
          organizationId: owner.organizationId,
          userId: owner.userId,
          claimKey: reminder(end),
          message: { subject: "Reminder", html: "<p>Reminder</p>", text: "Reminder" },
        });
        expect(email.sent).toHaveLength(sent);
      }
    }));

  it("does not announce an ended trial that an invite extends while the mail renders", () =>
    withPricing(async () => {
      const { owner, trial, verify } = await invitedFriend("referral-rendering", 21);
      vi.setSystemTime(Date.parse(trial.trialEndsAt!) + 1000);
      const email = new EmailEmulator();
      const send = createLifecycleEmailSender({
        prisma,
        email,
        kinds: ["plan-expiry"],
        jobs: { enqueue: vi.fn() },
        renderExpiry: async (user, activity) => {
          await verify();
          return planExpiryEmail(user, { webOrigin: "https://example.test" }, "vi", { activity });
        },
      });
      await send({
        kind: "plan-expiry",
        organizationId: owner.organizationId,
        trialEndsAt: trial.trialEndsAt!,
        day: 0,
      });
      expect((await service.status(owner.actor)).access).toBe(true);
      expect(email.sent).toHaveLength(0);
    }));

  it("accepts a previous-release trial insert for a second phone on the same account", async () => {
    const tenant = await createTenant("legacy");
    const insert = (phone: string) =>
      prisma.$executeRaw`INSERT INTO phone_trial_grants ("phoneNumber","userId","organizationId","grantedAt") VALUES (${phone},${tenant.userId},${tenant.organizationId},now()) ON CONFLICT ("phoneNumber") DO NOTHING`;
    try {
      await insert(`legacy-one-${stamp}`);
      expect(await insert(`legacy-two-${stamp}`)).toBe(1);
    } finally {
      await prisma.phoneTrialGrant.deleteMany({ where: { userId: tenant.userId } });
    }
  });

  it("B12 reconciles a lost webhook once in either delivery order and resumes after restart", async () => {
    const { actor, organizationId } = await createTenant("reconcile");
    const first = await service.createOrder(actor, { tier: "standard", interval: "month" });
    const { actor: webhookFirst } = await createTenant("webhook-first");
    const second = await service.createOrder(webhookFirst, { tier: "standard", interval: "month" });
    const ids = [123000000 + process.pid, 223000000 + process.pid];
    const orders = [first, second];
    await sendWebhook(second.code, second.amount, ids[1]);
    const webhookEnd = (await service.status(webhookFirst)).currentPeriodEndsAt;
    expect(await spaceHasModelAccess(prisma, actor.spaceId)).toBe(false);
    expect(createTransferReconciliationJob({ prisma, provider: sepay })).toBeUndefined();
    const config = {
      bankCode: "MB",
      bankName: "MB",
      accountNumber: "0123456789",
      accountHolder: "test",
      orderCodePrefix: "VNBT",
      transactionsToken: "fixture",
      transactionsBaseUrl: "https://example.test/v2",
    };
    const unmatched = "unknown-" + first.id;
    const rows = orders.map((order, i) => ({
      id: "api-" + order.code,
      account_number: config.accountNumber,
      transaction_date: "2026-11-26 14:30:00",
      reference_number: "STAGING-" + ids[i],
      transfer_type: "in",
      amount_in: order.amount,
      transaction_content: order.code,
    }));
    const fetchPage = vi.fn(async (url: URL) => {
      const saved = url.searchParams.get("since_id");
      if (!saved) {
        const from = url.searchParams.get("transaction_date_from");
        expect(from).toBeTruthy();
        const start = Date.parse(from!.replace(" ", "T") + "+07:00");
        expect(Math.abs(Date.now() - start - 2 * 86_400_000)).toBeLessThan(60_000);
      }
      return Response.json({
        status: "success",
        data: saved
          ? []
          : [
              ...rows,
              {
                ...rows[0],
                id: unmatched,
                reference_number: unmatched,
                amount_in: 37003,
                transaction_content: "NAPAS terminal",
              },
            ],
        meta: { pagination: { has_more: false } },
      });
    });
    vi.stubGlobal("fetch", fetchPage);
    const creditedOrganizations: string[] = [];
    const run = async () => {
      const provider = new SepayBillingProvider(config);
      await createTransferReconciliationJob({
        prisma,
        provider,
        onCreditsAdded: (organizationId) => {
          creditedOrganizations.push(organizationId);
        },
      })!();
    };
    const key = new SepayBillingProvider(config).incomingTransfers!.key;
    try {
      await run();
      expect(await spaceHasModelAccess(prisma, actor.spaceId)).toBe(true);
      expect(creditedOrganizations).toEqual([organizationId]);
      const recoveredEnd = (await service.status(actor)).currentPeriodEndsAt;
      expect((await service.status(webhookFirst)).currentPeriodEndsAt).toBe(webhookEnd);
      expect((await sendWebhook(first.code, first.amount, ids[0])).outcome).toBe("duplicate_event");
      expect((await service.status(actor)).currentPeriodEndsAt).toBe(recoveredEnd);
      for (const [order, owner] of [
        [first, actor],
        [second, webhookFirst],
      ] as const) {
        expect(await service.getOrder(owner, order.id)).toMatchObject({
          status: "paid",
          receivedAmount: order.amount,
        });
        expect(await prisma.billingPayment.count({ where: { orderId: order.id } })).toBe(1);
      }
      const list = billingPrepaidPaymentsCommand.parse(["1"], {});
      expect((await list!({ prisma } as unknown as AdminContext)).text).toContain(
        "unmatched  37003 VND",
      );
      await run();
      expect(creditedOrganizations).toEqual([organizationId]);
      expect(fetchPage.mock.calls[1]?.[0].searchParams.get("since_id")).toBe(unmatched);
    } finally {
      await prisma.billingTransferCursor.deleteMany({ where: { key } });
      await prisma.billingPayment.deleteMany({ where: { providerEventId: unmatched } });
    }
  });

  it.each([
    // The QR amount is the price for 24 hours, however much the running plan wears down meanwhile.
    { minutes: 5, cash: 483_000, due: 483_000, bonus: 0, short: 0 },
    { minutes: 31, cash: 483_000, due: 483_000, bonus: 0, short: 0 },
    { minutes: 120, cash: 483_000, due: 483_000, bonus: 0, short: 0 },
    { minutes: 23 * 60, cash: 483_000, due: 483_000, bonus: 0, short: 0 },
    { minutes: 120, cash: 503_000, due: 483_000, bonus: 1442, short: 0 },
    // Typed by hand, 50.000đ short.
    { minutes: 120, cash: 433_000, due: 483_000, bonus: 0, short: 50_000 },
    // After 24 hours the credit is what is left then: 16 days 11 hours of Starter, 109.000đ.
    { minutes: 25 * 60, cash: 483_000, due: 490_000, bonus: 0, short: 7_000 },
  ])(
    "settles a 17.5-day Starter upgrade after $minutes minutes with $cash đồng",
    async ({ minutes, cash, due, bonus, short }) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-06-01T00:00:00Z"));
      vi.spyOn(sepay, "getByokCatalog").mockResolvedValue({
        currency: "vnd",
        tiers: {
          standard: { monthlyAmount: 199000, annualAmount: null },
          pro: { monthlyAmount: 599_000, annualAmount: 5_990_000 },
        },
      });
      const billing = createBillingService({
        prisma,
        provider: sepay,
        webOrigin: "https://app.vnbot.test",
      });
      const { actor } = await createTenant(`worked-${cash}-${minutes}`);
      const make = (tier: "standard" | "pro") =>
        billing.createOrder(actor, { tier, interval: "month" });
      const pay = (code: string, amountMinor: number, referenceCode: string, id = referenceCode) =>
        billing.settlePrepaidTransfer({
          orderCode: code,
          amountMinor,
          referenceCode: `${code}-${referenceCode}`,
          providerEventId: `${code}-${id}`,
          accountNumber: "0123456789",
          direction: "in",
          currency: "vnd",
          content: code,
        });
      const starter = await make("standard");
      await pay(starter.code, 199000, "starter");
      vi.setSystemTime(new Date("2026-06-13T12:00:00Z"));
      const upgrade = await make("pro");
      const competing = await billing.createOrder(actor, { tier: "pro", interval: "year" });
      expect(upgrade).toMatchObject({ credit: 116000, amount: 483000 });
      vi.setSystemTime(Date.now() + minutes * 60000);
      const first = await pay(upgrade.code, cash, "first");
      if (short > 0) {
        expect(first).toMatchObject({
          outcome: "underpaid",
          amountMinor: due,
          remainingMinor: short,
        });
        const pending = await billing.getOrder(actor, upgrade.id);
        expect(pending.amount - pending.receivedAmount).toBe(short);
        expect(pending.payment.qrUrl).toContain(`amount=${short}`);
        expect(await billing.status(actor)).toMatchObject({ byokTier: "standard" });
        expect(await pay(upgrade.code, cash, "first", "another-id")).toMatchObject({
          outcome: "duplicate_event",
        });
        expect(await pay(upgrade.code, short, "rest")).toMatchObject({ outcome: "applied" });
      } else expect(first).toMatchObject({ outcome: "applied", amountMinor: due });
      const expectedEnd = new Date(Date.UTC(2026, 6, 13, 12, minutes + bonus)).toISOString();
      expect(await billing.getOrder(actor, upgrade.id)).toMatchObject({
        periodEndsAt: expectedEnd,
      });
      expect(await pay(upgrade.code, due, "second")).toMatchObject({ outcome: "duplicate_order" });
      expect(await billing.status(actor)).toMatchObject({ currentPeriodEndsAt: expectedEnd });
      // Both quotes now replace the newly paid month, never the original Starter credit.
      const replacement = 599_000 + Math.floor((bonus * 599) / (30 * 24 * 60)) * 1000;
      expect(await pay(competing.code, competing.amount, "competing")).toMatchObject({
        outcome: "applied",
        amountMinor: 5_990_000 - replacement,
      });
    },
  );

  it("B20 requires exactly seven removals before twelve Team members can downgrade", async () => {
    const { actor, organizationId } = await createTenant("downgrade-limit");
    const order = await service.createOrder(actor, { tier: "pro", interval: "month" });
    await sendWebhook(order.code, order.amount);
    for (let i = 0; i < 11; i++) {
      const { userId } = await createTenant(`seat-${i}`);
      await prisma.member.create({
        data: { id: userId, organizationId, userId, role: "member", createdAt: new Date() },
      });
    }
    await expect(
      service.createOrder(actor, { tier: "standard", interval: "month" }),
    ).rejects.toMatchObject({
      code: "PLAN_MEMBER_LIMIT",
      message: "Cần bớt 7 người trước khi chuyển sang gói Standard.",
    });
    expect(await prisma.billingOrder.count({ where: { organizationId } })).toBe(1);
    expect(await sandboxAllowancePlan(prisma, organizationId)).toMatchObject({ limitCents: 1500 });
    expect(await mediaAllowancePlan(prisma, organizationId)).toMatchObject({ limitMicros: 0 });
    expect(await speechAllowancePlan(prisma, organizationId)).toMatchObject({ limitMicros: 0n });
    expect(await service.status(actor)).toMatchObject({
      seats: 12,
      memberUsagePercent: 60,
      contactPlan: { name: "Business", checkout: false, price: null },
      hostedMedia: { status: "coming_soon", speech: 0, image: 0, video: 0 },
    });
  });
  it("refuses a smaller plan for the people a lapsed larger one left behind", async () => {
    const { actor, organizationId } = await createTenant("lapsed-limit");
    await payInFull(actor, "pro", "month");
    for (let i = 0; i < 6; i++) {
      const { userId } = await createTenant(`lapsed-${i}`);
      await prisma.member.create({
        data: {
          id: userId,
          organizationId,
          userId,
          // Guests of one Space are free, so only the five others and the owner count.
          role: i ? "member" : "guest",
          createdAt: new Date(),
        },
      });
    }
    // Renewing the plan people already fit stays open.
    await service.createOrder(actor, { tier: "pro", interval: "month" });
    const past = new Date(Date.now() - 60_000);
    await prisma.billingAccount.update({
      where: { organizationId },
      data: { currentPeriodEndsAt: past },
    });
    await prisma.billingOrder.updateMany({
      where: { organizationId, status: "paid" },
      data: { periodEndsAt: past },
    });
    await expect(
      service.createOrder(actor, { tier: "standard", interval: "month" }),
    ).rejects.toMatchObject({
      code: "PLAN_MEMBER_LIMIT",
      message: "Cần bớt 1 người trước khi chuyển sang gói Standard.",
    });
    await service.createOrder(actor, { tier: "pro", interval: "month" });
  });
  it("B21 disables the run executor’s hosted credit billing on prepaid plans", async () => {
    const { actor } = await createTenant("credit-disabled");
    expect(service.modelCreditsEnabled).toBe(false);
    await expect(service.selectFunding(actor, "credits")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(await service.status(actor)).toMatchObject({ creditPurchasesEnabled: false });
  });
  it("settles only demo receipts, enforces caps at settlement, and protects only continuous renewals", async () => {
    const { actor, organizationId } = await createTenant("pioneer");
    const other = await createTenant("pioneer-other");
    const dir = await mkdtemp(join(tmpdir(), "demo-launch-"));
    const path = join(dir, "commerce.json");
    vi.stubEnv("COMMERCE_DEMO", "1");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
    const config = await readCommerceConfig();
    const offer = config.launchOffers[0]!;
    const writeOffer = (price: number) =>
      writeFile(
        path,
        JSON.stringify({
          ...config,
          launchOffers: [
            { ...offer, redemptionLimit: 1, monthlyVnd: { ...offer.monthlyVnd, starter: price } },
          ],
        }),
      );
    vi.stubEnv("COMMERCE_CONFIG_PATH", path);
    const input = { plan: "starter", interval: "month", coupon: "VNBOT20" } as const;
    try {
      await writeOffer(199000);
      const first = await service.createDemoOrder(actor, { ...input, expectedTotalVnd: 159200 });
      const second = await service.createDemoOrder(other.actor, {
        ...input,
        expectedTotalVnd: 159200,
      });
      expect(await service.createDemoOrder(actor, { ...input, expectedTotalVnd: 159200 })).toEqual(
        first,
      );
      await expect(
        service.createDemoOrder(actor, { ...input, expectedTotalVnd: 199000 }),
      ).rejects.toThrow();
      await expect(simulateDemoOrder(prisma, first.code, 1, true)).rejects.toThrow();
      expect(await simulateDemoOrder(prisma, first.code, undefined, false)).toMatchObject({
        paid: false,
      });
      const settle = billingSimulatePrepaidCommand.parse([first.code], { confirm: true })!;
      const context = {
        prisma,
        pool: db.pool,
        env: { nodeEnv: "test", realtimeDatabaseUrl: process.env.DATABASE_URL },
      } as AdminContext;
      expect((await settle(context)).json).toMatchObject({ paid: true, demo: true });
      expect((await settle(context)).json).toMatchObject({ paid: true });
      await expect(simulateDemoOrder(prisma, second.code, undefined, true)).rejects.toThrow(
        /hết suất/,
      );
      expect(await prisma.billingOrder.count({ where: { organizationId } })).toBe(0);
      expect(await demoPioneer(prisma, organizationId)).toMatchObject({
        gifts: [expect.any(String)],
        protectedUntil: "2027-12-03T12:00:00.000Z",
      });
      await writeOffer(249000);
      vi.setSystemTime(new Date("2027-01-02T12:00:00Z"));
      expect(await service.demoQuote(actor, input)).toMatchObject({
        discountVnd: 0,
        protectedSavingsVnd: 50000,
        totalVnd: 199000,
        gifts: [],
      });
      const upgrade = await service.demoQuote(actor, { ...input, plan: "team", interval: "year" });
      expect(upgrade).toMatchObject({
        plan: "team",
        interval: "year",
        creditVnd: 5000,
        totalVnd: 5985000,
      });
      const renewal = await service.createDemoOrder(actor, { ...input, expectedTotalVnd: 199000 });
      await simulateDemoOrder(prisma, renewal.code, undefined, true);
      vi.setSystemTime(new Date("2027-02-04T12:00:00Z"));
      expect(await service.demoQuote(actor, input)).toMatchObject({
        discountVnd: 0,
        protectedSavingsVnd: 0,
        totalVnd: 249000,
      });
      expect(await demoPioneer(prisma, organizationId)).toMatchObject({ protectedUntil: null });
      vi.stubEnv("NODE_ENV", "production");
      await expect(simulateDemoOrder(prisma, first.code, undefined, true)).rejects.toThrow();
      expect(await demoPioneer(prisma, organizationId)).toBeUndefined();
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("prefills renewals and lets billing managers edit VAT details until issue", async () => {
    const { actor, organizationId } = await createTenant("vat-buyer");
    const other = await createTenant("vat-other");
    const order = await service.createOrder(actor, { tier: "pro", interval: "year" });
    const details = {
      buyerName: "Synthetic Buyer",
      phone: "0900000000",
      companyName: "Example",
      taxId: "0000000000-123",
      address: "Test address",
      email: "vat@example.test",
    };
    await expect(
      service.requestCompanyInvoice(other.actor, { orderId: order.id, details }),
    ).rejects.toThrow();
    await service.requestCompanyInvoice(actor, { orderId: order.id, details });
    const edited = { ...details, email: "other@example.test" };
    await service.requestCompanyInvoice(actor, { orderId: order.id, details: edited });
    await expect(service.getOrder(other.actor, order.id)).rejects.toThrow();
    await prisma.member.create({
      data: {
        id: `vat-member-${stamp}`,
        organizationId,
        userId: other.actor.userId,
        role: "member",
        createdAt: new Date(),
      },
    });
    const ordinaryMember = { ...other.actor, spaceId: actor.spaceId };
    await expect(service.getOrder(ordinaryMember, order.id)).rejects.toMatchObject({
      kind: "FORBIDDEN",
    });
    await expect(
      service.requestCompanyInvoice(ordinaryMember, { orderId: order.id, details }),
    ).rejects.toMatchObject({ kind: "FORBIDDEN" });
    expect(await service.getOrder(actor, order.id)).toMatchObject({
      companyInvoice: "requested",
      invoiceDetails: edited,
      tier: "pro",
      interval: "year",
    });

    await sendWebhook(order.code, order.amount);
    const renewal = await service.createOrder(actor, { tier: "pro", interval: "year" });
    expect(await service.getOrder(actor, renewal.id)).toMatchObject({ invoiceDetails: edited });
    expect(renewal.companyInvoice).toBeUndefined();
    const context = {
      prisma,
      pool: db.pool,
      env: { realtimeDatabaseUrl: process.env.DATABASE_URL },
    } as AdminContext;
    const list = await companyInvoiceList.parse([], {})!(context);
    expect(list.text).toContain(order.code);
    expect(list.text).not.toContain(details.taxId);
    await companyInvoiceIssued.parse([order.code], { confirm: true })!(context);
    await service.requestCompanyInvoice(actor, { orderId: renewal.id, details });
    expect(await service.getOrder(actor, order.id)).toMatchObject({
      companyInvoice: "issued",
      invoiceIssuedAt: expect.any(String),
      invoiceDetails: edited,
    });
    await expect(
      service.requestCompanyInvoice(actor, { orderId: order.id, details }),
    ).rejects.toThrow();
    expect((await companyInvoiceList.parse([], {})!(context)).text).not.toContain(order.code);
  });

  it("erases saved invoice details but keeps those an open invoice needs", async () => {
    const { actor, organizationId } = await createTenant("vat-erase");
    const other = await createTenant("vat-erase-other");
    const details = {
      buyerName: "Synthetic Buyer",
      phone: "0900000000",
      companyName: "",
      taxId: "0000000000",
      address: "Test address",
      email: "erase@example.test",
    };
    const saved = async () =>
      (
        await prisma.companyInvoiceRequest.findMany({
          where: { order: { organizationId } },
          select: { orderId: true },
        })
      ).map(({ orderId }) => orderId);
    const kept = await service.createOrder(other.actor, { tier: "standard", interval: "month" });
    await service.requestCompanyInvoice(other.actor, { orderId: kept.id, details });
    const order = await service.createOrder(actor, { tier: "standard", interval: "month" });
    await service.requestCompanyInvoice(actor, { orderId: order.id, details });
    await prisma.member.create({
      data: {
        id: `vat-erase-member-${stamp}`,
        organizationId,
        userId: other.actor.userId,
        role: "member",
        createdAt: new Date(),
      },
    });
    await expect(
      service.eraseInvoiceDetails({ ...other.actor, spaceId: actor.spaceId }),
    ).rejects.toMatchObject({ kind: "FORBIDDEN" });

    await service.eraseInvoiceDetails(actor);
    expect(await saved()).toEqual([order.id]);
    await sendWebhook(order.code, order.amount);
    await service.eraseInvoiceDetails(actor);
    expect(await saved()).toEqual([order.id]);

    await markInvoiceIssued(prisma, order.code);
    const renewal = await service.createOrder(actor, { tier: "standard", interval: "month" });
    expect(await service.getOrder(actor, renewal.id)).toMatchObject({ invoiceDetails: details });
    await service.eraseInvoiceDetails(actor);
    expect(await saved()).toEqual([]);
    expect((await service.getOrder(actor, renewal.id)).invoiceDetails).toBeUndefined();
    const issued = await service.getOrder(actor, order.id);
    expect(issued.companyInvoice).toBe("issued");
    expect(issued.invoiceDetails).toBeUndefined();
    // Accounting's own record still expires by itself, a set time after issue.
    expect(
      await prisma.billingAccountingRecord.findUnique({ where: { orderId: order.id } }),
    ).toMatchObject({ email: details.email, erasedAt: null });

    await service.requestCompanyInvoice(actor, { orderId: renewal.id, details });
    await prisma.billingOrder.update({
      where: { id: renewal.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    await service.eraseInvoiceDetails(actor);
    expect(await saved()).toEqual([]);
    expect((await service.getOrder(other.actor, kept.id)).invoiceDetails).toMatchObject(details);
  });

  it("preserves previous-release writes and serializes a paid edit with issuing", async () => {
    const { actor, organizationId } = await createTenant("vat-lock");
    const order = await service.createOrder(actor, { tier: "standard", interval: "month" });
    const oldDetails = {
      companyName: "Synthetic Organization",
      address: "Example address",
      taxId: "0000000000",
      email: "old@example.test",
    };
    await prisma.$executeRaw`
      INSERT INTO company_invoice_requests ("orderId", "companyName", "taxId", address, email)
      VALUES (${order.id}, ${oldDetails.companyName}, ${oldDetails.taxId}, ${oldDetails.address}, ${oldDetails.email})`;
    await sendWebhook(order.code, order.amount);
    expect(await service.getOrder(actor, order.id)).toMatchObject({ invoiceDetails: oldDetails });

    const locked = deferred<void>();
    const release = deferred<void>();
    const details = { ...oldDetails, buyerName: "Synthetic Buyer", phone: "0900000000" };
    const save = saveInvoiceDetails(prisma, organizationId, order.id, details, async () => {
      locked.resolve();
      await release.promise;
      return undefined;
    });
    await locked.promise;
    const issue = markInvoiceIssued(prisma, order.code);
    try {
      await vi.waitFor(async () => {
        const [waiting] = await prisma.$queryRaw<{ blocked: boolean }[]>`
          SELECT EXISTS (
            SELECT 1 FROM pg_stat_activity
            WHERE wait_event_type = 'Lock' AND query LIKE '%billing_orders%'
              AND query LIKE '%FOR UPDATE%'
          ) AS blocked`;
        expect(waiting?.blocked).toBe(true);
      });
    } finally {
      release.resolve();
      await Promise.all([save, issue]);
    }
    expect(await service.getOrder(actor, order.id)).toMatchObject({
      companyInvoice: "issued",
      invoiceDetails: details,
    });
    await expect(
      prisma.$executeRaw`INSERT INTO company_invoice_requests ("orderId", "companyName", "taxId", address, email)
        VALUES (${order.id}, 'Synthetic Organization', '0000000000', 'Example address', 'old@example.test')
        ON CONFLICT ("orderId") DO NOTHING`,
    ).rejects.toThrow("Company invoice is already issued");
  });

  it("retries an accounting notice over mail that cannot recognize a repeat", async () => {
    await migrateJobQueue(process.env.DATABASE_URL!);
    const email = new EmailEmulator();
    vi.spyOn(email, "describe").mockReturnValue({
      ...email.describe(),
      capabilities: { transactional: true, idempotentSend: false },
    });
    const jobs = new GraphileJobPublisher(db.pool);
    const notices = createAccountingNotices({ prisma, jobs, email }, "accounting@example.test")!;
    const key = `billing-accounting:daily:${stamp}`;
    await prisma.$executeRaw`
      INSERT INTO billing_accounting_notices (key, subject, body, recipient, "firstDeliveryAt")
      VALUES (${key}, 'Synthetic notice', 'Synthetic body', 'accounting@example.test',
        CURRENT_TIMESTAMP - interval '2 days')`;
    try {
      email.failNextSends();
      await expect(notices.deliver({ key })).rejects.toThrow("Accounting email delivery failed");
      await notices.deliver({ key });
      await notices.deliver({ key });
      expect(email.sent).toHaveLength(1);
    } finally {
      await prisma.$executeRaw`DELETE FROM billing_accounting_notices WHERE key = ${key}`;
    }
  });

  describe("accounting mail after something went wrong", () => {
    const old = "old-accounting@example.test";
    const current = "accounting@example.test";
    const details = {
      buyerName: "Synthetic Late Buyer",
      companyName: "",
      taxId: "000000000000",
      address: "First Synthetic Address",
      phone: "0900000000",
      email: "late-notice@example.test",
    };
    const pending = async (key: string) => {
      const [row] = await prisma.$queryRaw<{ firstDeliveryAt: Date | null; body: string | null }[]>`
        SELECT "firstDeliveryAt", body FROM billing_accounting_notices WHERE key = ${key}`;
      return row!;
    };

    /** A paid order whose notice is queued but not sent, with mail and notices of its own. */
    async function paidOrder(name: string) {
      await migrateJobQueue(process.env.DATABASE_URL!);
      const jobs = new GraphileJobPublisher(db.pool);
      const email = new EmailEmulator();
      const notices = createAccountingNotices({ prisma, jobs, email }, current)!;
      const { actor } = await createTenant(name);
      const order = await service.createOrder(actor, { tier: "standard", interval: "month" });
      await service.requestCompanyInvoice(actor, { orderId: order.id, details });
      await sendWebhook(order.code, order.amount);
      const queue = (made = notices) =>
        prisma.$transaction((tx) => made.queue(tx, order.id)) as Promise<string>;
      return { jobs, email, notices, actor, order, queue };
    }

    it("replaces a queued notice after a partial refund changes the pending invoice", async () => {
      const { notices, email, order, queue } = await paidOrder("partial-notice");
      const key = await queue();
      const context = {
        prisma,
        pool: db.pool,
        env: { realtimeDatabaseUrl: process.env.DATABASE_URL! },
      } as AdminContext;
      await parseAdminArgs([
        "billing",
        "refund-record",
        order.id,
        "1000",
        "--reason",
        "Synthetic",
      ])!.run(context);
      await notices.deliver({ key });
      expect.soft(email.sent).toHaveLength(0);
      const corrected = await queue();
      expect(corrected).toBeTruthy();
      await notices.deliver({ key: corrected });
      const amount = new Intl.NumberFormat("vi-VN", {
        style: "currency",
        currency: order.currency,
      }).format(order.amount - 1000);
      expect(email.sent[0]?.text).toContain(`Sau VAT: ${amount}`);
    });

    it("skips a fully refunded invoice in queued mail and both operator lookups", async () => {
      const { notices, email, order, queue, actor } = await paidOrder("refunded-notice");
      const key = await queue();
      const context = {
        prisma,
        pool: db.pool,
        env: { realtimeDatabaseUrl: process.env.DATABASE_URL! },
      } as AdminContext;
      await parseAdminArgs([
        "billing",
        "refund-record",
        order.id,
        String(order.amount),
        "--reason",
        "Synthetic",
      ])!.run(context);
      expect(await service.getOrder(actor, order.id)).toMatchObject({
        refunded: true,
        refundedPeriodContinues: false,
      });
      expect((await service.listInvoices(actor)).find((row) => row.id === order.id)?.refunded).toBe(
        true,
      );
      await notices.deliver({ key });
      expect.soft(email.sent).toHaveLength(0);
      expect.soft((await pending(key)).body).toBeNull();
      expect
        .soft((await companyInvoiceList.parse([], {})!(context)).text)
        .not.toContain(order.code);
      await expect(companyInvoiceList.parse([order.code], {})!(context)).rejects.toThrow(
        "Không tìm thấy",
      );
    });

    it("never sends old details after corrected ones", async () => {
      const t = await paidOrder("vat-order");
      const first = await t.queue();
      const release = deferred<void>();
      const started = deferred<void>();
      vi.spyOn(t.email, "send").mockImplementationOnce(async (message, key) => {
        started.resolve();
        await release.promise;
        await EmailEmulator.prototype.send.call(t.email, message, key);
      });
      const slow = t.notices.deliver({ key: first });
      await started.promise;
      await service.requestCompanyInvoice(t.actor, {
        orderId: t.order.id,
        details: { ...details, address: "Corrected Synthetic Address" },
      });
      const second = await t.queue();
      await expect(t.notices.deliver({ key: second })).rejects.toMatchObject({ held: true });
      release.resolve();
      await slow;
      await t.notices.deliver({ key: second });
      expect(t.email.sent.map(({ text }) => text.includes("Corrected Synthetic Address"))).toEqual([
        false,
        true,
      ]);
      expect(t.email.sent[1]?.text).toContain("Lần cập nhật: 1");
      await t.jobs.close();
    });

    it("drops an unsent notice once a newer one says more", async () => {
      const t = await paidOrder("vat-replaced");
      const first = await t.queue();
      await service.requestCompanyInvoice(t.actor, {
        orderId: t.order.id,
        details: { ...details, address: "Corrected Synthetic Address" },
      });
      const second = await t.queue();
      await t.notices.deliver({ key: second });
      await t.notices.deliver({ key: first });
      expect(t.email.sent).toHaveLength(1);
      expect(await pending(first)).toMatchObject({ body: null });
      await t.jobs.close();
    });

    it("sends what waited for an old accounting address to the new one", async () => {
      const t = await paidOrder("vat-address");
      const before = createAccountingNotices({ prisma, jobs: t.jobs, email: t.email }, old)!;
      const key = await t.queue(before);
      await t.notices.deliver({ key });
      expect(t.email.sent.map(({ to }) => to)).toEqual([current]);
      await t.jobs.close();
    });

    it("sends after a long outage, and names a possible repeat only when there may be one", async () => {
      const t = await paidOrder("vat-outage");
      const key = await t.queue();
      const send = vi.spyOn(t.email, "send");
      send.mockRejectedValueOnce(Object.assign(new Error("refused"), { code: "EAUTH" }));
      await expect(t.notices.deliver({ key })).rejects.toThrow("Accounting email delivery failed");
      expect(await pending(key)).toMatchObject({ firstDeliveryAt: null });
      send.mockRejectedValueOnce(new Error("connection lost"));
      await expect(t.notices.deliver({ key })).rejects.toThrow("Accounting email delivery failed");
      await prisma.$executeRaw`
        UPDATE billing_accounting_notices
        SET "firstDeliveryAt" = CURRENT_TIMESTAMP - interval '2 days' WHERE key = ${key}`;
      await t.notices.deliver({ key });
      expect(t.email.sent).toHaveLength(1);
      expect(t.email.sent[0]?.text).toContain("Có thể trùng với email trước.");
      await t.jobs.close();
    });

    it("queues waiting mail again after its job gave up", async () => {
      const t = await paidOrder("vat-requeue");
      const key = await t.queue();
      const jobs = () =>
        db.pool.query("SELECT 1 FROM graphile_worker._private_jobs WHERE key = $1", [key]);
      await db.pool.query("DELETE FROM graphile_worker._private_jobs WHERE key = $1", [key]);
      await t.notices.reconcile();
      expect((await jobs()).rows).toHaveLength(1);
      await vi.waitFor(async () => {
        const [left] = await prisma.$queryRaw<{ count: number }[]>`
          SELECT count(*)::int AS count FROM billing_accounting_notices
          WHERE body IS NOT NULL AND key <> ${key}`;
        expect(left?.count).toBe(0);
      });
      await t.notices.deliver({ key });
      await t.jobs.close();
    });

    it("writes the daily lists a stopped worker missed, once each", async () => {
      const t = await paidOrder("vat-days");
      const at = (date: string) => new Date(`${date}Z`);
      const listed = async () =>
        (
          await prisma.$queryRaw<{ key: string }[]>`
            SELECT key FROM billing_accounting_notices
            WHERE key LIKE 'billing-accounting:daily:2098-%' ORDER BY key`
        ).map(({ key }) => key.slice(-5));
      try {
        await t.notices.summary(at("2098-05-01T02:00:00"));
        // Down from before 08:00 on the 2nd until 00:01 Vietnam time on the 4th.
        await t.notices.summary(at("2098-05-03T17:01:00"));
        // The first list ever also covers the days since the first paid order, a week at most.
        expect((await listed()).slice(-4)).toEqual(["04-30", "05-01", "05-02", "05-03"]);
        expect(await listed()).toHaveLength(9);
        await t.notices.summary(at("2098-05-04T01:00:00"));
        await t.notices.summary(at("2098-05-04T09:00:00"));
        expect((await listed()).slice(9)).toEqual(["05-04"]);
        await t.notices.summary(at("2098-06-20T09:00:00"));
        expect((await listed()).slice(10)).toHaveLength(7);
      } finally {
        await prisma.$executeRaw`
          DELETE FROM billing_accounting_notices WHERE key LIKE 'billing-accounting:daily:2098-%'`;
        await t.jobs.close();
      }
    });
  });

  it("durably sends payment, edit and daily notices without duplicate mail or personal data in logs", async () => {
    await migrateJobQueue(process.env.DATABASE_URL!);
    const jobs = new GraphileJobPublisher(db.pool);
    const email = new EmailEmulator();
    const send = vi.spyOn(email, "send");
    const warn = vi.spyOn(getLogger(), "warn");
    const release = deferred<void>();
    try {
      expect(createAccountingNotices({ prisma, jobs, email }, undefined)).toBeUndefined();
      const { actor } = await createTenant("vat-notices");
      const recipient = "accounting@example.test";
      const notices = createAccountingNotices({ prisma, jobs, email }, recipient)!;
      const worker = createAccountingNotices({ prisma, jobs, email }, recipient)!;
      const billing = createBillingService({
        prisma,
        provider: sepay,
        webOrigin: "https://example.test",
        accountingNotices: notices,
      });
      const order = await billing.createOrder(actor, { tier: "standard", interval: "month" });
      const details = {
        buyerName: "Synthetic Notice Buyer",
        companyName: "",
        taxId: "000000000000",
        address: "Synthetic Notice Address",
        phone: "0900000000",
        email: "invoice-notice@example.test",
      };
      send.mockRejectedValueOnce(new Error(Object.values(details).join(" ")));
      const settled = await sendWebhook(order.code, order.amount, 900001, billing);
      expect(settled).toMatchObject({ outcome: "applied", granted: true });
      expect(await sendWebhook(order.code, order.amount, 900001, billing)).toMatchObject({
        outcome: "duplicate_event",
      });
      await vi.waitFor(() =>
        expect(warn).toHaveBeenCalledWith(
          "best effort failed: send accounting notice after commit",
          { error: new Error("Accounting email delivery failed") },
        ),
      );
      for (const value of Object.values(details).filter(Boolean)) {
        expect(
          warn.mock.calls
            .flat()
            .map((part) =>
              part instanceof Object && "error" in part ? String(part.error) : String(part),
            )
            .join(" "),
        ).not.toContain(value);
      }
      const key = `billing-accounting:${order.id}:0`;
      const queued = await db.pool.query(
        "SELECT payload FROM graphile_worker._private_jobs WHERE key = $1",
        [key],
      );
      expect(queued.rows).toHaveLength(1);
      expect(JSON.stringify(queued.rows)).toContain(key);
      expect(JSON.stringify(queued.rows)).not.toContain(recipient);

      const started = deferred<void>();
      send.mockImplementationOnce(async (message, deliveryKey) => {
        started.resolve();
        await release.promise;
        await EmailEmulator.prototype.send.call(email, message, deliveryKey);
      });
      const attempt = worker.deliver({ key });
      await started.promise;
      try {
        await expect(notices.deliver({ key })).rejects.toMatchObject({ held: true });
      } finally {
        release.resolve();
        await attempt;
      }
      await notices.deliver({ key });
      expect(email.sent).toHaveLength(1);
      expect(email.sent[0]).toMatchObject({
        to: recipient,
        subject: expect.stringContaining(order.code),
        text: expect.stringContaining("Khách không cung cấp thông tin"),
      });
      expect(email.sent[0]?.text).toContain("Trước VAT");
      expect(email.sent[0]?.text).toContain("Thời gian thanh toán");

      await billing.requestCompanyInvoice(actor, { orderId: order.id, details });
      await billing.requestCompanyInvoice(actor, { orderId: order.id, details });
      await vi.waitFor(() => expect(email.sent).toHaveLength(2));
      expect(email.sent[1]?.text).toContain(details.taxId);
      expect(email.sent[1]?.text).toContain(details.email);

      const tomorrow = new Date(Date.now() + 86_400_000);
      tomorrow.setUTCHours(0, 59, 59, 999);
      await notices.summary(tomorrow);
      expect(email.sent).toHaveLength(2);
      tomorrow.setUTCHours(1, 0, 0, 0);
      await Promise.all([notices.summary(tomorrow), worker.summary(tomorrow)]);
      await vi.waitFor(() => expect(email.sent).toHaveLength(3));
      expect(email.sent[2]?.text).toContain(order.code);
      expect(email.sent[2]?.text).not.toContain(details.taxId);
      expect(email.sent[2]?.text).not.toContain(details.email);
      await vi.waitFor(async () => {
        const [pending] = await prisma.$queryRaw<{ pending: boolean }[]>`
          SELECT EXISTS (SELECT 1 FROM billing_accounting_notices WHERE body IS NOT NULL) AS pending`;
        expect(pending?.pending).toBe(false);
      });
    } finally {
      release.resolve();
      warn.mockRestore();
      await jobs.close();
    }
  });

  it("keeps paid accounting records after deletion and erases only issued buyer details", async () => {
    const removed = await createTenant("vat-deleted");
    const active = await createTenant("vat-active");
    const details = {
      buyerName: "Synthetic Retention Buyer",
      companyName: "",
      taxId: "000000000000",
      address: "Synthetic Retention Address",
      phone: "0900000000",
      email: "retention@example.test",
    };
    async function settleWithDetails(actor: Actor) {
      const order = await service.createOrder(actor, { tier: "standard", interval: "month" });
      await service.requestCompanyInvoice(actor, { orderId: order.id, details });
      await sendWebhook(order.code, order.amount);
      return order;
    }
    const issued = await settleWithDetails(removed.actor);
    const unissued = await settleWithDetails(removed.actor);
    const live = await settleWithDetails(active.actor);
    expect(await markInvoiceIssued(prisma, issued.code)).toBeDefined();
    expect(await markInvoiceIssued(prisma, live.code)).toBeDefined();

    const record = async (orderId: string) => {
      const [row] = await prisma.$queryRaw<{ issuedAt: Date | null }[]>`
        SELECT * FROM billing_accounting_records WHERE "orderId" = ${orderId}`;
      return row!;
    };
    expect(await record(unissued.id)).toMatchObject({ ...details, companyName: null });
    await prisma.organization.delete({ where: { id: removed.organizationId } });
    await prisma.user.delete({ where: { id: removed.userId } });
    expect(await prisma.billingOrder.findUnique({ where: { id: issued.id } })).toBeNull();
    await expect(
      prisma.billingOrder.update({
        where: { id: live.id },
        data: { orderCode: issued.code },
      }),
    ).rejects.toThrow();
    expect(await record(issued.id)).toMatchObject({
      orderCode: issued.code,
      amountMinor: issued.amount,
      ...details,
      companyName: null,
    });

    const connection = await db.pool.connect();
    try {
      await connection.query("BEGIN");
      const status = await connection.query<{ active: boolean }>(
        "SELECT row_security_active('billing_accounting_records') AS active",
      );
      if (!status.rows[0]?.active) {
        await connection.query("CREATE ROLE vnbot_vat_tenant NOLOGIN NOBYPASSRLS");
        await connection.query("GRANT SELECT ON billing_accounting_records TO vnbot_vat_tenant");
        await connection.query("SET LOCAL ROLE vnbot_vat_tenant");
      }
      const result = await connection.query(
        'SELECT "orderCode" FROM billing_accounting_records WHERE "orderId" = $1',
        [issued.id],
      );
      expect(result.rows).toEqual([]);
    } finally {
      await connection.query("ROLLBACK");
      connection.release();
    }

    const key = "synthetic-expired-notice";
    await prisma.$executeRaw`
      INSERT INTO billing_accounting_notices (key, "orderId", subject, body, recipient)
      VALUES (${key}, ${issued.id}, 'Example', ${details.address}, 'accounting@example.test')`;
    const defaultDays = accountingInvoiceRetentionDays({});
    expect(defaultDays).toBe(7);
    const firstIssue = (await record(issued.id)).issuedAt!.getTime();
    const cutoff = firstIssue + defaultDays * 86_400_000;
    await pruneAccountingInvoiceDetails(prisma, defaultDays, new Date(cutoff - 1));
    expect(await record(issued.id)).toMatchObject({ email: details.email, erasedAt: null });
    await pruneAccountingInvoiceDetails(prisma, defaultDays, new Date(cutoff));
    expect(await record(issued.id)).toMatchObject({
      orderCode: issued.code,
      amountMinor: issued.amount,
      paidAt: expect.any(Date),
      issuedAt: expect.any(Date),
      erasedAt: expect.any(Date),
      buyerName: null,
      companyName: null,
      taxId: null,
      address: null,
      phone: null,
      email: null,
    });
    const [notice] = await prisma.$queryRaw<
      { body: string | null; recipient: string | null }[]
    >`SELECT body, recipient FROM billing_accounting_notices WHERE key = ${key}`;
    expect(notice).toEqual({ body: null, recipient: null });
    expect(await record(unissued.id)).toMatchObject({ email: details.email, erasedAt: null });

    const customDays = accountingInvoiceRetentionDays({ BILLING_INVOICE_RETENTION_DAYS: "3" });
    expect(customDays).toBe(3);
    const liveCutoff = (await record(live.id)).issuedAt!.getTime() + customDays * 86_400_000;
    await pruneAccountingInvoiceDetails(prisma, customDays, new Date(liveCutoff));
    expect(await record(live.id)).toMatchObject({ email: null });
    expect(await service.getOrder(active.actor, live.id)).toMatchObject({
      invoiceDetails: details,
    });
  });

  it("lets accounting find and issue paid orders after deletion and without a buyer request", async () => {
    const { actor, organizationId } = await createTenant("vat-admin");
    const requested = await service.createOrder(actor, { tier: "standard", interval: "month" });
    const details = {
      buyerName: "Synthetic Admin Buyer",
      companyName: "",
      taxId: "000000000000",
      address: "Synthetic Admin Address",
      phone: "0900000000",
      email: "admin-invoice@example.test",
    };
    await service.requestCompanyInvoice(actor, { orderId: requested.id, details });
    await sendWebhook(requested.code, requested.amount);
    const noRequest = await service.createOrder(actor, { tier: "standard", interval: "month" });
    await sendWebhook(noRequest.code, noRequest.amount);
    await prisma.organization.delete({ where: { id: organizationId } });

    const context = { prisma } as AdminContext;
    const list = companyInvoiceList.parse([], {})!;
    const pending = await list(context);
    expect(pending.text).toContain(requested.code);
    expect(pending.text).toContain(noRequest.code);
    expect(pending.text).not.toContain(details.email);
    expect(
      await companyInvoiceList.parse([requested.code.toLowerCase()], {})!(context),
    ).toMatchObject({
      json: { invoice: { ...details, companyName: null, orderCode: requested.code } },
    });
    expect(await companyInvoiceList.parse([noRequest.code], {})!(context)).toMatchObject({
      json: { invoice: { orderCode: noRequest.code, buyerName: null, email: null } },
    });
    expect(companyInvoiceIssued.parse([noRequest.code], {})).toBeNull();
    for (const order of [requested, noRequest]) {
      const issue = companyInvoiceIssued.parse([order.code], { confirm: true })!;
      expect(await issue(context)).toMatchObject({ json: { ok: true } });
      const firstIssue = await prisma.billingAccountingRecord.findUnique({
        where: { orderId: order.id },
        select: { issuedAt: true },
      });
      expect(firstIssue?.issuedAt).toBeInstanceOf(Date);
      await issue(context);
      expect(
        await prisma.billingAccountingRecord.findUnique({
          where: { orderId: order.id },
          select: { issuedAt: true },
        }),
      ).toEqual(firstIssue);
      expect((await list(context)).text).not.toContain(order.code);
    }
  });

  it("keeps a transfer with a wrong or missing recipient out of the order balance", async () => {
    const { actor } = await createTenant("recipient");
    const order = await service.createOrder(actor, { tier: "standard", interval: "month" });
    for (const [accountNumber, currency] of [
      ["999999", "vnd"],
      [null, "vnd"],
      ["0123456789", "usd"],
    ] as const) {
      const result = await service.settlePrepaidTransfer({
        orderCode: order.code,
        providerEventId: order.code + String(accountNumber),
        amountMinor: order.amount,
        direction: "in",
        currency,
        content: order.code,
        accountNumber,
      });
      expect(result).toMatchObject({ outcome: "unmatched", granted: false });
    }
    expect(await service.getOrder(actor, order.id)).toMatchObject({
      status: "pending",
      receivedAmount: 0,
    });
  });

  it("withholds payable instructions after a recipient change without losing the partial payment", async () => {
    const { actor } = await createTenant("changed-recipient");
    const paid = await payInFull(actor, "standard", "month");
    const order = await service.createOrder(actor, { tier: "pro", interval: "month" });
    const changed = [
      { accountNumber: "9876543210" },
      { bankCode: "VCB" },
      { orderCodePrefix: "VNB" }, // A shorter prefix still starts the old code, but cannot parse it.
    ].map((config) =>
      createBillingService({
        prisma,
        provider: new SepayBillingProvider({ ...sepayConfig, ...config }),
        webOrigin: "https://app.example.test",
      }),
    );
    for (const billing of changed) {
      await expect(billing.getOrder(actor, order.id)).rejects.toMatchObject({ kind: "CONFLICT" });
    }
    expect(await sendWebhook(order.code, 100_000)).toMatchObject({ outcome: "underpaid" });
    for (const billing of changed) {
      await expect(billing.getOrder(actor, order.id)).rejects.toMatchObject({ kind: "CONFLICT" });
      expect(await billing.getOrder(actor, paid.id)).toMatchObject({ status: "paid" });
    }
    const reopened = await service.getOrder(actor, order.id);
    expect(reopened.receivedAmount).toBe(100_000);
    expect(reopened.payment.accountNumber).toBe(order.payment.accountNumber);
    expect(reopened.payment.transferContent).toBe(order.payment.transferContent);
    expect(await sendWebhook(order.code, reopened.amount - reopened.receivedAmount)).toMatchObject({
      outcome: "applied",
      granted: true,
    });
  });

  it("allows admins to read billing and refuses members with a domain error", async () => {
    const { actor, organizationId, userId } = await createTenant("roles");
    const order = await service.createOrder(actor, { tier: "standard", interval: "month" });
    const where = { organizationId_userId: { organizationId, userId } };
    await prisma.member.update({ where, data: { role: "member" } });
    for (const read of [
      () => service.getOrder(actor, order.id),
      () => service.listInvoices(actor),
      () => service.createOrder(actor, { tier: "standard", interval: "month" }),
    ]) {
      await expect(read()).rejects.toMatchObject({ name: ClientError.name, kind: "FORBIDDEN" });
    }
    await prisma.member.update({ where, data: { role: "admin" } });
    expect(await service.getOrder(actor, order.id)).toMatchObject({ id: order.id });
    expect(await service.listInvoices(actor)).toHaveLength(1);
    expect(await service.status(actor)).toMatchObject({ canPay: true, canManage: false });
    expect(await service.createOrder(actor, { tier: "standard", interval: "month" })).toMatchObject(
      { id: order.id },
    );
    await expect(service.checkout(actor, undefined, "month", "pro")).resolves.toBeDefined();
  });

  it.each(["production", "", "unknown"])(
    "refuses simulation before accessing billing for env %j",
    async (nodeEnv) => {
      const run = billingSimulatePrepaidCommand.parse(["VNBEXAMPLE"], { confirm: true })!;
      await expect(run({ env: { nodeEnv } } as AdminContext)).rejects.toThrow(/giả lập/);
    },
  );

  it("B01–B03 enforce one trial per normalized Vietnamese phone even after account deletion, and removes access on expiry", async () => {
    vi.stubEnv("PHONE_TRIAL_HASH_KEY", "synthetic-trial-history-key-0123456789");
    const first = await createTenant("trial1");

    await expect(service.status(first.actor)).resolves.toMatchObject({
      access: false,
      prepaid: true,
      phoneTrialRequired: true,
      trialAvailable: true,
      price: { currency: "vnd", amount: 299_000, interval: "month" },
    });

    // Request verification code using 0xxxxxxxxx format
    await service.requestTrialCode(first.actor, "0912 345 678");
    const delivered = sentCodes.at(-1);
    expect(delivered?.phoneNumber).toBe("+84912345678");
    expect(delivered?.code).toMatch(/^\d{6}$/);

    // Immediate resend hits cooldown
    await expect(service.requestTrialCode(first.actor, "0912345678")).rejects.toThrow(/giây/);

    // Wrong code is rejected
    const wrongCode = delivered!.code === "000000" ? "111111" : "000000";
    await expect(
      service.verifyTrialCode(first.actor, { phone: "+84912345678", code: wrongCode }),
    ).rejects.toThrow(/không đúng/);

    // Correct code with 84xxxxxxxxx format succeeds and grants trial
    const verified = await service.verifyTrialCode(first.actor, {
      phone: "84912345678",
      code: delivered!.code,
    });
    expect(verified).toMatchObject({
      access: true,
      state: "trialing",
      prepaid: true,
      trialAvailable: false,
    });
    const provision = vi.fn(async () => ({ objectId: "unused" }));
    const remote = await actSignedRemoteHost({
      prisma,
      provider: { provision, release: vi.fn() },
      tokens: new Map(),
      signed: {
        accountId: first.userId,
        deviceId: `trial-${stamp}`,
        request: { action: "set", enabled: true, confirmed: true },
      },
      editionFor: () => emailEdition(prisma, first.actor.email, "team-only"),
    });
    expect(remote.body).toMatchObject({
      kind: "conflict",
      changed: false,
      portal: { edition: "free", devices: [] },
    });
    expect(remote.connectorToken).toBeUndefined();
    expect(provision).not.toHaveBeenCalled();
    expect(await sandboxAllowancePlan(prisma, first.organizationId)).toMatchObject({
      limitCents: 18,
    });
    const computer = await prisma.computer.create({
      data: {
        userId: first.userId,
        spaceId: first.spaceId,
        homeKey: first.spaceId,
        scopeKey: first.spaceId,
        kind: "boat",
      },
    });
    expect(await planComputerSize(prisma, computer.id)).toBe("small");
    expect(await spaceHasModelAccess(prisma, first.spaceId)).toBe(true);
    expect(scheduledEmails.some((e) => e.kind === "plan-expiry" && e.userId === first.userId)).toBe(
      true,
    );

    const trialEndJob = queuedJobs.find(
      (job) =>
        job.name === "email.plan_expiry" &&
        job.payload.trialEndsAt &&
        job.payload.organizationId === first.organizationId,
    );
    expect(trialEndJob?.name).toBe("email.plan_expiry");
    if (trialEndJob?.name === "email.plan_expiry") {
      const email = new EmailEmulator();
      const sender = createLifecycleEmailSender({
        prisma,
        email,
        kinds: ["plan-expiry"],
        jobs: { enqueue: vi.fn() },
        renderExpiry: (user, activity) =>
          planExpiryEmail(user, { webOrigin: "https://example.test" }, "vi", { activity }),
      });
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        vi.setSystemTime(trialEndJob.availableAt!);
        await sender(trialEndJob.payload);
        await sender(trialEndJob.payload);
        expect(email.sent).toHaveLength(1);
        expect(email.sent[0]?.subject).toBe("Đội bot của bạn vẫn còn nguyên");
        expect(email.sent[0]?.text).toContain("VNBot giữ dữ liệu đến ngày");
      } finally {
        vi.useRealTimers();
      }
    }
    // Expiring the trial immediately removes access without any cron or polling
    await prisma.billingAccount.update({
      where: { organizationId: first.organizationId },
      data: { trialEndsAt: new Date(Date.now() - 60_000) },
    });
    expect(await spaceHasModelAccess(prisma, first.spaceId)).toBe(false);
    await expect(service.status(first.actor)).resolves.toMatchObject({
      access: false,
      state: "canceled",
      trialAvailable: false,
    });

    // Delete the first user and organization; the phone trial grant MUST persist
    await prisma.organization.delete({ where: { id: first.organizationId } });
    await prisma.user.delete({ where: { id: first.userId } });

    const grant = await prisma.phoneTrialGrant.findFirstOrThrow({
      where: { userId: first.userId },
      select: { phoneNumber: true, normalizedEmail: true },
    });
    expect(grant.phoneNumber).toMatch(/^h:[a-f0-9]{64}$/);
    expect(grant.normalizedEmail).toMatch(/^h:[a-f0-9]{64}$/);

    const second = await createTenant("trial2");
    async function refused(actor: Actor, phone: string) {
      const sentCount = sentCodes.length;
      await expect(service.requestTrialCode(actor, phone)).rejects.toThrow(
        "Không thể mở gói dùng thử.",
      );
      expect(sentCodes).toHaveLength(sentCount);
    }
    await refused(second.actor, "+84912345678");
    await prisma.user.update({
      where: { id: second.userId },
      data: { email: ` ${first.actor.email!.toUpperCase()}\u200B ` },
    });
    await expect(service.status(second.actor)).resolves.toMatchObject({ trialAvailable: false });
    await refused(second.actor, "+84987654321");
  });

  function trialLimitFixture() {
    let cookie: string | undefined;
    const setCookie = vi.fn((value: string) => {
      cookie = value.split(";")[0];
    });
    const browser = () => ({ cookie, setCookie });
    function phone() {
      const value = `+84950100${String(limitTestPhones.length).padStart(3, "0")}`;
      limitTestPhones.push(value);
      return value;
    }
    async function issue(actor: Actor, address?: string, browser?: TrialBrowser) {
      const number = phone();
      await withSecurityRequest({ ip: address }, () =>
        service.requestTrialCode(actor, number, browser),
      );
      const code = sentCodes.findLast((sent) => sent.phoneNumber === number)!.code;
      return { phone: number, code };
    }
    async function start(actor: Actor, address?: string, browser?: TrialBrowser) {
      const input = await issue(actor, address, browser);
      return withSecurityRequest({ ip: address }, () =>
        service.verifyTrialCode(actor, input, browser),
      );
    }
    return { browser, setCookie, phone, issue, start };
  }

  it("enforces known device marks, treats forged marks as unknown and clears a single account", () =>
    withPricing(
      async () => {
        const fixture = trialLimitFixture();
        const first = await createTenant("device-start");
        expect((await fixture.start(first.actor, undefined, fixture.browser())).access).toBe(true);
        expect(fixture.setCookie).toHaveBeenCalledWith(
          expect.stringMatching(
            /^__Host-vnbot-trial-device=.*; Path=\/; HttpOnly; Secure; SameSite=Lax$/,
          ),
        );

        const other = await createTenant("same-device");
        const count = sentCodes.length;
        const refused = await service
          .requestTrialCode(other.actor, fixture.phone(), fixture.browser())
          .catch((error: unknown) => error);
        expect(refused).toMatchObject({
          code: "TRIAL_START_LIMIT",
          details: { reference: expect.any(String) },
        });
        expect(sentCodes).toHaveLength(count);
        expect((await service.status(first.actor)).access).toBe(true);
        const buyer = await createTenant("limited-device-buyer");
        await expect(
          fixture.issue(buyer.actor, undefined, fixture.browser()),
        ).rejects.toMatchObject({
          code: "TRIAL_START_LIMIT",
        });
        await payInFull(buyer.actor, "standard", "month");
        expect((await service.status(buyer.actor)).access).toBe(true);

        if (!(refused instanceof ClientError)) throw new Error("Expected a trial limit refusal");
        expect(await clearTrialLimitCase(prisma, String(refused.details?.reference))).toBe(true);
        expect((await fixture.start(other.actor, undefined, fixture.browser())).access).toBe(true);

        const third = await createTenant("forged-device");
        const mark = fixture.browser().cookie!.replace(/\.[a-f0-9]{64}$/, `.${"0".repeat(64)}`);
        expect(
          (await fixture.start(third.actor, undefined, { cookie: mark, setCookie: vi.fn() }))
            .access,
        ).toBe(true);

        // Only a network frees up after the window; the same browser never gets a second trial.
        const later = await createTenant("device-after-window");
        vi.setSystemTime(new Date(Date.now() + 3 * 86_400_000));
        await expect(
          fixture.start(later.actor, undefined, fixture.browser()),
        ).rejects.toMatchObject({ code: "TRIAL_START_LIMIT" });
      },
      { startLimits: { windowDays: 2, device: { mode: "enforce", limit: 1 } } },
    ));

  it("grants one of two simultaneous trials from a browser that had no mark", () =>
    withPricing(
      async () => {
        const fixture = trialLimitFixture();
        const actors = [
          (await createTenant("device-race-a")).actor,
          (await createTenant("device-race-b")).actor,
        ];
        const inputs: Awaited<ReturnType<typeof fixture.issue>>[] = [];
        for (const actor of actors)
          inputs.push(await fixture.issue(actor, undefined, fixture.browser()));
        const settled = await Promise.allSettled(
          actors.map((actor, i) => service.verifyTrialCode(actor, inputs[i]!, fixture.browser())),
        );
        expect(settled.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
        expect(settled.find(({ status }) => status === "rejected")).toMatchObject({
          reason: { code: "TRIAL_START_LIMIT" },
        });
      },
      // Leaving the limit out still means one.
      { startLimits: { windowDays: 2, device: { mode: "enforce" } } },
    ));

  it("keeps trial history when the sign-in secret changes and no history key is set", async () => {
    vi.stubEnv("PHONE_TRIAL_HASH_KEY", "");
    vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-first-sign-in-secret-0123456789");
    const fixture = trialLimitFixture();
    const first = await createTenant("rotated-first");
    const phone = fixture.phone();
    await verifyTrial(first.actor, phone);
    await prisma.organization.delete({ where: { id: first.organizationId } });
    await prisma.user.delete({ where: { id: first.userId } });
    vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-second-sign-in-secret-012345678");
    const second = await createTenant("rotated-second");
    await expect(service.requestTrialCode(second.actor, phone)).rejects.toMatchObject({
      kind: "CONFLICT",
    });
    await prisma.user.update({
      where: { id: second.userId },
      data: { email: first.actor.email! },
    });
    await expect(service.requestTrialCode(second.actor, fixture.phone())).rejects.toMatchObject({
      kind: "CONFLICT",
    });
  });

  it("converts a phone kept in both formats without losing either grant", async () => {
    vi.stubEnv("PHONE_TRIAL_HASH_KEY", "synthetic-trial-history-key-0123456789");
    const fixture = trialLimitFixture();
    const phone = fixture.phone();
    const owners = [`both-formats-a-${stamp}`, `both-formats-b-${stamp}`];
    const rows = () =>
      prisma.phoneTrialGrant.findMany({
        where: { userId: { in: owners } },
        orderBy: { userId: "asc" },
        select: { phoneNumber: true, deviceKey: true },
      });
    try {
      for (const userId of owners) {
        await prisma.phoneTrialGrant.create({
          data: { phoneNumber: phone, userId, organizationId: userId, deviceKey: userId },
        });
        await scrubLegacyTrialGrants(prisma);
      }
      const converted = await rows();
      expect(converted.map(({ deviceKey }) => deviceKey)).toEqual(owners);
      for (const { phoneNumber } of converted) expect(phoneNumber).toMatch(/^h:[a-f0-9]{64}/);
    } finally {
      await prisma.phoneTrialGrant.deleteMany({ where: { userId: { in: owners } } });
    }
  });

  it("sends no code to a phone that another account's grant used meanwhile", async () => {
    const fixture = trialLimitFixture();
    const first = await createTenant("code-race-first");
    const second = await createTenant("code-race-second");
    const { phone, code } = await fixture.issue(first.actor);
    const sent = sentCodes.length;
    const granting = deferred();
    const waited = deferred();
    const grant = verifyPhoneAndGrantTrial(prisma, {
      userId: first.userId,
      organizationId: first.organizationId,
      rawPhone: phone,
      code,
      trialDays: 7,
      standardMonthlyAmount: 299_000,
      onTrialStarted: async () => {
        granting.resolve();
        await waited.promise;
        return undefined;
      },
    });
    await granting.promise;
    const request = service.requestTrialCode(second.actor, phone).catch((error: unknown) => error);
    try {
      await vi.waitFor(async () => {
        const [blocked] = await prisma.$queryRaw<{ count: number }[]>`
          SELECT count(*)::int AS count FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND query LIKE '%phone_code_limits%'`;
        expect(blocked?.count).toBe(1);
      });
    } finally {
      waited.resolve();
    }
    expect((await grant).ok).toBe(true);
    expect(await request).toMatchObject({ kind: "CONFLICT" });
    expect(sentCodes).toHaveLength(sent);
  });

  it("forgets a phone's code limits only once none of them applies", async () => {
    const fixture = trialLimitFixture();
    const now = new Date();
    const hoursAgo = (hours: number) => new Date(+now - hours * 3_600_000);
    const [idle, locked, recent] = [fixture.phone(), fixture.phone(), fixture.phone()];
    await prisma.phoneCodeLimit.createMany({
      data: [
        { phoneNumber: idle!, issuedAt: [hoursAgo(26), hoursAgo(25)], failedChecks: 2 },
        { phoneNumber: locked!, issuedAt: [hoursAgo(25)], lockedUntil: hoursAgo(-1) },
        { phoneNumber: recent!, issuedAt: [hoursAgo(25), hoursAgo(0.5)] },
      ],
    });
    const { id: userId } = await prisma.user.create({
      data: { id: `forget-${stamp}`, name: "Synthetic", email: `forget-${stamp}@example.test` },
    });
    const challenge = (hours: number) => ({
      userId,
      phoneNumber: idle!,
      codeSalt: "salt",
      codeHash: "hash",
      expiresAt: hoursAgo(hours),
      createdAt: hoursAgo(hours + 0.2),
    });
    await prisma.phoneVerificationChallenge.createMany({
      data: [{ ...challenge(25), verifiedAt: hoursAgo(25) }, challenge(23), challenge(25)],
    });
    await expireTrialLimitData(prisma, now);
    // The daily limit per account still counts the last 24 hours.
    expect(
      await prisma.phoneVerificationChallenge.findMany({
        where: { userId },
        select: { expiresAt: true },
      }),
    ).toEqual([{ expiresAt: hoursAgo(23) }]);
    const kept = await prisma.phoneCodeLimit.findMany({
      where: { phoneNumber: { in: [idle!, locked!, recent!] } },
      select: { phoneNumber: true },
    });
    expect(kept.map(({ phoneNumber }) => phoneNumber).sort()).toEqual([locked, recent].sort());
  });

  it("records and allows starts above an observed network limit", () =>
    withPricing(
      async () => {
        const fixture = trialLimitFixture();
        const address = "2001:db9:1001::1";
        const before = await prisma.$queryRaw<{ count: number }[]>`
        SELECT count(*)::int AS count FROM trial_limit_outcomes WHERE outcome = 'would-refuse'
      `;
        for (const name of ["observe-first", "observe-second"]) {
          const tenant = await createTenant(name);
          expect((await fixture.start(tenant.actor, address, { setCookie: vi.fn() })).access).toBe(
            true,
          );
        }
        const after = await prisma.$queryRaw<{ count: number }[]>`
        SELECT count(*)::int AS count FROM trial_limit_outcomes WHERE outcome = 'would-refuse'
      `;
        expect(after[0]?.count).toBe((before[0]?.count ?? 0) + 1);
      },
      { startLimits: { windowDays: 1, network: { mode: "observe", ipv6Limit: 1 } } },
    ));

  it("serializes simultaneous starts and counts an IPv6 /64 across new browsers until expiry", () =>
    withPricing(
      async () => {
        const fixture = trialLimitFixture();
        const a = await createTenant("network-first");
        const b = await createTenant("network-second");
        const c = await createTenant("network-third");
        const d = await createTenant("network-neighbour");
        const e = await createTenant("network-unknown");
        const addresses = ["2001:db9:1002:9::1", "2001:0db9:1002:0009::2"];
        const actors = [a.actor, b.actor];
        const inputs = await Promise.all(
          actors.map((actor, i) => fixture.issue(actor, addresses[i])),
        );
        const settled = await Promise.allSettled(
          actors.map((actor, i) =>
            withSecurityRequest({ ip: addresses[i] }, () =>
              service.verifyTrialCode(actor, inputs[i]!),
            ),
          ),
        );
        expect(settled.filter((result) => result.status === "fulfilled")).toHaveLength(1);
        expect(settled.find((result) => result.status === "rejected")).toMatchObject({
          reason: { code: "TRIAL_START_LIMIT" },
        });
        const count = sentCodes.length;
        await expect(
          withSecurityRequest({ ip: addresses[0] }, () =>
            service.requestTrialCode(c.actor, fixture.phone(), { setCookie: vi.fn() }),
          ),
        ).rejects.toMatchObject({ code: "TRIAL_START_LIMIT" });
        expect(sentCodes).toHaveLength(count);
        expect((await fixture.start(d.actor, "2001:db9:1002:a::1")).access).toBe(true);
        expect((await fixture.start(e.actor, "10.1.2.3")).access).toBe(true);
        vi.setSystemTime(new Date(Date.now() + 86_400_000));
        await expireTrialLimitData(prisma);
        const key = trialNetwork(addresses[0])!.key;
        expect(await prisma.phoneTrialGrant.count({ where: { networkKey: key } })).toBe(0);
        expect((await fixture.start(c.actor, addresses[0])).access).toBe(true);
      },
      { startLimits: { windowDays: 1, network: { mode: "enforce", ipv6Limit: 1 } } },
    ));

  it(
    "grants a bounded 40-person workshop exemption that expires automatically",
    () =>
      withPricing(
        async () => {
          const fixture = trialLimitFixture();
          const address = "2001:db9:1003::1";
          const networkKey = trialNetwork(address)!.key;
          exemptedNetworkKeys.push(networkKey);
          const first = await createTenant("workshop-baseline");
          await fixture.start(first.actor, address);
          const expiresAt = new Date(Date.now() + 3_600_000);
          expect(
            await exemptTrialStarts(prisma, {
              layer: "network",
              networkKey,
              trials: 40,
              expiresAt,
            }),
          ).toBe(true);
          for (let i = 0; i < 40; i++) {
            const tenant = await createTenant(`workshop-${i}`);
            expect((await fixture.start(tenant.actor, address)).access).toBe(true);
          }
          const last = await createTenant("workshop-over");
          await expect(fixture.issue(last.actor, address)).rejects.toMatchObject({
            code: "TRIAL_START_LIMIT",
          });

          expect(
            await exemptTrialStarts(prisma, { layer: "network", networkKey, trials: 1, expiresAt }),
          ).toBe(true);
          vi.setSystemTime(expiresAt);
          await expect(fixture.issue(last.actor, address)).rejects.toMatchObject({
            code: "TRIAL_START_LIMIT",
          });
        },
        { startLimits: { windowDays: 2, network: { mode: "enforce", ipv6Limit: 1 } } },
      ),
    60_000,
  );

  it("still grants the trial when a check fails inside the transaction", async () => {
    const fixture = trialLimitFixture();
    const tenant = await createTenant("limit-check-fails");
    const input = await fixture.issue(tenant.actor);
    const result = await verifyPhoneAndGrantTrial(prisma, {
      userId: tenant.userId,
      organizationId: tenant.organizationId,
      rawPhone: input.phone,
      code: input.code,
      trialDays: 7,
      standardMonthlyAmount: 299000,
      // An invalid Date causes the network count to fail after taking its transactional savepoint.
      start: {
        config: { windowDays: NaN, network: { mode: "enforce", ipv6Limit: 1 } },
        network: trialNetwork("2001:db9:1004::1"),
      },
    });
    expect(result.ok).toBe(true);
    expect((await service.status(tenant.actor)).access).toBe(true);
  });

  it("caps same-network inviter rewards while granting the friends' trials", () =>
    withPricing(
      async () => {
        const fixture = trialLimitFixture();
        const inviter = await createTenant("network-inviter");
        const address = "2001:db9:1005::1";
        const initial = await fixture.start(inviter.actor, address);
        const code = new URL(initial.prepaidTrialInvite!.url!).searchParams.get("ref")!;
        for (const [name, ip, outcome] of [
          ["same-first", address, "trial_extension"],
          ["same-next", address, "declined"],
          ["other-network", "2001:db9:1006::1", "trial_extension"],
        ] as const) {
          const friend = await createTenant(name);
          await service.claimReferral(friend.actor, code);
          expect((await fixture.start(friend.actor, ip)).access).toBe(true);
          expect(
            await prisma.referral.findUnique({ where: { organizationId: friend.organizationId } }),
          ).toMatchObject({ outcome });
          // The reward stays counted after the friend leaves.
          if (name === "same-first") {
            await prisma.organization.delete({ where: { id: friend.organizationId } });
            await prisma.user.delete({ where: { id: friend.userId } });
          }
        }
        expect((await service.status(inviter.actor)).prepaidTrialInvite?.used).toBe(2);
      },
      {
        referralLimit: 3,
        startLimits: { windowDays: 2, network: { mode: "observe", sameNetworkReferralLimit: 1 } },
      },
    ));

  it("B05 reports a missing account or invalid number and discards the undelivered challenge", async () => {
    const { actor, userId } = await createTenant("phone-recipient");
    for (const [phone, code] of [
      ["+84955555550", "PHONE_ACCOUNT_MISSING"],
      ["+84955555551", "PHONE_NUMBER_INVALID"],
    ] as const) {
      await expect(service.requestTrialCode(actor, phone)).rejects.toMatchObject({
        code,
        kind: "BAD_REQUEST",
      });
      expect(
        await prisma.phoneVerificationChallenge.count({ where: { phoneNumber: phone, userId } }),
      ).toBe(0);
    }
  });
  it("B04 limits concurrent issues and counts mistakes across accounts", async () => {
    const tenants = await Promise.all(Array.from({ length: 6 }, (_, i) => createTenant(`otp${i}`)));
    const phone = "0987654320";
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const start = Date.now();
      const results = await Promise.allSettled(
        tenants.map((t) => service.requestTrialCode(t.actor, phone)),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(5);
      expect(results.find((r) => r.status === "rejected")).toMatchObject({
        reason: { retryAfterSeconds: 3600 },
      });
      const winners = tenants.filter((_, i) => results[i]?.status === "fulfilled");
      const wrong = Array.from({ length: 6 }, (_, i) => String(i).padStart(6, "0")).find(
        (code) => !sentCodes.some((m) => m.phoneNumber === "+84987654320" && m.code === code),
      )!;
      for (const t of winners.slice(0, 2))
        await expect(service.verifyTrialCode(t.actor, { phone, code: wrong })).rejects.toThrow(
          /không đúng/,
        );
      await expect(
        service.verifyTrialCode(winners[2]!.actor, { phone, code: wrong }),
      ).rejects.toMatchObject({ retryAfterSeconds: 600 });
      vi.setSystemTime(start + 599000);
      await expect(
        service.verifyTrialCode(winners[0]!.actor, { phone, code: wrong }),
      ).rejects.toMatchObject({ retryAfterSeconds: 1 });
      vi.setSystemTime(start + 600000);
      await expect(
        service.verifyTrialCode(winners[0]!.actor, { phone, code: wrong }),
      ).rejects.toThrow("Mã đã hết hạn");
      vi.setSystemTime(start + 3600000);
      await expect(service.requestTrialCode(winners[0]!.actor, phone)).resolves.toMatchObject({
        ok: true,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("handles underpayment top-up, concurrent webhook replay, duplicate order transfers, late transfers, renewal extension, and expiry", async () => {
    const tenant = await createTenant("pay1");

    // selectFunding redirects to the prepaid payment page
    const selected = await service.selectFunding(
      tenant.actor,
      "byok",
      undefined,
      "month",
      "standard",
    );
    expect(selected.url).toMatch(/^https:\/\/app\.vnbot\.test\/billing\/pay\//);
    const orderId = decodeURIComponent(selected.url!.split("/").pop()!);
    const order = await service.getOrder(tenant.actor, orderId);
    expect(order.amount).toBe(299_000);
    expect(order.currency).toBe("vnd");
    expect(order.status).toBe("pending");
    expect(order.refreshAfterMs).toBeGreaterThan(0);
    expect(order.payment.qrUrl).toContain("https://qr.sepay.vn/img?");

    const baseEventId = (Date.now() % 1_000_000) * 100;

    // 1. Underpayment: recorded, does NOT grant access, QR updates to remaining shortfall
    const under = await sendWebhook(order.code, 100_000, baseEventId + 1);
    expect(under).toMatchObject({ outcome: "underpaid", granted: false, receivedMinor: 100_000 });
    expect(await spaceHasModelAccess(prisma, tenant.spaceId)).toBe(false);
    const afterUnder = await service.getOrder(tenant.actor, orderId);
    expect(afterUnder.status).toBe("underpaid");
    expect(afterUnder.receivedAmount).toBe(100_000);
    expect(afterUnder.payment.qrUrl).toContain("amount=199000");

    // 2. Concurrent webhook replay completing payment: grants ONCE
    const completeEventId = baseEventId + 2;
    const [r1, r2] = await Promise.all([
      sendWebhook(order.code, 199_000, completeEventId),
      sendWebhook(order.code, 199_000, completeEventId),
    ]);
    const outcomes = [r1.outcome, r2.outcome].sort();
    expect(outcomes).toEqual(["applied", "duplicate_event"]);
    expect(await spaceHasModelAccess(prisma, tenant.spaceId)).toBe(true);

    const paidStatus = await service.status(tenant.actor);
    expect(paidStatus).toMatchObject({
      access: true,
      state: "active",
      prepaid: true,
      byokTier: "standard",
      byokInterval: "month",
    });
    const firstPeriodEnd = new Date(paidStatus.currentPeriodEndsAt!);

    // 3. Second distinct transfer against already-paid order: recorded as duplicate_order, does NOT extend
    const dupOrder = await sendWebhook(order.code, 299_000, baseEventId + 3);
    expect(dupOrder).toMatchObject({ outcome: "duplicate_order", granted: false });
    expect(await service.getOrder(tenant.actor, order.id)).toMatchObject({
      overpaidAmount: 299000,
    });
    const statusAfterDup = await service.status(tenant.actor);
    expect(new Date(statusAfterDup.currentPeriodEndsAt!).getTime()).toBe(firstPeriodEnd.getTime());

    // 4. Renewal while active extends from currentPeriodEndsAt (not from now)
    const renewOrder = await service.createOrder(tenant.actor, {
      tier: "standard",
      interval: "month",
    });
    // Also test late transfer after order.expiresAt: expire the order first, then pay it!
    await prisma.billingOrder.update({
      where: { id: renewOrder.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const latePaid = await sendWebhook(renewOrder.code, 299_000, baseEventId + 4);
    expect(latePaid).toMatchObject({ outcome: "applied", granted: true });
    // Only the first active period adds usable hours. A replay or a future renewal does not.
    expect(onCreditsAdded.mock.calls.filter(([org]) => org === tenant.organizationId)).toHaveLength(
      1,
    );

    const renewedStatus = await service.status(tenant.actor);
    const secondPeriodEnd = new Date(renewedStatus.currentPeriodEndsAt!);
    // Should be ~30 days AFTER firstPeriodEnd (i.e. ~60 days from now, well past firstPeriodEnd + 25d)
    expect(secondPeriodEnd.getTime() - firstPeriodEnd.getTime()).toBeGreaterThan(
      25 * 24 * 60 * 60 * 1000,
    );

    // Invoices list includes both paid orders
    const invoices = await service.listInvoices(tenant.actor);
    expect(invoices.length).toBeGreaterThanOrEqual(2);
    expect(invoices.every((inv) => inv.status === "paid")).toBe(true);

    // 5. Expiry reminder lifecycle email handler: skips when far from expiry, sends when expiring soon
    const sendEmail = vi.fn(async () => undefined);
    const lifecycle = createLifecycleEmailSender({
      kinds: ["plan-expiry"],
      prisma,
      email: {
        describe: () => ({
          id: "test-email",
          name: "Test email",
          contractVersion: "1.0.0",
          adapterVersion: "0.0.1",
          capabilities: { transactional: true },
        }),
        send: sendEmail,
      },
      jobs: { enqueue: vi.fn(async () => undefined) },
    });
    const reminderMessage = { subject: "Expiry reminder", html: "<p>Renew</p>", text: "Renew" };
    // Still ~60 days away -> must skip sending
    await lifecycle({
      kind: "plan-expiry",
      organizationId: tenant.organizationId,
      userId: tenant.userId,
      claimKey: `plan-expiry-far-${stamp}`,
      message: reminderMessage,
    });
    expect(sendEmail).not.toHaveBeenCalled();

    // Move expiry to 2 days from now -> must send
    await prisma.billingAccount.update({
      where: { organizationId: tenant.organizationId },
      data: { currentPeriodEndsAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000) },
    });
    await lifecycle({
      kind: "plan-expiry",
      organizationId: tenant.organizationId,
      userId: tenant.userId,
      claimKey: `plan-expiry-soon-${stamp}`,
      message: reminderMessage,
    });
    expect(sendEmail).toHaveBeenCalledTimes(1);

    // 6. Move expiry into the past -> access immediately ends
    await prisma.billingAccount.update({
      where: { organizationId: tenant.organizationId },
      data: { currentPeriodEndsAt: new Date(Date.now() - 60_000) },
    });
    expect(await spaceHasModelAccess(prisma, tenant.spaceId)).toBe(false);
    await expect(service.status(tenant.actor)).resolves.toMatchObject({
      access: false,
      state: "canceled",
    });
  });

  async function payInFull(actor: Actor, tier: "standard" | "pro", interval: "month" | "year") {
    const order = await service.createOrder(actor, { tier, interval });
    const settled = await sendWebhook(order.code, order.amount);
    expect(settled).toMatchObject({ outcome: "applied", granted: true });
    return order;
  }

  it("commits seven dated jobs with the prepaid transfer, including a replay", async () => {
    const tenant = await createTenant("durable");
    await migrateJobQueue(process.env.DATABASE_URL!);
    const jobs = new GraphileJobPublisher(db.pool);
    const billing = createBillingService({
      prisma,
      provider: sepay,
      webOrigin: "https://app.example.test",
      jobs,
    });
    const order = await billing.createOrder(tenant.actor, { tier: "standard", interval: "month" });
    const keys = [-7, -3, -1, 0, 7, 21, 29].map(
      (day) => `email.lifecycle:plan-expiry:${order.id}:${day}`,
    );
    try {
      const input = sepay.buildSyntheticPrepaidWebhook({
        orderCode: order.code,
        amountMinor: order.amount,
      });
      const event = await sepay.parseWebhook(input.rawBody, input.headers);
      if (!event || typeof event !== "object" || !("prepaidTransfer" in event))
        throw Error("Expected a transfer");
      await billing.settlePrepaidTransfer(event.prepaidTransfer);
      await billing.settlePrepaidTransfer(event.prepaidTransfer);
      const rows = await db.pool.query<{ key: string; run_at: Date }>(
        "SELECT key, run_at FROM graphile_worker.jobs WHERE task_identifier='email.plan_expiry' AND key=ANY($1) ORDER BY run_at",
        [keys],
      );
      expect(rows.rows.map((row) => row.key)).toEqual(keys);
      const end = (await account(tenant.organizationId)).currentPeriodEndsAt!;
      expect(rows.rows[3]?.run_at).toEqual(end);
    } finally {
      await Promise.all(keys.map((key) => jobs.cancel(key)));
      await jobs.close();
    }
  });

  it("B15 schedules every paid reminder and ends computer access at expiry until renewal", async () => {
    const tenant = await createTenant("expiry");
    const order = await payInFull(tenant.actor, "standard", "month");
    const end = (await account(tenant.organizationId)).currentPeriodEndsAt!;
    const reminders = queuedJobs.filter(
      (job) =>
        job.name === "email.plan_expiry" && job.payload.organizationId === tenant.organizationId,
    );
    expect(reminders.map((job) => job.availableAt!.getTime() - end.getTime())).toEqual(
      [-7, -3, -1, 0, 7, 21, 29].map((day) => day * 86400000),
    );
    const bot = await prisma.bot.create({
      data: {
        spaceId: tenant.spaceId,
        userId: tenant.userId,
        name: "Bot",
        color: "ink",
        thread: { create: { spaceId: tenant.spaceId, userId: tenant.userId } },
      },
      include: { thread: true },
    });
    const thread = bot.thread!;
    const context = {
      spaceId: tenant.spaceId,
      userId: tenant.userId,
      threadId: thread.id,
      botId: bot.id,
    };
    await prisma.run.create({
      data: {
        ...context,
        prompt: "Test",
        status: "completed",
        trigger: "user",
        completedAt: new Date(end.getTime() - 4 * 86400000),
      },
    });

    const file = await prisma.artifact.create({
      data: {
        spaceId: tenant.spaceId,
        userId: tenant.userId,
        name: "sample.txt",
        mimeType: "text/plain",
        size: 4,
        hash: "test",
        storageKey: "fixture.txt",
        botId: bot.id,
      },
    });
    await prisma.message.create({
      data: { threadId: thread.id, seq: 1, blocks: [], role: "assistant" },
    });
    const email = new EmailEmulator();
    const sender = createLifecycleEmailSender({
      prisma,
      email,
      kinds: ["plan-expiry"],
      jobs: { enqueue: vi.fn() },
      renderExpiry: (user, activity) =>
        planExpiryEmail(user, { webOrigin: "https://app.example.test" }, "vi", { activity }),
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      for (const job of reminders) {
        if (job.name !== "email.plan_expiry") throw Error("Expected reminder");
        vi.setSystemTime(job.availableAt!);
        if (email.sent.length === 0) {
          email.failNextSends();
          await expect(sender(job.payload)).rejects.toThrow("Emulated email delivery failure");
        }
        await Promise.all([sender(job.payload), sender(job.payload)]);
      }
      expect(email.sent).toHaveLength(7);
      for (const [index, mail] of email.sent.entries()) {
        expect(mail.to).toBe(tenant.actor.email);
        expect(mail.text).toContain(index === 0 ? "0 lượt chạy" : "1 lượt chạy");
        expect(mail.text).toContain("1 tin nhắn trả lời");
        expect(mail.text).toContain("settings%3Dbilling");
      }
      const list = parseAdminArgs(["billing", "past-retention"])!;
      const listed = async () => (await list.run({ prisma } as AdminContext)).text;
      vi.setSystemTime(new Date(end.getTime() + 30 * 86400000 - 1));
      expect(await listed()).not.toContain(tenant.organizationId);
      vi.setSystemTime(new Date(end.getTime() + 30 * 86400000));
      expect(await listed()).toContain(tenant.organizationId);
      vi.setSystemTime(end);
      expect((await sandboxAllowancePlan(prisma, tenant.organizationId))?.limitCents).toBe(0);
      vi.setSystemTime(new Date(end.getTime() + 29 * 86400000));
      await payInFull(tenant.actor, "standard", "month");
      expect(
        (await sandboxAllowancePlan(prisma, tenant.organizationId))!.limitCents,
      ).toBeGreaterThan(0);
      vi.setSystemTime(new Date(end.getTime() + 30 * 86400000));
      expect(await listed()).not.toContain(tenant.organizationId);
      expect(await prisma.message.count({ where: { threadId: thread.id } })).toBe(1);
      expect(await prisma.artifact.findUnique({ where: { id: file.id } })).toMatchObject({
        botId: bot.id,
      });
      expect((await service.getOrder(tenant.actor, order.id)).status).toBe("paid");
    } finally {
      vi.useRealTimers();
    }
  });

  async function account(organizationId: string) {
    return prisma.billingAccount.findUniqueOrThrow({ where: { organizationId } });
  }

  it("refreshes the shortfall QR when an upgrade credit shrinks after 24 hours", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-06-01T00:00:00Z"));
      const { actor, organizationId } = await createTenant("refresh-shortfall");
      await payInFull(actor, "standard", "month");
      vi.setSystemTime(new Date("2026-06-02T00:00:00Z"));
      const upgrade = await service.createOrder(actor, { tier: "pro", interval: "month" });
      expect(upgrade.credit).toBe(289_000);
      expect(await sendWebhook(upgrade.code, 100_000)).toMatchObject({
        outcome: "underpaid",
        remainingMinor: 410_000,
      });
      const first = await service.getOrder(actor, upgrade.id);
      expect(first.refreshAfterMs).toBe(24 * 60 * 60 * 1000);
      expect(first.payment.qrUrl).toContain("amount=410000");

      vi.setSystemTime(new Date("2026-06-04T00:00:00Z"));
      const stored = () => prisma.billingOrder.findUniqueOrThrow({ where: { id: upgrade.id } });
      const before = await stored();
      const reopened = await service.getOrder(actor, upgrade.id);
      expect(reopened).toMatchObject({
        status: "underpaid",
        credit: 269_000,
        amount: 530_000,
        receivedAmount: 100_000,
      });
      expect(reopened.refreshAfterMs).toBe(0);
      expect(reopened.payment.qrUrl).toContain("amount=430000");
      const invoices = await service.listInvoices(actor);
      expect(invoices.find((invoice) => invoice.id === upgrade.id)).toMatchObject({
        status: "underpaid",
        amount: reopened.amount,
        receivedAmount: reopened.receivedAmount,
      });
      expect(await stored()).toEqual(before);
      expect((await account(organizationId)).byokTier).toBe("standard");
      expect(
        await sendWebhook(upgrade.code, reopened.amount - reopened.receivedAmount),
      ).toMatchObject({ outcome: "applied", amountMinor: 530_000, granted: true });
      expect((await account(organizationId)).byokTier).toBe("pro");
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts an upgrade now, deducts every paid period still ahead, and drops them", async () => {
    const tenant = await createTenant("up1");
    const first = await payInFull(tenant.actor, "standard", "month");
    const renewal = await payInFull(tenant.actor, "standard", "month");
    const firstEnd = (await account(tenant.organizationId)).currentPeriodEndsAt!;
    // The renewal starts when the first month ends, and its plan switches in then.
    const renewalJob = queuedJobs.find(
      (job) => job.name === "billing.prepaid_period" && job.payload.orderId === renewal.id,
    );
    expect(renewalJob?.availableAt?.getTime()).toBe(
      (
        await prisma.billingOrder.findUniqueOrThrow({ where: { id: first.id } })
      ).periodEndsAt!.getTime(),
    );

    const upgrade = await service.createOrder(tenant.actor, { tier: "pro", interval: "month" });
    // Almost two full Standard months remain: about 598.000đ, rounded down to whole thousands.
    expect(upgrade.credit).toBeGreaterThanOrEqual(590_000);
    expect(upgrade.credit).toBeLessThanOrEqual(598_000);
    expect(upgrade.credit! % 1000).toBe(0);
    expect(upgrade.amount + upgrade.credit!).toBe(799_000);
    expect(upgrade.startsAt).toBeUndefined();

    const before = Date.now();
    expect(await sendWebhook(upgrade.code, upgrade.amount)).toMatchObject({ outcome: "applied" });
    const upgraded = await account(tenant.organizationId);
    expect(upgraded.byokTier).toBe("pro");
    expect(upgraded.byokPriceCents).toBe(799_000);
    // The cycle restarts today: one Pro month, not the Standard months it replaced.
    expect(upgraded.currentPeriodEndsAt!.getTime()).toBeLessThan(
      firstEnd.getTime() + 2 * 86_400_000,
    );
    expect(upgraded.currentPeriodStartsAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    const replaced = await prisma.billingOrder.findMany({
      where: { id: { in: [first.id, renewal.id] } },
    });
    expect(replaced.every((order) => order.supersededAt !== null)).toBe(true);

    expect((await service.getOrder(tenant.actor, renewal.id)).appliedToUpgrade).toBe(true);
    // The renewal's queued switch no longer applies once its value paid for the upgrade.
    expect(
      await applyPrepaidOrderPeriod(prisma, {
        orderId: renewal.id,
        now: new Date(firstEnd.getTime() + 1000),
      }),
    ).toBe("skipped");
    expect((await account(tenant.organizationId)).byokTier).toBe("pro");
  });

  it("keeps the running plan until it ends when downgrading, then switches", async () => {
    const tenant = await createTenant("down1");
    await payInFull(tenant.actor, "pro", "month");
    const proEnd = (await account(tenant.organizationId)).currentPeriodEndsAt!;

    const downgrade = await service.createOrder(tenant.actor, {
      tier: "standard",
      interval: "month",
    });
    expect(downgrade.amount).toBe(299_000);
    expect(downgrade.credit).toBeUndefined();
    expect(downgrade.startsAt).toBe(proEnd.toISOString());

    expect(await sendWebhook(downgrade.code, 299_000)).toMatchObject({ outcome: "applied" });
    const paid = await account(tenant.organizationId);
    // Pro stays until its paid month ends; access runs on through the Standard month.
    expect(paid.byokTier).toBe("pro");
    expect(paid.currentPeriodEndsAt!.getTime()).toBeGreaterThan(proEnd.getTime() + 25 * 86_400_000);
    const job = queuedJobs.find(
      (queued) =>
        queued.name === "billing.prepaid_period" && queued.payload.orderId === downgrade.id,
    );
    expect(job?.availableAt?.getTime()).toBe(proEnd.getTime());

    expect(
      await applyPrepaidOrderPeriod(prisma, {
        orderId: downgrade.id,
        now: new Date(proEnd.getTime() - 1000),
      }),
    ).toBe("not_started");
    expect(
      await applyPrepaidOrderPeriod(prisma, {
        orderId: downgrade.id,
        now: new Date(proEnd.getTime() + 1000),
      }),
    ).toBe("applied");
    const switched = await account(tenant.organizationId);
    expect(switched.byokTier).toBe("standard");
    expect(switched.byokPriceCents).toBe(299_000);
    expect(switched.currentPeriodStartsAt!.getTime()).toBe(proEnd.getTime());
  });

  it("spends an upgrade credit once when the running plan lapses inside the quote's 24 hours", async () => {
    const tenant = await createTenant("lapse-twice");
    await payInFull(tenant.actor, "standard", "month");
    const endsAt = (await account(tenant.organizationId)).currentPeriodEndsAt!.getTime();
    vi.useFakeTimers({ toFake: ["Date"] });
    // Quote two upgrades 12 hours before Starter ends, then pay both after it has lapsed.
    vi.setSystemTime(new Date(endsAt - 12 * 3_600_000));
    const monthly = await service.createOrder(tenant.actor, { tier: "pro", interval: "month" });
    const yearly = await service.createOrder(tenant.actor, { tier: "pro", interval: "year" });
    expect(monthly.credit).toBeGreaterThan(0);
    expect(yearly.credit).toBe(monthly.credit);
    vi.setSystemTime(new Date(endsAt + 3_600_000));
    expect(await sendWebhook(monthly.code, monthly.amount)).toMatchObject({ outcome: "applied" });
    const reopened = await service.getOrder(tenant.actor, yearly.id);
    expect(reopened.credit).toBeUndefined();
    expect(reopened.amount).toBe(yearly.amount + (yearly.credit ?? 0));
    const invoices = await service.listInvoices(tenant.actor);
    expect(invoices.find((invoice) => invoice.id === yearly.id)?.amount).toBe(reopened.amount);
    expect(invoices.find((invoice) => invoice.id === monthly.id)?.amount).toBe(monthly.amount);
    expect(reopened.payment.qrUrl).toContain(`amount=${reopened.amount}`);
    expect(await sendWebhook(yearly.code, yearly.amount)).toMatchObject({
      // The lapsed credit was spent, but the new monthly payment now funds the year.
      outcome: "applied",
      amountMinor: yearly.amount + (yearly.credit ?? 0) - (monthly.amount + (monthly.credit ?? 0)),
    });
  });

  it("asks for the full price when an upgrade is paid after the running plan lapsed", async () => {
    const tenant = await createTenant("lapse1");
    await payInFull(tenant.actor, "standard", "month");
    const upgrade = await service.createOrder(tenant.actor, { tier: "pro", interval: "month" });
    expect(upgrade.credit).toBeGreaterThan(0);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(
      new Date((await account(tenant.organizationId)).currentPeriodEndsAt!.getTime() + 1),
    );
    const short = await sendWebhook(upgrade.code, upgrade.amount);
    expect(short).toMatchObject({ outcome: "underpaid", amountMinor: 799_000 });
    const rest = await sendWebhook(upgrade.code, 799_000 - upgrade.amount);
    expect(rest).toMatchObject({ outcome: "applied", granted: true });
    expect((await account(tenant.organizationId)).byokTier).toBe("pro");
  });

  it("moves a yearly plan to a higher monthly tier only when the year ends", async () => {
    const tenant = await createTenant("year1");
    await payInFull(tenant.actor, "standard", "year");
    const yearEnd = (await account(tenant.organizationId)).currentPeriodEndsAt!;
    const order = await service.createOrder(tenant.actor, { tier: "pro", interval: "month" });
    expect(order.credit).toBeUndefined();
    expect(order.amount).toBe(799_000);
    expect(order.startsAt).toBe(yearEnd.toISOString());
  });

  it("lists transfers an operator has to reconcile", async () => {
    const tenant = await createTenant("recon1");
    const paid = await payInFull(tenant.actor, "standard", "month");
    // The same order paid twice, a transfer naming no order, and one paying more than the price.
    expect(await sendWebhook(paid.code, 299_000)).toMatchObject({ outcome: "duplicate_order" });
    const pending = await service.createOrder(tenant.actor, {
      tier: "standard",
      interval: "month",
    });
    expect(
      await service.settlePrepaidTransfer({
        direction: "in",
        currency: "vnd",
        content: "Chuyen khoan",
        orderCode: null,
        amountMinor: 50_000,
        providerEventId: pending.id,
      }),
    ).toMatchObject({ outcome: "unmatched" });
    expect(await service.getOrder(tenant.actor, pending.id)).toMatchObject({
      status: "pending",
      receivedAmount: 0,
    });
    const over = await service.createOrder(tenant.actor, { tier: "standard", interval: "month" });
    expect(await sendWebhook(over.code, 310_000)).toMatchObject({ outcome: "applied" });

    const run = billingPrepaidPaymentsCommand.parse(["1"], {});
    if (!run) throw new Error("Expected the command to parse");
    const refund = parseAdminArgs([
      "billing",
      "refund-record",
      over.id,
      "11000",
      "--reason",
      "returned by bank",
    ]);
    expect(refund).toBeTruthy();
    await migrateJobQueue(process.env.DATABASE_URL!);
    const context = {
      prisma,
      pool: db.pool,
      env: { realtimeDatabaseUrl: process.env.DATABASE_URL! },
    } as AdminContext;
    const duplicate = await prisma.billingPayment.findFirstOrThrow({
      where: { orderId: paid.id, outcome: "duplicate_order" },
    });
    const returned = await parseAdminArgs([
      "billing",
      "refund-record",
      paid.id,
      "299000",
      "--reason",
      "duplicate transfer",
    ])!.run(context);
    expect(returned.json.paymentId).toBe(duplicate.id);
    const first = await refund!.run(context);
    const payment = await prisma.billingPayment.findFirstOrThrow({ where: { orderId: over.id } });
    expect(first.json).toMatchObject({
      paymentId: payment.id,
      amountVnd: 11000,
      reason: "returned by bank",
      operator: expect.any(String),
      recordedAt: expect.any(Date),
    });
    const partial = parseAdminArgs([
      "billing",
      "refund-record",
      payment.id,
      "1000",
      "--reason",
      "second instalment",
    ]);
    await partial!.run(context);
    expect(await prisma.billingRefundRecord.count({ where: { paymentId: payment.id } })).toBe(2);
    const excessive = parseAdminArgs([
      "billing",
      "refund-record",
      payment.id,
      "300000",
      "--reason",
      "invalid",
    ]);
    await expect(excessive!.run(context)).rejects.toThrow("vượt");
    const result = await run({ prisma } as unknown as AdminContext);
    expect(result.text).toContain("returned by bank");
    expect(result.text).toContain(`duplicate_order  299000 VND  order ${paid.code}`);
    expect(result.text).toContain("unmatched  50000 VND");
    expect(result.text).toContain(`overpaid  order ${over.code}  received 310000 of 299000`);
  });
});
