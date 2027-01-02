// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import type {
  BillingByokCatalog,
  BillingPrepaidTransfer,
  BillingProvider,
  JobPublisher,
  PhoneVerificationSender,
  ProductAnalytics,
  RealtimeFanout,
} from "@rakazo/adapter-kit";
import { lifecycleEmailJob } from "@rakazo/adapter-kit";
import type { AccountingNotices } from "@rakazo/adapters";
import { settleIncomingTransfer } from "@rakazo/adapters";
import type {
  Actor,
  BillingInvoice,
  BillingOrder,
  BillingStatus,
  ByokInterval,
  ByokTier,
  CompanyInvoiceRequest,
  DemoQuoteInput,
  RpcOutput,
} from "@rakazo/contracts";
import {
  BYOK_TIERS,
  ByokTierSchema,
  PHONE_CODE_INVALID,
  PLAN_MEMBER_LIMIT,
  PREPAID_PLAN_WORTH_MORE,
  prepaidPlanChange,
  prepaidTierTerms,
  TOP_UP_PLAN_REQUIRED,
  TRIAL_START_UNAVAILABLE,
} from "@rakazo/contracts";
import { prepaidTotal, prepaidVatRate, validTopUp } from "@rakazo/contracts/commerce";
import { prepaidConfig } from "@rakazo/contracts/commerce-config.server";
import { ClientError, RetryAfterError } from "@rakazo/core";
import type {
  BillingAccount,
  BillingOrder as DbBillingOrder,
  Prisma,
  PrismaClient,
  RecordPrepaidTransferResult,
} from "@rakazo/db";
import {
  advisoryLock,
  billingAccountForOrganization,
  createPrepaidOrder,
  createPrepaidOrderPricer,
  discardPhoneVerificationChallenge,
  effectiveBillingStatus,
  effectiveOrderStatus,
  findPrepaidOrderForOrganization,
  hasBillingAccess,
  issuePhoneVerificationChallenge,
  listPrepaidOrdersForOrganization,
  matchesPrepaidOrder,
  organizationOwnerHadTrial,
  organizationRole,
  organizationSeatCount,
  PHONE_CODE_RESEND_COOLDOWN_MS,
  PHONE_CODE_TTL_MS,
  prepaidCampaignLock,
  prepaidTopUpCredits,
  publishOrganizationChange,
  quotePrepaidPlan,
  reserveRateLimit,
  runAsSystem,
  runAsSystemInTransaction,
  runningPrepaidPlan,
  securityRequestCaller,
  verifyPhoneAndGrantTrial,
} from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import type { ScheduleLifecycleEmail } from "../../email/lifecycle-email.js";
import { throttleKey } from "../../http/window-counter.js";
import { catalogTierPrice } from "../byok-terms.js";
import { withCheckoutLease } from "../checkout-lease.js";
import { schedulePlanExpiryReminder } from "../plan-start-emails.js";
import type { createReferrals } from "../referrals.js";
import { createDemoOrder, demoQuote } from "./demo-launch.js";
import {
  eraseSavedInvoiceDetails,
  readOrderInvoice,
  saveInvoiceDetails,
} from "./invoice-details.js";
import { hasFoundingPlace, prepaidPricing } from "./prepaid-pricing.js";
import type { TrialDeviceCheck } from "./trial-device.js";
import type { TrialBrowser } from "./trial-start.js";
import { trialLimitRefusal, trialStart } from "./trial-start.js";

export interface PrepaidBillingMethods {
  createDemoOrder(
    actor: Actor,
    input: DemoQuoteInput & { expectedTotalVnd: number },
  ): Promise<RpcOutput<"billing/createDemoOrder">>;
  demoQuote(actor: Actor, input: DemoQuoteInput): Promise<RpcOutput<"billing/demoQuote">>;
  /** Creates a prepaid bank-transfer order for the caller's organization. */
  createOrder(
    actor: Actor,
    input: { tier: ByokTier; interval: ByokInterval },
  ): Promise<BillingOrder>;
  /** Creates a bank-transfer order for credits beside the running plan. */
  createTopUpOrder(actor: Actor, credits: number): Promise<BillingOrder>;
  requestCompanyInvoice(
    actor: Actor,
    input: { orderId: string; details: CompanyInvoiceRequest },
  ): Promise<{ ok: true }>;
  /** Erases the organization's saved buyer details, apart from those an open invoice still needs. */
  eraseInvoiceDetails(actor: Actor): Promise<{ ok: true }>;
  /** Reads one prepaid order belonging to the caller's organization. */
  getOrder(actor: Actor, orderId: string): Promise<BillingOrder>;
  /** Lists prepaid orders/invoices for the caller's organization, newest first. */
  listInvoices(actor: Actor): Promise<BillingInvoice[]>;
  /** Idempotently records and settles a verified inbound prepaid transfer webhook. */
  settlePrepaidTransfer(transfer: BillingPrepaidTransfer): Promise<RecordPrepaidTransferResult>;
  /** What the phone step must load so this trial's device can be recognized. */
  trialDeviceCheck(actor: Actor): Promise<{ script: string | null }>;
  /** Sends a one-time phone verification code to unlock a cardless free trial. */
  requestTrialCode(
    actor: Actor,
    phone: string,
    browser?: TrialBrowser,
    deviceEvent?: string,
  ): Promise<{ ok: true; expiresInSeconds: number; resendAfterSeconds: number }>;
  /** Verifies a one-time phone code and grants the cardless free trial. */
  verifyTrialCode(
    actor: Actor,
    input: { phone: string; code: string; deviceEvent?: string },
    browser?: TrialBrowser,
  ): Promise<BillingStatus>;
}

export interface PrepaidBillingHandlers extends PrepaidBillingMethods {
  invoiceOrganization(actor: Actor): Promise<{ organizationId: string; isOwner: boolean }>;
  createPrepaidOrderForOrganization(
    actor: Actor,
    organizationId: string,
    tier: ByokTier,
    interval: ByokInterval,
  ): Promise<BillingOrder>;
}

function orderTier(value: string): ByokTier {
  return ByokTierSchema.catch("standard").parse(value);
}

function orderInterval(value: string): ByokInterval {
  return value === "year" ? "year" : "month";
}

function tierName(tier: ByokTier) {
  if (prepaidConfig() && (tier === "standard" || tier === "pro"))
    return tier === "pro" ? "Pro" : "Standard";
  return BYOK_TIERS[tier].name;
}

/** What a top-up shows where a plan shows its name. */
function topUpTerms(order: DbBillingOrder) {
  return order.credits === null
    ? {}
    : { credits: order.credits, tierName: `${order.credits.toLocaleString("vi-VN")} credits` };
}

function orderChange(order: DbBillingOrder, account: BillingAccount | null, now: Date) {
  // A top-up leaves the plan alone and is priced on its own.
  return order.credits === null
    ? prepaidPlanChange(runningPrepaidPlan(account, now), {
        tier: orderTier(order.tier),
        interval: orderInterval(order.interval),
      })
    : "renew";
}

function needsRepricing(order: DbBillingOrder, now: Date) {
  return (
    order.creditMinor > 0 ||
    Boolean(order.campaign) ||
    (order.vatRatePercent !== null && order.expiresAt <= now)
  );
}

function toInvoiceDto(
  order: DbBillingOrder & { invoiceAmount: number; refunded: boolean },
  now: Date,
): BillingInvoice {
  const tier = orderTier(order.tier);
  const interval = orderInterval(order.interval);
  return {
    id: order.id,
    code: order.orderCode,
    tier,
    tierName: tierName(tier),
    ...topUpTerms(order),
    interval,
    amount: order.invoiceAmount,
    receivedAmount: order.receivedMinor,
    currency: order.currency,
    status: effectiveOrderStatus(order, now),
    ...(order.refunded && { refunded: true }),
    createdAt: order.createdAt.toISOString(),
    paidAt: order.paidAt?.toISOString() ?? null,
    periodStartsAt: order.periodStartsAt?.toISOString() ?? null,
    periodEndsAt: order.periodEndsAt?.toISOString() ?? null,
  };
}

/** What the phone-verified cardless free trial uses. */
export type PhoneTrialDeps = {
  /** Sends the one-time code; without it there is no phone trial. */
  phoneVerification?: PhoneVerificationSender;
  phoneVerificationDailyLimit?: number;
  phoneVerificationIpHourlyLimit?: number;
  phoneVerificationIpDailyLimit?: number;
  phoneVerificationBudgetAlert?: (windowStart: string) => Promise<void>;
  onCloudOperationsChanged?: () => Promise<void>;
  /** Recognizes the physical device behind a trial. */
  trialDevice?: TrialDeviceCheck;
};

export function createPrepaidBilling(
  deps: PhoneTrialDeps & {
    prisma: PrismaClient;
    provider: BillingProvider;
    realtime?: RealtimeFanout;
    analytics?: ProductAnalytics;
    onCreditsAdded?: (organizationId: string) => Promise<void> | void;
    scheduleLifecycleEmail?: ScheduleLifecycleEmail;
    accountingNotices?: AccountingNotices;
    jobs?: Pick<JobPublisher, "enqueueIn">;
    prepaid: boolean;
    loadByokCatalog: () => Promise<BillingByokCatalog | null>;
    organization: (actor: Actor) => Promise<{ organizationId: string; isOwner: boolean }>;
    managedOrganization: (actor: Actor) => Promise<{ organizationId: string; isOwner: boolean }>;
    organizationBeingDeleted: (organizationId: string) => Promise<boolean>;
    billingAccountFor: (actor: Actor, organizationId: string) => Promise<BillingAccount>;
    ownerUserId: (organizationId: string) => Promise<string | undefined>;
    trialDays: (organizationId: string) => Promise<number>;
    rewardTrialReferral: ReturnType<typeof createReferrals>["rewardTrial"];
    readStatus: (actor: Actor) => Promise<BillingStatus>;
  },
): PrepaidBillingHandlers {
  const { prisma, provider, prepaid } = deps;

  async function scheduleTrialEnd(
    tx: Prisma.TransactionClient,
    organizationId: string,
    endsAt: Date,
  ) {
    await deps.jobs?.enqueueIn(
      tx,
      lifecycleEmailJob(
        { kind: "plan-expiry", organizationId, trialEndsAt: endsAt.toISOString(), day: 0 },
        endsAt,
      ),
    );
  }

  async function invoiceOrganization(actor: Actor) {
    const org = await deps.organization(actor);
    if (org.isOwner) return deps.managedOrganization(actor);
    const member = await prisma.member.findUnique({
      where: {
        organizationId_userId: { organizationId: org.organizationId, userId: actor.userId },
      },
      select: { role: true },
    });
    if (!member || organizationRole(member.role) !== "admin") {
      throw new ClientError(
        "FORBIDDEN",
        "Chỉ chủ sở hữu và quản trị viên được xem thông tin thanh toán.",
      );
    }
    return org;
  }

  async function toOrderDto(order: DbBillingOrder): Promise<BillingOrder> {
    const tier = orderTier(order.tier);
    const interval = orderInterval(order.interval);
    const now = new Date();
    const status = effectiveOrderStatus(order, now);
    let { amountMinor, creditMinor, campaign, vatRatePercent } = order;
    // What paying now would do, against the plan running now; settlement decides it again.
    let startsAt: string | null = null;
    let endsTrial = false;
    if (status !== "paid") {
      const account = await billingAccountForOrganization(prisma, order.organizationId);
      const change = orderChange(order, account, now);
      if (status !== "expired" && needsRepricing(order, now)) {
        const priceOrder = createPrepaidOrderPricer(prisma, order.organizationId, now);
        ({ amountMinor, creditMinor, campaign, vatRatePercent } = await runAsSystem(
          "read outstanding order balance",
          () => priceOrder(order, change),
        ));
      }
      if (order.credits === null && change !== "start" && change !== "upgrade")
        startsAt = account?.currentPeriodEndsAt?.toISOString() ?? null;
      endsTrial =
        change === "start" &&
        account?.status === "trialing" &&
        Boolean(account.trialEndsAt && account.trialEndsAt > now);
    }
    let qrUrl = order.qrImageUrl ?? "";
    let bankCode = order.bankCode ?? "";
    let bankName = order.bankName ?? "";
    let accountNumber = order.accountNumber ?? "";
    let accountHolder = order.accountHolder ?? "";
    let transferContent = order.transferContent ?? order.orderCode;
    const payable = status === "pending" || status === "underpaid";
    const supportUrl = status === "paid" ? undefined : prepaidConfig()?.supportUrl;
    if (provider.createPrepaidPayment && (payable || !qrUrl)) {
      const remainingMinor =
        status === "underpaid" ? Math.max(1, amountMinor - order.receivedMinor) : amountMinor;
      const instruction = await provider.createPrepaidPayment({
        orderId: order.id,
        orderCode: order.orderCode,
        tier,
        interval,
        amountMinor: remainingMinor,
        currency: order.currency,
      });
      if (payable && !matchesPrepaidOrder(order, instruction, provider.prepaidOrderCodePrefix)) {
        throw new ClientError(
          "CONFLICT",
          "Thông tin thanh toán đã thay đổi. Đừng chuyển tiền cho đơn này. Vui lòng liên hệ hỗ trợ để kiểm tra.",
        );
      }
      qrUrl = instruction.qrImageUrl;
      bankCode = instruction.bankCode;
      bankName = instruction.bankName;
      accountNumber = instruction.accountNumber;
      accountHolder = instruction.accountHolder;
      transferContent = instruction.transferContent;
    }
    return {
      id: order.id,
      code: order.orderCode,
      tier,
      tierName: tierName(tier),
      ...topUpTerms(order),
      interval,
      amount: amountMinor,
      vatRatePercent: vatRatePercent ?? undefined,
      foundingMonths: campaign ? (order.foundingMonths ?? undefined) : undefined,
      receivedAmount: order.receivedMinor,
      currency: order.currency,
      status,
      ...(creditMinor > 0 ? { credit: creditMinor } : {}),
      ...(startsAt ? { startsAt } : {}),
      ...(endsTrial ? { endsTrial: true } : {}),
      expiresAt: order.expiresAt.toISOString(),
      ...(payable
        ? { refreshAfterMs: Math.max(0, order.expiresAt.getTime() - now.getTime()) }
        : {}),
      paidAt: order.paidAt?.toISOString() ?? null,
      periodStartsAt: order.periodStartsAt?.toISOString() ?? null,
      periodEndsAt: order.periodEndsAt?.toISOString() ?? null,
      createdAt: order.createdAt.toISOString(),
      ...(supportUrl && { supportUrl }),
      payment: {
        bankCode,
        bankName,
        accountNumber,
        accountHolder,
        transferContent,
        qrUrl,
      },
    };
  }

  async function createPrepaidOrderForOrganization(
    actor: Actor,
    organizationId: string,
    tier: ByokTier,
    interval: ByokInterval,
  ): Promise<BillingOrder> {
    if (!prepaid || !provider.createPrepaidPayment) {
      throw new ClientError("NOT_FOUND", "Prepaid billing is not enabled");
    }
    const providerCatalog = await deps.loadByokCatalog();
    if (!providerCatalog)
      throw new ClientError("NOT_FOUND", "Chưa có bảng giá thanh toán cho gói này.");
    const created = await withCheckoutLease(prisma, organizationId, async () => {
      if (await deps.organizationBeingDeleted(organizationId)) {
        throw new ClientError("CONFLICT", "Organization is being deleted");
      }
      const account = await deps.billingAccountFor(actor, organizationId);
      const { now, change, creditMinor } = await quotePrepaidPlan(prisma, organizationId, {
        tier,
        interval,
      });
      const pricing = await prepaidPricing(prisma, organizationId, providerCatalog, now);
      const { config } = pricing;
      const catalog = pricing.catalog ?? providerCatalog;
      const amountMinor = catalogTierPrice(tier, interval, catalog);
      const plan = prepaidTierTerms(tier);
      if (!plan || amountMinor === null || !Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
        throw new ClientError("NOT_FOUND", "Plan option is unavailable");
      }
      const orderCurrency = catalog.currency;
      // Against the last plan, running or lapsed: a larger one leaves its members behind, while
      // paying again for the same one stays open however many people it already has.
      const lastLimit = prepaidTierTerms(account?.byokTier ?? "standard")?.memberLimit ?? 0;
      if (plan.memberLimit < lastLimit) {
        const excess = (await organizationSeatCount(prisma, organizationId)) - plan.memberLimit;
        if (excess > 0)
          throw new ClientError(
            "CONFLICT",
            `Cần bớt ${excess} người trước khi chuyển sang gói ${plan.name}.`,
            PLAN_MEMBER_LIMIT,
          );
      }
      // A plan that starts later switches by a queued job; a renewal keeps the same plan.
      if ((change === "downgrade" || change === "after_current") && !deps.jobs) {
        throw new ClientError("CONFLICT", "Plan changes are not available on this server");
      }
      if (creditMinor >= amountMinor) {
        throw new ClientError(
          "CONFLICT",
          "Your current plan is worth more than this one. Choose a yearly plan or switch when it ends.",
          PREPAID_PLAN_WORTH_MORE,
        );
      }
      const listAmountMinor =
        interval === "month" && (tier === "pro" || tier === "standard")
          ? pricing.cloudPricing?.listMonthlyVnd[tier]
          : undefined;
      const campaign =
        listAmountMinor && amountMinor < listAmountMinor ? config?.founding : undefined;
      const { expiresBy } = pricing;
      const input: Parameters<typeof createPrepaidOrder>[1] = {
        ...(campaign && {
          campaign: campaign.id,
          foundingMonths: campaign.months,
          listAmountMinor,
          expiresBy,
        }),
        vatRatePercent: pricing.cloudPricing?.vatRatePercent,
        organizationId,
        createdByUserId: actor.userId,
        tier,
        interval,
        amountMinor: amountMinor - creditMinor,
        creditMinor,
        now,
        currency: orderCurrency,
        ...(provider.prepaidOrderCodePrefix ? { prefix: provider.prepaidOrderCodePrefix } : {}),
        buildInstruction: ({ orderId, orderCode }) =>
          provider.createPrepaidPayment!({
            orderId,
            orderCode,
            tier,
            interval,
            amountMinor: amountMinor - creditMinor,
            currency: orderCurrency,
          }),
      };
      if (!campaign) return createPrepaidOrder(prisma, input);
      return prisma.$transaction((tx) =>
        runAsSystemInTransaction(tx, "reserve founding price", async () => {
          await advisoryLock(tx, prepaidCampaignLock(campaign.id));
          const checkedAt = new Date();
          if (
            !expiresBy ||
            expiresBy <= checkedAt ||
            !(await hasFoundingPlace(tx, organizationId, campaign, checkedAt))
          ) {
            throw new ClientError("CONFLICT", "Ưu đãi đã kết thúc. Vui lòng xem lại bảng giá.");
          }
          // Reserve each discounted month once, even when several QR codes span a tax change.
          const reservations = await tx.billingOrder.findMany({
            where: {
              organizationId,
              campaign: campaign.id,
              OR: [
                { status: "paid" },
                { status: { in: ["pending", "underpaid"] }, expiresAt: { gt: checkedAt } },
              ],
            },
            take: campaign.months,
          });
          if (reservations.length >= campaign.months) {
            const pending = reservations.find(
              (order) =>
                order.status !== "paid" &&
                order.tier === tier &&
                order.interval === interval &&
                order.transferContent,
            );
            if (pending) return pending;
            throw new ClientError(
              "CONFLICT",
              "Đã hết lượt ưu đãi cho gói này. Vui lòng xem lại đơn thanh toán.",
            );
          }
          return createPrepaidOrder(tx, input);
        }),
      );
    });
    deps.analytics?.capture(actor.userId, {
      name: "checkout_opened",
      plan: "own_key",
      tier,
      interval,
      amountCents: created.amountMinor + created.creditMinor,
    });
    return toOrderDto(created);
  }

  return {
    invoiceOrganization,
    createPrepaidOrderForOrganization,

    async demoQuote(actor, input) {
      const { organizationId } = await invoiceOrganization(actor);
      if (!prepaid) throw new ClientError("BAD_REQUEST", "Thanh toán trả trước chưa bật.");
      return demoQuote(prisma, organizationId, input);
    },
    async createDemoOrder(actor, { expectedTotalVnd, ...input }) {
      const { organizationId } = await invoiceOrganization(actor);
      if (!prepaid) throw new ClientError("BAD_REQUEST", "Thanh toán trả trước chưa bật.");
      return createDemoOrder(prisma, organizationId, input, expectedTotalVnd);
    },
    async createOrder(actor, input) {
      const { organizationId } = await invoiceOrganization(actor);
      const order = await createPrepaidOrderForOrganization(
        actor,
        organizationId,
        input.tier,
        input.interval,
      );
      void deps.onCloudOperationsChanged?.();
      return { ...order, ...(await readOrderInvoice(prisma, organizationId, order.id)) };
    },

    async createTopUpOrder(actor, credits) {
      const { organizationId } = await invoiceOrganization(actor);
      const config = prepaid ? prepaidConfig() : undefined;
      const topUp = config?.credits?.topUp;
      const catalog = await deps.loadByokCatalog();
      if (!topUp || !config?.creditCents || !provider.createPrepaidPayment || !catalog)
        throw new ClientError("NOT_FOUND", "Chưa mở bán thêm credits.");
      if (!validTopUp(topUp, credits))
        throw new ClientError("BAD_REQUEST", "Số credits không hợp lệ.");
      const order = await withCheckoutLease(prisma, organizationId, async () => {
        if (await deps.organizationBeingDeleted(organizationId))
          throw new ClientError("CONFLICT", "Organization is being deleted");
        const account = await deps.billingAccountFor(actor, organizationId);
        const now = new Date();
        // Credits are spent only while a plan or trial runs, so nobody pays for ones they cannot use.
        if (!hasBillingAccess(effectiveBillingStatus(account, now)))
          throw new ClientError(
            "CONFLICT",
            "Hãy chọn gói trước khi nạp thêm credits.",
            TOP_UP_PLAN_REQUIRED,
          );
        const vatRatePercent = prepaidVatRate(config, now);
        const amountMinor = prepaidTotal(credits * topUp.vndPerCredit, vatRatePercent);
        const plan = { tier: "standard", interval: "month" } as const;
        return createPrepaidOrder(prisma, {
          organizationId,
          createdByUserId: actor.userId,
          ...plan,
          credits,
          amountMinor,
          vatRatePercent,
          currency: catalog.currency,
          now,
          ...(provider.prepaidOrderCodePrefix ? { prefix: provider.prepaidOrderCodePrefix } : {}),
          buildInstruction: ({ orderId, orderCode }) =>
            provider.createPrepaidPayment!({
              orderId,
              orderCode,
              ...plan,
              amountMinor,
              currency: catalog.currency,
            }),
        });
      });
      return {
        ...(await toOrderDto(order)),
        ...(await readOrderInvoice(prisma, organizationId, order.id)),
      };
    },

    async requestCompanyInvoice(actor, { orderId, details }) {
      const { organizationId } = await invoiceOrganization(actor);
      if (!prepaid) throw new ClientError("NOT_FOUND", "Thanh toán trả trước chưa bật.");
      const key = await saveInvoiceDetails(
        prisma,
        organizationId,
        orderId,
        details,
        deps.accountingNotices?.queue,
      );
      deps.accountingNotices?.kick(key);
      await publishOrganizationChange(prisma, deps.realtime, organizationId);
      void deps.onCloudOperationsChanged?.();
      return { ok: true };
    },

    async eraseInvoiceDetails(actor) {
      const { organizationId } = await invoiceOrganization(actor);
      if (!prepaid) throw new ClientError("NOT_FOUND", "Thanh toán trả trước chưa bật.");
      await eraseSavedInvoiceDetails(prisma, organizationId);
      await publishOrganizationChange(prisma, deps.realtime, organizationId);
      return { ok: true };
    },

    async getOrder(actor, orderId) {
      if (!prepaid || !provider.createPrepaidPayment) {
        throw new ClientError("NOT_FOUND", "Prepaid billing is not enabled");
      }
      const { organizationId } = await invoiceOrganization(actor);
      const order = await findPrepaidOrderForOrganization(prisma, { organizationId, orderId });
      if (!order) throw new ClientError("NOT_FOUND", "Order not found");
      const overpaidAmount = order.payments.reduce(
        (sum, { amountMinor, refunds }) =>
          sum + amountMinor - refunds.reduce((back, { amountVnd }) => back + amountVnd, 0),
        0,
      );
      return {
        ...(await toOrderDto(order)),
        ...(await readOrderInvoice(prisma, organizationId, orderId)),
        ...(order.status === "paid" &&
        order.credits !== null &&
        order.receivedMinor > order.amountMinor
          ? {
              extraCredits:
                prepaidTopUpCredits(order.receivedMinor, order.credits, order.amountMinor) -
                order.credits,
            }
          : {}),
        ...(order.refunded
          ? {
              refunded: true,
              refundedPeriodContinues:
                !order.supersededAt && !!order.periodEndsAt && order.periodEndsAt > new Date(),
            }
          : order.supersededAt
            ? { appliedToUpgrade: true }
            : {}),
        // The extra money is returned by hand, so say where to send the receipt.
        ...(overpaidAmount ? { overpaidAmount, supportUrl: prepaidConfig()?.supportUrl } : {}),
        ...(order.status !== "paid" && order.heldMinor > 0 ? { heldAmount: order.heldMinor } : {}),
      };
    },

    async listInvoices(actor) {
      const { organizationId } = await invoiceOrganization(actor);
      const orders = await listPrepaidOrdersForOrganization(prisma, organizationId);
      const now = new Date();
      const priceOrder = createPrepaidOrderPricer(prisma, organizationId, now);
      let account: Promise<BillingAccount | null> | undefined;
      return Promise.all(
        orders.map(async (order) => {
          const invoice = toInvoiceDto(order, now);
          if (
            needsRepricing(order, now) &&
            (invoice.status === "pending" || invoice.status === "underpaid")
          ) {
            account ??= billingAccountForOrganization(prisma, organizationId);
            const change = orderChange(order, await account, now);
            const { amountMinor } = await runAsSystem("read outstanding invoice balance", () =>
              priceOrder(order, change),
            );
            invoice.amount = amountMinor;
          }
          return invoice;
        }),
      );
    },

    async settlePrepaidTransfer(transfer) {
      const result = await settleIncomingTransfer(deps, transfer);
      if (result.orderId) void deps.onCloudOperationsChanged?.();
      // Money arrived that no order took in full: an operator reconciles it from the list.
      if (result.outcome === "unmatched" || result.outcome === "duplicate_order") {
        getLogger().warn("prepaid transfer needs reconciliation", {
          "billing.outcome": result.outcome,
          "billing.event_id": transfer.providerEventId,
          "billing.amount": transfer.amountMinor,
          "billing.order_id": result.orderId ?? undefined,
        });
      }
      if (result.outcome === "applied") {
        if (deps.analytics) {
          await bestEffort(
            "prepaid payment analytics",
            (async () => {
              const [owner, billing] = await Promise.all([
                deps.ownerUserId(result.organizationId),
                billingAccountForOrganization(prisma, result.organizationId),
              ]);
              if (owner && billing) {
                deps.analytics!.capture(
                  owner,
                  {
                    name: "subscription_started",
                    billingCustomerId: billing.customerId,
                    plan: "own_key",
                    tier: result.tier,
                    interval: result.interval,
                    amountCents: result.amountMinor,
                    trial: false,
                  },
                  { id: result.orderId, at: result.periodStartsAt },
                );
              }
            })(),
          );
        }
      }
      return result;
    },

    async trialDeviceCheck(actor) {
      const script = prepaid && deps.phoneVerification && deps.trialDevice?.script();
      if (!script) return { script: null };
      const { organizationId, isOwner } = await deps.organization(actor);
      if (!isOwner) return { script: null };
      const [account, hadTrial] = await Promise.all([
        billingAccountForOrganization(prisma, organizationId),
        organizationOwnerHadTrial(prisma, organizationId, "byok"),
      ]);
      const eligible =
        !hadTrial && !account?.subscribedAt && !hasBillingAccess(effectiveBillingStatus(account));
      return { script: eligible ? script : null };
    },

    async requestTrialCode(actor, phone, browser, deviceEvent) {
      if (!prepaid || !deps.phoneVerification) {
        throw new ClientError("NOT_FOUND", "Phone verification is not enabled");
      }
      const { organizationId } = await deps.managedOrganization(actor);
      if (await deps.organizationBeingDeleted(organizationId))
        throw new ClientError("CONFLICT", "Không thể mở gói dùng thử.", TRIAL_START_UNAVAILABLE);
      const user = await prisma.user.findUnique({
        where: { id: actor.userId },
        select: { locale: true },
      });
      const networkKey = throttleKey(securityRequestCaller()?.ip);
      if (deps.phoneVerificationIpHourlyLimit !== undefined) {
        const { retryAfterSeconds } = await reserveRateLimit(prisma, {
          scope: "phone-trial",
          subject: networkKey,
          maxRequests: deps.phoneVerificationIpHourlyLimit,
          windowMs: 60 * 60_000,
        });
        if (retryAfterSeconds) throw new RetryAfterError(retryAfterSeconds);
      }
      // Before the paid message and outside any lock.
      const recognized = await deps.trialDevice?.recognize(actor.userId, deviceEvent);
      const start = trialStart(browser, recognized);
      const issued = await issuePhoneVerificationChallenge(prisma, {
        dailyLimit: deps.phoneVerificationDailyLimit,
        networkDailyLimit:
          deps.phoneVerificationIpDailyLimit === undefined
            ? undefined
            : { key: networkKey, maxRequests: deps.phoneVerificationIpDailyLimit },
        alertOnDailyBudget: Boolean(deps.phoneVerificationBudgetAlert),
        userId: actor.userId,
        organizationId,
        rawPhone: phone,
        start,
      });
      if (!issued.ok) {
        switch (issued.reason) {
          case "trial_limited":
            throw trialLimitRefusal(issued.reference);
          case "trial_unavailable":
            throw new ClientError(
              "CONFLICT",
              "Không thể mở gói dùng thử.",
              TRIAL_START_UNAVAILABLE,
            );
          case "network_daily_limit":
            throw new ClientError(
              "TOO_MANY_REQUESTS",
              "Mạng này đã hết lượt gửi mã hôm nay. Hãy thử vào ngày mai hoặc dùng mạng khác.",
              "PHONE_NETWORK_DAILY_LIMIT",
            );
          case "daily_limit":
            throw new ClientError(
              "TOO_MANY_REQUESTS",
              "Hệ thống tạm hết lượt gửi mã hôm nay, thử lại sau",
              "PHONE_DAILY_LIMIT",
            );
          case "invalid_phone":
            throw new ClientError(
              "BAD_REQUEST",
              "Số điện thoại không hợp lệ.",
              "PHONE_NUMBER_INVALID",
            );
          case "too_many_checks":
          case "cooldown":
          case "phone_rate_limited":
          case "account_rate_limited":
            throw new RetryAfterError(issued.retryAfterSeconds);
        }
      }
      start?.markDevice();
      if (issued.dailyLimitReached) getLogger().warn("Daily phone verification limit reached");
      if (issued.dailyBudgetAlertDay && deps.phoneVerificationBudgetAlert) {
        void bestEffort(
          "email server admins about the phone verification budget",
          deps.phoneVerificationBudgetAlert(issued.dailyBudgetAlertDay),
        );
      }
      try {
        await deps.phoneVerification.send({
          phoneNumber: issued.phoneNumber,
          trackingId: issued.challengeId,
          code: issued.code,
          expiresInMinutes: issued.expiresInMinutes,
          locale: user?.locale ?? "vi",
        });
      } catch (error) {
        await bestEffort(
          "discard failed phone verification challenge",
          discardPhoneVerificationChallenge(prisma, issued.challengeId),
        );
        if (error instanceof ClientError && error.kind === "BAD_REQUEST") throw error;
        getLogger().error("phone verification delivery failed", error);
        throw new ClientError(
          "SERVICE_UNAVAILABLE",
          "Gửi mã thất bại. Vui lòng thử lại.",
          "PHONE_DELIVERY_UNAVAILABLE",
        );
      }
      void deps.onCloudOperationsChanged?.();
      return {
        ok: true as const,
        expiresInSeconds: Math.round(PHONE_CODE_TTL_MS / 1000),
        resendAfterSeconds: Math.round(PHONE_CODE_RESEND_COOLDOWN_MS / 1000),
      };
    },

    async verifyTrialCode(actor, input, browser) {
      if (!prepaid || !deps.phoneVerification) {
        throw new ClientError("NOT_FOUND", "Phone verification is not enabled");
      }
      const { organizationId } = await deps.managedOrganization(actor);
      const recognized = await deps.trialDevice?.recognize(actor.userId, input.deviceEvent);
      const start = trialStart(browser, recognized);
      const [days, catalog] = await Promise.all([
        deps.trialDays(organizationId),
        deps.loadByokCatalog(),
      ]);
      const standardMonthlyAmount =
        prepaidConfig()?.standard.monthlyVnd ??
        (catalog && catalogTierPrice("standard", "month", catalog));
      if (standardMonthlyAmount === null) {
        throw new ClientError("NOT_FOUND", "Gói dùng thử hiện chưa khả dụng.");
      }
      const result = await withCheckoutLease(prisma, organizationId, async () => {
        if (await deps.organizationBeingDeleted(organizationId)) {
          throw new ClientError("CONFLICT", "Organization is being deleted");
        }
        return verifyPhoneAndGrantTrial(prisma, {
          userId: actor.userId,
          organizationId,
          rawPhone: input.phone,
          start,
          code: input.code,
          trialDays: days,
          standardMonthlyAmount,
          scheduleEnd: (tx, endsAt) => scheduleTrialEnd(tx, organizationId, endsAt),
          onTrialStarted: (tx, now, networkKey) =>
            deps.rewardTrialReferral(
              tx,
              organizationId,
              actor.userId,
              now,
              (inviterId, endsAt) => scheduleTrialEnd(tx, inviterId, endsAt),
              networkKey,
            ),
        });
      });
      if (!result.ok) {
        switch (result.reason) {
          case "trial_limited":
            throw trialLimitRefusal(result.reference);
          case "invalid_phone":
            throw new ClientError("BAD_REQUEST", "Số điện thoại không hợp lệ.");
          case "challenge_missing":
            throw new ClientError("BAD_REQUEST", "Hãy yêu cầu mã xác minh mới.");
          case "challenge_expired":
            throw new ClientError("BAD_REQUEST", "Mã đã hết hạn. Hãy yêu cầu mã mới.");
          case "too_many_checks":
            throw new RetryAfterError(
              result.retryAfterSeconds,
              result.remainingChecks === undefined
                ? undefined
                : { remainingChecks: result.remainingChecks },
            );
          case "invalid_code":
            throw new ClientError("BAD_REQUEST", "Mã xác minh không đúng.", PHONE_CODE_INVALID, {
              details: { remainingChecks: result.remainingChecks },
            });
          case "trial_unavailable":
            throw new ClientError(
              "CONFLICT",
              "Không thể mở gói dùng thử.",
              TRIAL_START_UNAVAILABLE,
            );
        }
      }
      if (result.deviceMarked) start?.markDevice();
      void deps.onCloudOperationsChanged?.();
      await publishOrganizationChange(prisma, deps.realtime, organizationId);
      if (result.referrer) {
        await publishOrganizationChange(prisma, deps.realtime, result.referrer.organizationId);
      }
      for (const trial of [
        { organizationId, trialEndsAt: result.trialEndsAt as Date | undefined },
        ...(result.referrer ? [result.referrer] : []),
      ]) {
        // An inviter on a paid plan was given credits, not days.
        if (!trial.trialEndsAt) continue;
        await schedulePlanExpiryReminder(
          { schedule: deps.scheduleLifecycleEmail, ownerUserId: deps.ownerUserId },
          trial.organizationId,
          { expiresAt: trial.trialEndsAt, tierName: tierName("standard") },
        );
      }
      if (deps.analytics) {
        const analytics = deps.analytics;
        await bestEffort(
          "prepaid trial analytics",
          billingAccountForOrganization(prisma, organizationId).then((billing) => {
            if (!billing) return;
            analytics.capture(actor.userId, {
              name: "subscription_started",
              billingCustomerId: billing.customerId,
              plan: "own_key",
              tier: "standard",
              interval: "month",
              amountCents: standardMonthlyAmount,
              trial: true,
            });
          }),
        );
      }
      return deps.readStatus(actor);
    },
  };
}
