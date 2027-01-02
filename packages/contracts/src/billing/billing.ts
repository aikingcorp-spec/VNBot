import * as z from "zod";
import type { BotShareSnapshot } from "../bots/enterprise/bot-share.js";
import type { ComputerSize, DevSandboxSize, PaidComputerSize } from "../computers/computer.js";
import { PaidComputerSizeSchema } from "../computers/computer.js";
import { pricingShowcaseSchema } from "./enterprise/commerce.js";
import { SavedInvoiceDetailsSchema } from "./enterprise/invoice-details.js";

export const MODEL_CREDIT_AMOUNTS = [2000, 3000, 5000, 10000, 20000] as const;
/** Amounts no longer offered that existing purchases and subscriptions may still carry. */
export const RETIRED_MODEL_CREDIT_AMOUNTS = [1000, 50000] as const;

/** How many times the smallest plan's usage an amount buys, e.g. 2.5 for $50. */
export function planUsageMultiple(amountCents: number): number {
  return amountCents / MODEL_CREDIT_AMOUNTS[0];
}

/**
 * The allowance rate for historical runs and providers that cannot confirm their machine size.
 */
export const SANDBOX_HOURLY_COST_MICROS = 200_000;
export const SANDBOX_SIZE_HOURLY_COST_MICROS = {
  standard: 50_000,
  large: 100_000,
  xlarge: SANDBOX_HOURLY_COST_MICROS,
} satisfies Record<PaidComputerSize, number>;

/** How quickly a size uses the computer allowance relative to Standard. */
export function computerSizeUsageRate(size: ComputerSize): number {
  if (size === "small") return 0;
  return SANDBOX_SIZE_HOURLY_COST_MICROS[size] / SANDBOX_SIZE_HOURLY_COST_MICROS.standard;
}

export function computerSizesUpTo(max: PaidComputerSize): ComputerSize[] {
  return PaidComputerSizeSchema.options.slice(0, PaidComputerSizeSchema.options.indexOf(max) + 1);
}

export function devSandboxSizesUpTo(max: ComputerSize): DevSandboxSize[] {
  return max === "small" ? ["small"] : ["small", ...computerSizesUpTo(max)];
}
/** What a trial may spend on computers, in cents; ending the trial early starts the full allowance. */
export const PREPAID_TRIAL_COMPUTER_CENTS = 18;
export const TRIAL_SANDBOX_ALLOWANCE_CENTS = 300;
/** The share of a monthly credit plan an organization may also spend on computers. */
export const CREDITS_SANDBOX_ALLOWANCE_PERCENT = 20;
/** The share of a plan's monthly price an organization may spend on included speech. */
export const SPEECH_ALLOWANCE_PERCENT = 20;
/** What a paid plan may spend each month on hosted image and video generation, in cents. */
export const MEDIA_ALLOWANCE_CENTS = 100;

/**
 * Prepaid plans show computer use in credits, derived from the cent ledger and never stored.
 * `creditCents` is the cents behind one credit. Unrounded, for rates.
 */
export function creditsFromMicros(micros: number, creditCents: number): number {
  return micros / computerCreditMicros(creditCents);
}

export function computerCreditMicros(creditCents: number): number {
  return Math.round(creditCents * 10_000);
}

/** Credits in an amount of the ledger, rounded down so no more is shown than is there. */
export function wholeCredits(micros: number, creditCents: number): number {
  // The ledger counts whole micros; rounding first keeps float error from costing a credit.
  return Math.floor(Math.max(0, creditsFromMicros(Math.round(micros), creditCents)));
}

/** What is left of an allowance and what there was, in credits. Gifted and bought ones count too. */
export function creditBalance(
  allowance: { limitMicros: number; usedMicros: number },
  creditCents: number,
) {
  return {
    left: wholeCredits(allowance.limitMicros - allowance.usedMicros, creditCents),
    total: wholeCredits(allowance.limitMicros, creditCents),
  };
}

/** Every credit left to spend, whichever balance it is in. */
export function spendableCredits(credits: {
  left: number;
  gift?: { left: number };
  bought?: { left: number };
  spendable?: number;
}) {
  if (credits.spendable !== undefined) return credits.spendable;
  return credits.left + (credits.gift?.left ?? 0) + (credits.bought?.left ?? 0);
}

/** The plan's own credits, and what lies beyond them. The plan's go first, then gifts. */
export function creditBalances(
  allowance: {
    limitMicros: number;
    usedMicros: number;
    wallet?: {
      planMicros: number;
      planLeftMicros: number;
      giftMicros: number;
      boughtMicros: number;
      giftExpiresAt: Date | null;
    };
  },
  creditCents: number,
): {
  left: number;
  total: number;
  gift?: { left: number; expiresAt?: string };
  bought?: { left: number };
  spendable?: number;
} {
  const { wallet } = allowance;
  if (!wallet) return creditBalance(allowance, creditCents);
  const gift = wholeCredits(wallet.giftMicros, creditCents);
  const bought = wholeCredits(wallet.boughtMicros, creditCents);
  const left = wholeCredits(wallet.planLeftMicros, creditCents);
  const spendable = wholeCredits(allowance.limitMicros - allowance.usedMicros, creditCents);
  return {
    left,
    total: wholeCredits(wallet.planMicros, creditCents),
    ...(gift > 0 && {
      gift: {
        left: gift,
        ...(wallet.giftExpiresAt && { expiresAt: wallet.giftExpiresAt.toISOString() }),
      },
    }),
    ...(bought > 0 && { bought: { left: bought } }),
    ...(spendable > left + gift + bought && { spendable }),
  };
}

/** Computer hours an allowance in cents buys. */
export function sandboxAllowanceHours(
  allowanceCents: number,
  hourMicros = SANDBOX_HOURLY_COST_MICROS,
): number {
  return (allowanceCents * 10_000) / hourMicros;
}

export const ByokTierSchema = z.enum(["standard", "pro", "max", "ultra"]);
export type ByokTier = z.infer<typeof ByokTierSchema>;

export interface ByokTierTerms {
  storageLimitBytes: number | null;
  name: string;
  /** Monthly price in cents; `null` on Standard makes the own-model plan free, and hides any other tier. */
  monthlyPriceCents: number | null;
  /** Yearly price in cents; `null` offers the tier monthly only. */
  annualPriceCents: number | null;
  /** What the organization may spend on computers each month, in cents. */
  computerAllowanceCents: number;
  computerSize: PaidComputerSize;
}

/**
 * The currency `BYOK_TIERS` prices are in, each amount in its smallest unit (cents for USD,
 * đồng for VND). A deployment that bills in another currency changes it with the prices.
 */
export const PLAN_CURRENCY = "usd";

/**
 * The own-model plan's tiers, in order. Standard is the plan new organizations start on; the
 * others add computer hours and may offer bigger computers.
 */
export const BYOK_TIERS: Record<ByokTier, ByokTierTerms> = {
  standard: {
    storageLimitBytes: 10_000_000_000,
    name: "Standard",
    monthlyPriceCents: 1500,
    annualPriceCents: 14400,
    computerAllowanceCents: 500,
    computerSize: "standard",
  },
  pro: {
    storageLimitBytes: 30_000_000_000,
    name: "Pro",
    monthlyPriceCents: 4900,
    annualPriceCents: 46800,
    computerAllowanceCents: 2000,
    computerSize: "large",
  },
  max: {
    storageLimitBytes: null,
    name: "Max",
    monthlyPriceCents: 9900,
    annualPriceCents: 94800,
    computerAllowanceCents: 4000,
    computerSize: "xlarge",
  },
  ultra: {
    storageLimitBytes: null,
    name: "Ultra",
    monthlyPriceCents: 19900,
    annualPriceCents: 190800,
    computerAllowanceCents: 12000,
    computerSize: "xlarge",
  },
};

/** Prepaid plans share the existing tier ids and storage and size entitlements. */
export const PREPAID_TIERS = {
  standard: { ...BYOK_TIERS.standard, memberLimit: 5 },
  pro: { ...BYOK_TIERS.pro, memberLimit: 20, computerAllowanceCents: 1500 },
};
export function prepaidTierTerms(tier: string | null | undefined) {
  return tier === "standard" || tier === "pro" ? PREPAID_TIERS[tier] : null;
}
export const PREPAID_HOSTED_MEDIA = {
  status: "coming_soon",
  speech: 0,
  image: 0,
  video: 0,
} as const;
export const PLAN_MEMBER_LIMIT = "PLAN_MEMBER_LIMIT";

/** The tier's price for new subscriptions billed every `interval`; null when it is not offered. */
export function byokTierPriceCents(tier: ByokTier, interval: ByokInterval): number | null {
  if (BYOK_TIERS.standard.monthlyPriceCents === null) return null;
  const terms = BYOK_TIERS[tier];
  if (terms.monthlyPriceCents === null) return null;
  return interval === "year" ? terms.annualPriceCents : terms.monthlyPriceCents;
}
/**
 * An invited friend's first trial, in weeks; the invite copy and the trial both read it. The copy
 * is written for a plural number of weeks, so check its wording in every language if this changes.
 */
export const INVITED_TRIAL_WEEKS = 2;
/** Length of a new organization's free trial of the own-model plan, in days. */
export const TRIAL_DAYS = 7;
export const ByokIntervalSchema = z.enum(["month", "year"]);
export type ByokInterval = z.infer<typeof ByokIntervalSchema>;

const TIER_RANK: Record<ByokTier, number> = { standard: 0, pro: 1, max: 2, ultra: 3 };

export type PrepaidPlan = { tier: ByokTier; interval: ByokInterval };

/**
 * How a newly paid plan relates to the one running, following the usual subscription rules:
 * an upgrade (higher tier, or monthly to yearly) starts now and deducts what is left of the running
 * plan; a downgrade (lower tier, or yearly to monthly) and a renewal start when the running plan
 * ends. A yearly plan moves to a higher monthly tier only when it ends, since its remaining value
 * can exceed the new price.
 */
export function prepaidPlanChange(
  current: PrepaidPlan | null,
  next: PrepaidPlan,
): "start" | "renew" | "upgrade" | "downgrade" | "after_current" {
  if (!current) return "start";
  if (current.tier === next.tier && current.interval === next.interval) return "renew";
  const rank = TIER_RANK[next.tier] - TIER_RANK[current.tier];
  if (rank > 0) {
    return current.interval === "year" && next.interval === "month" ? "after_current" : "upgrade";
  }
  if (rank < 0) return "downgrade";
  return next.interval === "year" ? "upgrade" : "downgrade";
}
export const ByokPlanQuoteSchema = z.object({
  tier: ByokTierSchema,
  interval: ByokIntervalSchema,
  state: z.enum(["active", "trialing"]),
  amountCents: z.number().int().positive(),
  nextAmountCents: z.number().int().positive(),
});
export type ByokPlanQuote = z.infer<typeof ByokPlanQuoteSchema>;
export const DEFAULT_MONTHLY_CREDIT_AMOUNT = 3000;
export const ModelCreditAmountSchema = z.union(
  MODEL_CREDIT_AMOUNTS.map((amount) => z.literal(amount)),
);
/** An amount a purchase or monthly plan may already carry, retired ones included. */
export const HeldCreditAmountSchema = z.union(
  [...MODEL_CREDIT_AMOUNTS, ...RETIRED_MODEL_CREDIT_AMOUNTS].map((amount) => z.literal(amount)),
);
export type HeldCreditAmount = z.infer<typeof HeldCreditAmountSchema>;

/** The amounts to pick from, keeping a plan's retired amount so it still shows as chosen. */
export function creditAmountChoices(current: HeldCreditAmount): HeldCreditAmount[] {
  const offered: HeldCreditAmount[] = [...MODEL_CREDIT_AMOUNTS];
  return offered.includes(current) ? offered : [...offered, current];
}

/** Which native app checkout returns to, when it should leave the browser. */
export const BillingClientSchema = z.enum(["mobile", "exact", "desktop"]).optional();
export type BillingClient = z.infer<typeof BillingClientSchema>;

/** The deep links the API uses to return checkout to each native app. */
export const MOBILE_BILLING_CALLBACK_URL = "vnbot://billing";
export const EXACT_BILLING_CALLBACK_URL = "rakazo-exact://billing-checkout";

export const BILLING_CANCELLATION_REASONS = [
  "too_expensive",
  "missing_features",
  "switched_service",
  "unused",
  "customer_service",
  "too_complex",
  "low_quality",
  "other",
] as const;
export type BillingCancellationReason = (typeof BILLING_CANCELLATION_REASONS)[number];

export const SELF_HOST_URL = "https://vnbot.run/tu-van-hanh/";

const prepaidPriceTerms = {
  vatRatePercent: z.number().int().positive().optional(),
  foundingMonths: z.number().int().positive().optional(),
};

export function vatBreakdown(total: number, ratePercent: number) {
  const base = Math.round((total * 100) / (100 + ratePercent));
  return { base, vatMinor: total - base };
}

export const BillingStatusSchema = z.object({
  funding: z.enum(["byok", "credits"]).nullable().optional(),
  balanceUsd: z.number().optional(),
  monthlyAmountCents: z.number().int().positive().nullable().optional(),
  /** How much of the monthly plan's allowance is spent; only on a live monthly plan. */
  planUsage: z
    .object({
      usedPercent: z.number().min(0).max(100),
      resetsAt: z.string(),
      /** Purchased extra usage left, in dollars; it is spent after the monthly allowance. */
      extraUsd: z.number().nonnegative().optional(),
    })
    .optional(),
  /** The server accepts a quoted amount and checks it before changing a monthly plan. */
  canChangeMonthlyCredits: z.literal(true).optional(),
  creditPurchasesEnabled: z.boolean().optional(),
  /** Monthly price of the own-key plan, as subscribed when the organization has it; `null` when free. */
  byokPriceCents: z.number().int().positive().nullable().optional(),
  /** How often `byokPriceCents` bills. Absent from older servers, which bill monthly. */
  byokInterval: ByokIntervalSchema.optional(),
  /** Yearly price of the own-key plan's tier for new subscriptions, when offered. */
  byokAnnualPriceCents: z.number().int().positive().nullable().optional(),
  /** The own-key plan's tier: the subscribed one, else Standard. Absent from older servers. */
  byokTier: ByokTierSchema.optional(),
  /** The server checks the plan terms the owner confirms before charging for a change. */
  canChangeByokPlan: z.literal(true).optional(),
  /** The provider can start paid billing before the trial ends. */
  canEndTrial: z.literal(true).optional(),
  /** The server checks the chosen renewal terms before keeping a trial. */
  canRenewByokTrial: z.literal(true).optional(),
  /** The app store whose purchases of the own-key plan this server takes. */
  storeBilling: z.enum(["google-play"]).optional(),
  storeManaged: z.literal(true).optional(),
  /** The tiers on offer, in order; absent when the own-key plan is free. */
  byokTiers: z
    .array(
      z.object({
        tier: ByokTierSchema,
        name: z.string(),
        monthlyPriceCents: z.number().int().positive(),
        annualPriceCents: z.number().int().positive().nullable(),
        computerSize: PaidComputerSizeSchema,
        computerHours: z.number().nonnegative(),
        /** Credits each month, where the plan is shown in credits. */
        computerCredits: z.number().int().nonnegative().optional(),
        hoursAtPlanSize: z.number().nonnegative().optional(),
        memberLimit: z.number().int().positive().optional(),
        storageLimitBytes: z.number().nonnegative().nullable().optional(),
        /** The advertised size is a maximum and hours are measured at Standard. */
        computerSizeChoice: z.literal(true).optional(),
      }),
    )
    .optional(),
  /** End of an unpaid own-key organization's free period. */
  byokFreeUntil: z.string().nullable().optional(),
  /** The organization's free period has run out and it has never subscribed. */
  freePeriodEnded: z.literal(true).optional(),
  access: z.boolean(),
  /** Only organization owners start checkout or open the billing portal. */
  canManage: z.boolean(),
  canPay: z.boolean().optional(),
  trialAvailable: z.boolean(),
  trialDays: z.number().int().nonnegative(),
  state: z.enum([
    "none",
    "trialing",
    "active",
    "past_due",
    "incomplete",
    "unpaid",
    "paused",
    "canceled",
  ]),
  price: z
    .object({
      amount: z.number().int().nonnegative(),
      currency: z.string(),
      interval: z.enum(["day", "week", "month", "year"]),
      intervalCount: z.number().int().positive(),
    })
    .nullable(),
  memberUsagePercent: z.number().nonnegative().optional(),
  computerUsagePercent: z.number().nonnegative().optional(),
  computerUsageMicros: z.object({ used: z.number(), limit: z.number() }).optional(),
  /** Bought credits waiting for the next plan, once a prepaid plan has ended. */
  keptCredits: z.number().int().positive().optional(),
  /** This period's computer use in credits, where the deployment shows credits. */
  computerCredits: z
    .object({
      left: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      /**
       * Whole credits across every balance together, set when parts of a credit in several
       * balances add up to more than the balances show on their own.
       */
      spendable: z.number().int().nonnegative().optional(),
      /** When the next credits arrive without the customer doing anything more. */
      arrivesAt: z.iso.datetime().optional(),
      /** Credits from invites, spent after the plan's; the date is when the next ones end. */
      gift: z
        .object({ left: z.number().int().positive(), expiresAt: z.iso.datetime().optional() })
        .optional(),
      /** Credits bought on their own. They do not end. */
      bought: z.object({ left: z.number().int().positive() }).optional(),
    })
    .optional(),
  hostedMedia: z
    .object({
      status: z.literal("coming_soon"),
      speech: z.literal(0),
      image: z.literal(0),
      video: z.literal(0),
    })
    .optional(),
  contactPlan: z
    .object({ name: z.literal("Business"), price: z.null(), checkout: z.literal(false) })
    .optional(),
  seats: z.number().int().nonnegative(),
  trialEndsAt: z.string().nullable(),
  currentPeriodEndsAt: z.string().nullable(),
  cancelAtPeriodEnd: z.boolean(),
  hasCustomer: z.boolean(),
  /** Computer hours left in the current allowance period; absent when computers have no limit. */
  computerHoursLeft: z.number().nonnegative().nullable().optional(),
  /** Hours are counted at the Standard size's rate; larger sizes use them faster. */
  standardComputerHours: z.literal(true).optional(),
  /** Next allowance renewal, distinct from a yearly subscription payment. */
  computerHoursResetAt: z.string().nullable().optional(),
  /**
   * This period's balance for hosted image and video generation, apart from computer hours;
   * absent where hosted media is not metered or the plan includes none.
   */
  media: z
    .object({ leftCents: z.number().int().nonnegative(), limitCents: z.number().int().positive() })
    .optional(),
  /** Invite link and free months earned for subscription referrals. */
  referral: z
    .object({
      url: z.string().url(),
      rewards: z.number().int().nonnegative(),
    })
    .nullable()
    .optional(),
  /** Progress and an invite link while an unpaid prepaid trial can still earn rewards. */
  prepaidTrialInvite: z
    .object({
      url: z.string().url().optional(),
      used: z.number().int().nonnegative(),
      limit: z.number().int().positive(),
      extensionDays: z.number().int().positive(),
      extensionComputerPercent: z.number().positive().optional(),
      extensionCredits: z.number().int().positive().optional(),
    })
    .optional(),
  /** Inviting friends where it brings credits; owners only. */
  friendInvites: z
    .object({
      /** Absent once every place is used. */
      url: z.url().optional(),
      used: z.number().int().nonnegative(),
      limit: z.number().int().positive(),
      /** All credits invites have brought so far. */
      earnedCredits: z.number().int().nonnegative(),
      /** What one friend brings in all, by the furthest they go. */
      credits: z.object({
        trial: z.number().int().positive(),
        standard: z.number().int().positive(),
        pro: z.number().int().positive(),
      }),
      /** What an invited friend gets with a first plan. */
      friendCredits: z.number().int().positive().optional(),
      /** Days a friend's trial adds to this organization's own trial. */
      trialDays: z.number().int().positive().optional(),
      giftMonths: z.number().int().positive(),
      /** Whether this organization can still say who invited it. */
      canClaim: z.boolean(),
    })
    .optional(),
  /** Buying credits beside the plan, where it is offered to this member now. */
  topUp: z
    .object({
      vndPerCredit: z.number().int().positive(),
      minCredits: z.number().int().positive(),
      stepCredits: z.number().int().positive(),
      maxCredits: z.number().int().positive(),
      vatRatePercent: z.number().int().positive().optional(),
    })
    .optional(),
  /** True when the deployment uses prepaid bank-transfer billing (no auto-renew). */
  prepaid: z.boolean().optional(),
  cloudPricing: z
    .object({
      trialHours: z.number().positive(),
      trialStorageGB: z.number().positive(),
      trialCredits: z.number().int().nonnegative().optional(),
      ...prepaidPriceTerms,
      nextVatAt: z.iso.datetime({ offset: true }).optional(),
      foundingEndsAt: z.iso.datetime().optional(),
      foundingRemainingSlots: z.number().int().nonnegative().optional(),
      showcase: pricingShowcaseSchema.optional(),
      foundingTotalSlots: z.number().int().positive().optional(),
      listMonthlyVnd: z.object({ standard: z.number().positive(), pro: z.number().positive() }),
    })
    .optional(),
  demoPioneer: z
    .object({
      coupon: z.string(),
      protectedUntil: z.string().nullable(),
      gifts: z.array(z.string()),
    })
    .optional(),
  retentionEndsAt: z.iso.datetime().optional(),
  /** True when starting a free trial requires verifying a phone number by one-time code. */
  phoneTrialRequired: z.boolean().optional(),
});
export type BillingStatus = z.infer<typeof BillingStatusSchema>;

export const PREPAID_EXPORT_FIELDS = {
  name: "tên",
  description: "mô tả",
  color: "linh vật",
  avatarSet: "linh vật",
  instructions: "lời dặn",
  skills: "kỹ năng bot sử dụng",
  routines: "lịch chạy",
} satisfies Record<Exclude<keyof BotShareSnapshot, "version">, string>;
export const PREPAID_BOT_EXPORT_DETAIL =
  "Đi theo bot: " +
  [...new Set(Object.values(PREPAID_EXPORT_FIELDS))].join(", ") +
  ". File làm việc, trí nhớ, cuộc trò chuyện và kết nối ứng dụng ở lại trên máy cũ.";
export function prepaidContinuationAvailable(status: BillingStatus) {
  return Boolean(status.prepaidTrialInvite) || prepaidRecoveryOptionsAvailable(status);
}

export function prepaidRecoveryOptionsAvailable(status: BillingStatus) {
  return Boolean(
    status.prepaid && (status.state === "canceled" || (status.computerUsagePercent ?? 0) >= 100),
  );
}

/** Told to the owner of an ended plan, whose bought credits wait for the next one. */
export function keptCreditsNotice(status: BillingStatus): string | null {
  const left = status.keptCredits;
  return left
    ? `Bạn còn ${left.toLocaleString("vi-VN")} credits đã mua. Số này không mất, mua gói là dùng tiếp được.`
    : null;
}

/** An upgrade refused because the running plan's remaining value covers the new plan's price. */
export const PREPAID_PLAN_WORTH_MORE = "PREPAID_PLAN_WORTH_MORE";
export const TOP_UP_PLAN_REQUIRED = "TOP_UP_PLAN_REQUIRED";
export const TRIAL_START_UNAVAILABLE = "TRIAL_START_UNAVAILABLE";
export const PHONE_CODE_INVALID = "PHONE_CODE_INVALID";

export const BillingOrderStatusSchema = z.enum(["pending", "paid", "underpaid", "expired"]);
export type BillingOrderStatus = z.infer<typeof BillingOrderStatusSchema>;

export const BillingOrderSchema = z.object({
  ...prepaidPriceTerms,
  id: z.string(),
  code: z.string(),
  tier: ByokTierSchema,
  tierName: z.string(),
  /** Set for a top-up: the credits it buys. Its tier and interval mean nothing. */
  credits: z.number().int().positive().optional(),
  interval: ByokIntervalSchema,
  amount: z.number().int().nonnegative(),
  receivedAmount: z.number().int().nonnegative(),
  overpaidAmount: z.number().int().positive().optional(),
  /** Transfers carrying this order's code that an operator still has to check. */
  heldAmount: z.number().int().positive().optional(),
  currency: z.string(),
  status: BillingOrderStatusSchema,
  refunded: z.boolean().optional(),
  extraCredits: z.number().int().nonnegative().optional(),
  appliedToUpgrade: z.boolean().optional(),
  refundedPeriodContinues: z.boolean().optional(),
  expiresAt: z.string(),
  /** Server-relative wait until this quote needs one more read. Zero means already elapsed. */
  refreshAfterMs: z.number().int().nonnegative().optional(),
  paidAt: z.string().nullable(),
  periodStartsAt: z.string().nullable(),
  periodEndsAt: z.string().nullable(),
  createdAt: z.string(),
  /** Value of the running plan this upgrade deducts from the plan price. */
  credit: z.number().int().nonnegative().optional(),
  /** When the plan starts if paid now; absent or null starts it at once. */
  startsAt: z.string().nullable().optional(),
  /** Paying now ends the free trial that is running. */
  endsTrial: z.boolean().optional(),
  companyInvoice: z.enum(["requested", "issued"]).optional(),
  /** This order's invoice details, or the organization's saved ones when it has none yet. */
  invoiceDetails: SavedInvoiceDetailsSchema.optional(),
  invoiceIssuedAt: z.string().optional(),
  /** Where to send the receipt when a transfer was not confirmed. */
  supportUrl: z.url().optional(),
  payment: z.object({
    bankCode: z.string(),
    bankName: z.string(),
    accountNumber: z.string(),
    accountHolder: z.string(),
    transferContent: z.string(),
    qrUrl: z.string().url(),
  }),
});
export type BillingOrder = z.infer<typeof BillingOrderSchema>;

export const BillingInvoiceSchema = z.object({
  id: z.string(),
  code: z.string(),
  tier: ByokTierSchema,
  tierName: z.string(),
  /** Set for a top-up: the credits it buys. Its tier and interval mean nothing. */
  credits: z.number().int().positive().optional(),
  interval: ByokIntervalSchema,
  amount: z.number().int().nonnegative(),
  receivedAmount: z.number().int().nonnegative(),
  currency: z.string(),
  status: BillingOrderStatusSchema,
  refunded: z.boolean().optional(),
  createdAt: z.string(),
  paidAt: z.string().nullable(),
  periodStartsAt: z.string().nullable(),
  periodEndsAt: z.string().nullable(),
});
export type BillingInvoice = z.infer<typeof BillingInvoiceSchema>;

/**
 * The hosted-model credit balance, or null for a member who only runs on their own keys and
 * subscriptions. A balance left after switching to an own key still pays, so it still counts.
 */
export function modelCreditsUsd(status: BillingStatus | null | undefined): number | null {
  if (!status) return null;
  const balance = status.balanceUsd ?? 0;
  return status.funding === "credits" || balance > 0 ? balance : null;
}

/**
 * Whether model credits or the monthly included AI allowance have run out.
 * Returns null for BYOK accounts with no credit balance, or while balance/allowance remains.
 */
export function creditsExhausted(
  status: BillingStatus | null | undefined,
): "plan" | "credits" | null {
  if (!status) return null;
  if (status.planUsage) {
    const extraUsd = status.planUsage.extraUsd ?? 0;
    // The percent is rounded, so a last fraction of the allowance can show as 100.
    const left = Math.max(extraUsd, status.balanceUsd ?? 0);
    return status.planUsage.usedPercent >= 100 && left <= 0 ? "plan" : null;
  }
  const balance = modelCreditsUsd(status);
  return balance !== null && balance <= 0 ? "credits" : null;
}

/** A subscription that stopped for want of a payment: it resumes from the billing portal. */
export function paymentOverdue(status: BillingStatus): boolean {
  return (
    !status.access &&
    status.hasCustomer &&
    (status.state === "past_due" || status.state === "unpaid" || status.state === "paused")
  );
}

/** An owner whose stopped or unfinished subscription is fixed in the billing portal. */
export function billingPortalOffered(status: BillingStatus): boolean {
  return (
    // Bank transfer plans have no portal: choosing a plan again is how they resume.
    !status.prepaid &&
    status.canManage &&
    status.hasCustomer &&
    (paymentOverdue(status) ||
      status.state === "past_due" ||
      status.state === "incomplete" ||
      status.state === "canceled")
  );
}

/** A trial set to cancel, which gets no computer hours until it is renewed. */
export function isCancelledTrial(status: BillingStatus): boolean {
  return status.state === "trialing" && status.cancelAtPeriodEnd;
}

/** Store subscriptions are changed in the store, even when the owner can open its portal. */
function canChangeOwnKeyPlan(status: BillingStatus, canSwitch = status.canManage): boolean {
  return (
    canSwitch &&
    !status.storeManaged &&
    status.funding === "byok" &&
    !status.byokFreeUntil &&
    !status.monthlyAmountCents
  );
}

/**
 * Whether an owner can keep a cancelled own-key trial by picking the plan it continues on. Other
 * cancelled trials are renewed in the billing portal.
 */
export function byokTrialRenewalOffered(status: BillingStatus): boolean {
  return Boolean(
    canChangeOwnKeyPlan(status) &&
      isCancelledTrial(status) &&
      status.byokPriceCents &&
      status.byokTiers?.length,
  );
}

/** Why computers ran out of hours: a trial's smaller allowance, a cancelled trial, or the plan's. */
export function computerHoursOut(status: BillingStatus): "trial" | "cancelled_trial" | "plan" {
  if (status.state !== "trialing") return "plan";
  return status.cancelAtPeriodEnd ? "cancelled_trial" : "trial";
}

/** The percent a yearly own-key price saves over twelve months at `monthlyCents`. */
export function byokYearlySavingsPercent(monthlyCents: number, annualCents: number): number {
  return Math.round((1 - annualCents / (monthlyCents * 12)) * 100);
}

/**
 * What switching a paid monthly own-key plan to yearly saves, in percent, or null when the switch
 * is not offered: not the owner, no live monthly plan, or a yearly price that saves nothing.
 */
export function byokYearlySwitchSavings(
  status: BillingStatus,
  canSwitch = status.canManage,
): number | null {
  if (
    !canChangeOwnKeyPlan(status, canSwitch) ||
    status.byokInterval === "year" ||
    status.cancelAtPeriodEnd ||
    (status.state !== "active" && status.state !== "trialing") ||
    !status.byokPriceCents ||
    !status.byokAnnualPriceCents
  )
    return null;
  const savings = byokYearlySavingsPercent(status.byokPriceCents, status.byokAnnualPriceCents);
  return savings > 0 ? savings : null;
}

/**
 * Whether an owner can move the own-key plan to another tier: a paid-up plan with no monthly
 * credits that is not cancelling, and another tier to move to.
 */
export function byokTierChangeOffered(
  status: BillingStatus,
  canSwitch = status.canManage,
): boolean {
  return Boolean(
    canChangeOwnKeyPlan(status, canSwitch) &&
      !status.cancelAtPeriodEnd &&
      (status.state === "active" || status.state === "trialing") &&
      status.byokPriceCents &&
      (status.byokTiers?.length ?? 0) > 1,
  );
}
