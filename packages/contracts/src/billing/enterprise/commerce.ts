// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import * as z from "zod";
import type { ComputerSize } from "../../computers/computer.js";
import { ComputerSizeSchema } from "../../computers/computer.js";

export const CommercePlanSchema = z.enum(["free", "starter", "team", "business"]);
export const BenefitItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string(),
  conditions: z.string(),
  action: z.string().min(1),
  link: z.union([z.url({ protocol: /^https$/ }), z.enum(["?settings=computer", "?templates"])]),
  group: z.enum(["ecosystem", "gift", "privilege", "partner"]),
  plans: z.array(CommercePlanSchema).min(1),
  enabled: z.boolean(),
  demo: z.boolean(),
  disclosure: z.string().optional(),
  pending: z.string().optional(),
  english: z.object({ title: z.string(), conditions: z.string() }).optional(),
});
const campaignFields = {
  id: z.string().min(1),
  plans: z.array(CommercePlanSchema).min(1),
  demo: z.boolean(),
  enabled: z.boolean(),
};
const positive = z.number().int().positive();
const monthlyVnd = positive.max(100_000_000);
const tierCopy = z.object({
  badge: z.string().optional(),
  tagline: z.string().optional(),
  note: z.string().optional(),
});
const rowValue = z.union([z.string(), z.boolean()]).optional();
export const pricingShowcaseSchema = z.object({
  banner: z
    .object({
      lead: z.string().optional(),
      title: z.string().optional(),
      subtitle: z.string().optional(),
      cta: z.string().optional(),
      endsLabel: z.string().optional(),
    })
    .optional(),
  tiers: z
    .object({
      trial: tierCopy.optional(),
      standard: tierCopy.optional(),
      pro: tierCopy.optional(),
    })
    .optional(),
  rows: z
    .array(
      z.object({
        group: z.string().optional(),
        label: z.string(),
        values: z.object({ trial: rowValue, standard: rowValue, pro: rowValue }),
        accent: z.array(z.enum(["standard", "pro"])).optional(),
      }),
    )
    .optional(),
  comparison: z
    .object({
      text: z.string().optional(),
      strike: z.string().optional(),
      highlight: z.string().optional(),
    })
    .optional(),
});
/** Cents down to one micro-dollar, so an allowance can be an exact number of credits. */
const exactCents = z.number().positive().multipleOf(0.0001);
const resources = z.object({
  computerAllowanceCents: exactCents,
  computerHours: positive,
  storageGB: positive.max(1_000_000),
  /** How many personal Zalo accounts may stay connected; no limit when absent. */
  personalZalo: z.number().int().nonnegative().optional(),
});
/** The power levels a paid plan offers. Standard is the default, so it is always one of them. */
const planComputerSizes = z
  .array(z.enum(["small", "standard", "large"]))
  .refine((sizes) => sizes.includes("standard"), "A plan offers the standard computer size");
const paid = resources.extend({
  computerSizes: planComputerSizes.optional(),
  monthlyVnd,
  annualExtraDiscountPercent: z.number().int().min(0).max(99).optional(),
});
const trialLimitMode = z.enum(["off", "observe", "enforce"]);
const TrialStartLimitsSchema = z.object({
  /** How long a start counts against its network. A device counts for good. */
  windowDays: positive.max(365),
  device: z.object({ mode: trialLimitMode, limit: positive.default(1) }).optional(),
  /** The physical device a recognition service names. It counts for good, like the browser mark. */
  recognized: z
    .object({
      mode: trialLimitMode,
      limit: positive.default(1),
      /** Below this certainty (0 to 1) a device counts as unknown. */
      minConfidence: z.number().min(0).max(1).default(0.95),
    })
    .optional(),
  network: z
    .object({
      mode: trialLimitMode,
      ipv4Limit: positive.optional(),
      ipv6Limit: positive.optional(),
      sameNetworkReferralLimit: z.number().int().nonnegative().optional(),
    })
    .optional(),
});
export type TrialStartLimits = z.infer<typeof TrialStartLimitsSchema>;

/** Credits beyond a plan. Each part is sold or given only when it is configured. */
const PrepaidCreditsSchema = z.object({
  /** How long gifted credits last. */
  giftMonths: positive.max(120),
  /** What an inviter gets in all for one friend, by the furthest the friend went. */
  referral: z
    .object({
      trial: positive,
      standard: positive,
      pro: positive,
      /** What the friend gets with a first plan. */
      friend: positive.optional(),
    })
    .refine(
      ({ trial, standard, pro }) => trial <= standard && standard <= pro,
      "A friend who buys more must not bring less",
    )
    .optional(),
  topUp: z
    .object({
      /** Before VAT. */
      vndPerCredit: positive.max(1_000_000),
      minCredits: positive,
      stepCredits: positive,
      maxCredits: positive.max(1_000_000),
    })
    .refine(
      ({ minCredits, stepCredits, maxCredits }) =>
        minCredits <= maxCredits && !(minCredits % stepCredits) && !(maxCredits % stepCredits),
      "The smallest and largest top-up must be whole steps",
    )
    .optional(),
});
type PrepaidTopUp = NonNullable<z.infer<typeof PrepaidCreditsSchema>["topUp"]>;

/** Whether an amount of credits can be bought in one top-up. */
export function validTopUp(topUp: PrepaidTopUp, credits: number) {
  return (
    Number.isInteger(credits) &&
    credits >= topUp.minCredits &&
    credits <= topUp.maxCredits &&
    credits % topUp.stepCredits === 0
  );
}

const PrepaidConfigSchema = z
  .object({
    /** Where a buyer sends the receipt of a transfer that was not confirmed. */
    supportUrl: z.url({ protocol: /^https$/ }).optional(),
    trial: resources.extend({
      days: positive,
      referralDays: positive,
      idleMachineDays: positive.max(365_000).optional(),
      /** A trial's personal Zalo nobody writes to for this long is signed out. */
      idleZaloDays: positive.max(365).optional(),
      startLimits: TrialStartLimitsSchema.optional().catch(undefined),
      referralLimit: positive.optional(),
      referralComputerAllowanceCents: exactCents.optional(),
    }),
    standard: paid,
    pro: paid,
    /** The cents behind one credit. Without it plans show no credits and offer no size choice. */
    creditCents: exactCents.optional(),
    credits: PrepaidCreditsSchema.optional(),
    vatRates: z
      .array(
        z.object({
          ratePercent: positive.max(100),
          effectiveAt: z.iso.datetime({ offset: true }),
        }),
      )
      .refine(
        (rates) =>
          rates.every(
            (rate, i) => !i || Date.parse(rate.effectiveAt) > Date.parse(rates[i - 1]!.effectiveAt),
          ),
        "VAT rates must be in chronological order",
      )
      .optional(),
    founding: z
      .object({
        id: z.string().min(1),
        endsAt: z.iso.datetime(),
        redemptionLimit: positive,
        months: positive,
        monthlyVnd: z.object({ standard: monthlyVnd, pro: monthlyVnd }),
      })
      .optional(),
  })
  .refine(
    ({ credits, trial }) => !credits || trial.referralComputerAllowanceCents === undefined,
    "With credits, a friend's trial is worth credits.referral.trial, not a larger trial allowance",
  );
export type PrepaidConfig = z.infer<typeof PrepaidConfigSchema>;
/** The sizes a paid prepaid plan offers, smallest first. A choice needs credits to show it. */
export function prepaidComputerSizes(
  config: PrepaidConfig,
  tier: "standard" | "pro",
): ComputerSize[] {
  const sizes: readonly ComputerSize[] = (config.creditCents && config[tier].computerSizes) || [
    "standard",
  ];
  return ComputerSizeSchema.options.filter((size) => sizes.includes(size));
}

export function prepaidVatRate(config: PrepaidConfig | undefined, now: Date) {
  return config?.vatRates?.findLast((rate) => Date.parse(rate.effectiveAt) <= +now)?.ratePercent;
}

export function prepaidTotal(base: number, vatRatePercent: number | undefined) {
  return base + Math.round((base * (vatRatePercent ?? 0)) / 100);
}

export const CommerceConfigSchema = z.object({
  prepaid: PrepaidConfigSchema.optional(),
  showcase: pricingShowcaseSchema.optional(),
  benefits: z.array(BenefitItemSchema),
  launchOffers: z
    .array(
      z
        .object({
          ...campaignFields,
          startsAt: z.iso.datetime(),
          endsAt: z.iso.datetime(),
          firstPaymentDiscountPercent: z.number().int().min(1).max(100),
          coupon: z.string().trim().min(1).max(32),
          monthlyVnd: z.object({
            starter: z.number().int().positive().max(100000000),
            team: z.number().int().positive().max(100000000),
          }),
          redemptionLimit: z.number().int().positive().nullable(),
        })
        .refine(
          (offer) => Date.parse(offer.startsAt) < Date.parse(offer.endsAt),
          "Invalid offer dates",
        )
        .refine(
          (offer) =>
            (["starter", "team"] as const).every(
              (plan) =>
                !offer.plans.includes(plan) ||
                (offer.monthlyVnd[plan] * 10 * (100 - offer.firstPaymentDiscountPercent)) / 100 >=
                  12 * (plan === "starter" ? 120000 : 350000),
            ),
          "Annual launch price falls below the monthly floor",
        ),
    )
    .default([]),
  referralMilestones: z
    .array(
      z.object({
        ...campaignFields,
        referrals: z.number().int().positive(),
        qualifyingDays: z.number().int().nonnegative(),
        rewardId: z.string().min(1),
      }),
    )
    .default([]),
});
export const CommerceBenefitsSchema = z.object({
  plan: CommercePlanSchema,
  pioneer: z
    .object({ protectedUntil: z.string().nullable(), gifts: z.array(z.string()) })
    .optional(),
  demoMonthlyVnd: z
    .object({ starter: z.number().int().positive(), team: z.number().int().positive() })
    .optional(),
  demoEndsAt: z.iso.datetime().optional(),
  demoPercent: z.number().int().positive().optional(),
  demoCoupon: z.string().optional(),
  renewal: z.string().nullable(),
  usagePercent: z.number().nullable(),
  /** Shown in place of the percentage where the deployment shows credits. */
  computerCredits: z
    .object({ left: z.number().int().nonnegative(), total: z.number().int().nonnegative() })
    .optional(),
  resetAt: z.string().nullable(),
  items: z.array(BenefitItemSchema),
  teamPreview: z.array(
    BenefitItemSchema.pick({ id: true, title: true, description: true, demo: true }),
  ),
  offers: z.array(
    BenefitItemSchema.pick({ title: true, plans: true, group: true, demo: true, conditions: true }),
  ),
});
export type CommerceBenefits = z.infer<typeof CommerceBenefitsSchema>;
export type BenefitItem = z.infer<typeof BenefitItemSchema>;

export const DemoQuoteInputSchema = z.object({
  plan: z.enum(["starter", "team"]),
  interval: z.enum(["month", "year"]),
  coupon: z.string().trim().max(32),
});
export type DemoQuoteInput = z.infer<typeof DemoQuoteInputSchema>;
export const DemoQuoteSchema = DemoQuoteInputSchema.extend({
  demo: z.literal(true),
  startsAt: z.iso.datetime().nullable().optional(),
  qr: z.object({ size: z.number().int().positive(), path: z.string().min(1) }),
  originalVnd: z.number().int().positive(),
  discountVnd: z.number().int().nonnegative(),
  protectedSavingsVnd: z.number().int().nonnegative().optional(),
  creditVnd: z.number().int().nonnegative().optional(),
  totalVnd: z.number().int().positive(),
  renewalVnd: z.number().int().positive(),
  gifts: z.array(z.string()),
});
