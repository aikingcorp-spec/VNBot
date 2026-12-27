import type { BillingByokCatalog } from "@rakazo/adapter-kit";
import { sandboxAllowance } from "@rakazo/adapters";
import { BYOK_TIERS, creditBalances, wholeCredits } from "@rakazo/contracts";
import type { PrepaidConfig } from "@rakazo/contracts/commerce";
import { prepaidTotal, prepaidVatRate } from "@rakazo/contracts/commerce";
import { prepaidConfig, prepaidPricingConfig } from "@rakazo/contracts/commerce-config.server";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { runAsSystem } from "@rakazo/db";

export function billingStorageLimits(prepaid: boolean, enabled: boolean) {
  const limits = prepaid && prepaidStorageLimits();
  if (limits) return limits;
  return enabled
    ? Object.fromEntries(
        Object.entries(BYOK_TIERS).map(([tier, terms]) => [tier, terms.storageLimitBytes]),
      )
    : {};
}

export function prepaidHourMicros(config: PrepaidConfig | undefined, trial: boolean, tier: string) {
  const resources = trial
    ? config?.trial
    : tier === "standard" || tier === "pro"
      ? config?.[tier]
      : undefined;
  return resources
    ? (resources.computerAllowanceCents * 10_000) / resources.computerHours
    : undefined;
}

/** What buying credits beside the plan costs, or nothing where it is not on sale. */
export function topUpOffer(config: PrepaidConfig | undefined, now: Date) {
  if (!config?.creditCents || !config.credits?.topUp) return {};
  const vatRatePercent = prepaidVatRate(config, now);
  return { topUp: { ...config.credits.topUp, ...(vatRatePercent && { vatRatePercent }) } };
}

export function prepaidStorageLimits() {
  const config = prepaidConfig();
  return config
    ? {
        trial: config.trial.storageGB * 1e9,
        standard: config.standard.storageGB * 1e9,
        pro: config.pro.storageGB * 1e9,
      }
    : undefined;
}

/**
 * What a prepaid plan's status says about computer use: the raw cost for those who may see it,
 * the share used, and where credits are configured the balance. Prepaid plans do not charge by
 * themselves, so more credits arrive on their own only on a yearly plan's month or a paid period
 * that has not started.
 */
export async function prepaidComputerUsage(
  prisma: PrismaClient,
  account: { organizationId: string; prepaid: boolean } | null,
  config: PrepaidConfig | undefined,
  allowance: (Parameters<typeof creditBalances>[0] & { resetsAt: Date | null }) | null,
  showRawUsage: boolean | null,
) {
  if (!allowance) return {};
  const { limitMicros, usedMicros, resetsAt } = allowance;
  const usage = {
    ...(showRawUsage && { computerUsageMicros: { used: usedMicros, limit: limitMicros } }),
    ...(limitMicros > 0 && {
      computerUsagePercent: Math.floor((usedMicros * 100) / limitMicros),
    }),
  };
  const creditCents = account?.prepaid ? config?.creditCents : undefined;
  if (!account || !creditCents) return usage;
  const queued = resetsAt
    ? null
    : await runAsSystem("read a paid prepaid period that has not started", () =>
        prisma.billingOrder.findFirst({
          where: {
            organizationId: account.organizationId,
            status: "paid",
            supersededAt: null,
            periodStartsAt: { gt: new Date() },
          },
          orderBy: { periodStartsAt: "asc" },
          select: { periodStartsAt: true },
        }),
      );
  const arrivesAt = resetsAt ?? queued?.periodStartsAt;
  return {
    ...usage,
    computerCredits: {
      ...creditBalances(allowance, creditCents),
      spendable: wholeCredits(limitMicros - usedMicros, creditCents),
      ...(arrivesAt && { arrivesAt: arrivesAt.toISOString() }),
    },
  };
}

/**
 * Stop charging for use at expiry, but include purchases and refunds through today.
 */
export async function keptPrepaidCredits(
  prisma: PrismaClient,
  { sandbox }: Partial<Pick<Parameters<typeof sandboxAllowance>[0], "sandbox">>,
  organizationId: string,
  allowance: { prepaidEndsAt?: Date | null } | null | undefined,
  now: Date,
) {
  const ended = allowance?.prepaidEndsAt;
  if (!sandbox || !ended || ended > now) return {};
  const last = await sandboxAllowance(
    { prisma, sandbox },
    organizationId,
    new Date(+ended - 1),
    false,
    now,
  );
  const kept = last?.wallet && last.creditCents ? creditBalances(last, last.creditCents) : null;
  return kept?.bought ? { keptCredits: kept.bought.left } : {};
}

type Store = Pick<Prisma.TransactionClient, "$queryRaw">;
type Campaign = NonNullable<PrepaidConfig["founding"]>;

/**
 * Places taken by payment, plus those held by an open order. Accounts are free to make, so an
 * order holds a place only when a person with a verified phone made it, and one person holds one
 * place. Anyone else may still pay the price on their open order.
 */
async function foundingPlaces(db: Store, organizationId: string, campaign: Campaign, now: Date) {
  const [usage] = await db.$queryRaw<{ used: number; reserved: boolean }[]>`
    WITH redeemed AS (
      SELECT "organizationId" FROM billing_campaign_redemptions WHERE campaign = ${campaign.id}
    ), held AS (
      SELECT o."organizationId", o."createdByUserId" FROM billing_orders o
      JOIN "user" u ON u.id = o."createdByUserId" AND u."phoneVerifiedAt" IS NOT NULL
      WHERE o.campaign = ${campaign.id}
        AND o.status IN ('pending','underpaid') AND o."expiresAt" > ${now}
        AND NOT EXISTS (SELECT 1 FROM redeemed r WHERE r."organizationId" = o."organizationId")
    )
    SELECT ((SELECT count(*) FROM redeemed)
        + (SELECT count(DISTINCT "createdByUserId") FROM held))::int AS used,
      EXISTS (SELECT 1 FROM redeemed WHERE "organizationId" = ${organizationId})
        OR EXISTS (SELECT 1 FROM held WHERE "organizationId" = ${organizationId}) AS reserved`;
  return (
    usage && {
      reserved: usage.reserved,
      remaining: Math.max(0, campaign.redemptionLimit - usage.used),
    }
  );
}

export async function hasFoundingPlace(
  db: Store,
  organizationId: string,
  campaign: Campaign,
  now: Date,
) {
  const places = await foundingPlaces(db, organizationId, campaign, now);
  return Boolean(places && (places.reserved || places.remaining > 0));
}

export async function prepaidPricing(
  prisma: PrismaClient,
  organizationId: string,
  fallback: BillingByokCatalog | null,
  now = new Date(),
) {
  const { prepaid: config, showcase } = prepaidPricingConfig() ?? {};
  if (!config) return { catalog: fallback };
  const campaign = config.founding;
  const open = campaign && +now < Date.parse(campaign.endsAt);
  const rows = campaign
    ? await runAsSystem("read prepaid payment history", () =>
        prisma.billingOrder.findMany({
          // A top-up is no plan month: it neither uses nor breaks the founding price.
          where: { organizationId, status: "paid", credits: null },
          orderBy: [{ paidAt: "desc" }, { periodEndsAt: "desc" }],
          take: campaign.months,
          select: { campaign: true, periodEndsAt: true, interval: true },
        }),
      )
    : [];
  const places =
    open && !rows.length
      ? await runAsSystem("count prepaid reservations", () =>
          foundingPlaces(prisma, organizationId, campaign, now),
        )
      : undefined;
  const available = campaign && places && (places.reserved || places.remaining > 0);
  const renewalEnd =
    campaign &&
    rows.length < campaign.months &&
    rows.every((row) => row.campaign === campaign.id && row.interval === "month") &&
    rows[0]?.periodEndsAt &&
    rows[0].periodEndsAt > now
      ? rows[0].periodEndsAt
      : undefined;
  const founding = available || renewalEnd ? campaign : undefined;
  const vatRatePercent = prepaidVatRate(config, now);
  const total = (base: number) => prepaidTotal(base, vatRatePercent);
  const amounts = (tier: "standard" | "pro") => {
    const { monthlyVnd: list, annualExtraDiscountPercent = 0 } = config[tier];
    return {
      monthlyAmount: total(Math.min(list, founding?.monthlyVnd[tier] ?? list)),
      annualAmount: total(Math.round((list * 10 * (100 - annualExtraDiscountPercent)) / 100)),
    };
  };
  return {
    config,
    expiresBy: available ? new Date(campaign.endsAt) : renewalEnd,
    cloudPricing: {
      trialHours: config.trial.computerHours,
      trialStorageGB: config.trial.storageGB,
      ...(config.creditCents && {
        trialCredits: wholeCredits(
          config.trial.computerAllowanceCents * 10_000,
          config.creditCents,
        ),
      }),
      foundingEndsAt: available ? campaign.endsAt : undefined,
      foundingRemainingSlots: available ? places.remaining : undefined,
      foundingMonths: founding?.months,
      foundingTotalSlots: available ? campaign.redemptionLimit : undefined,
      showcase,
      vatRatePercent,
      nextVatAt: config.vatRates?.find((rate) => Date.parse(rate.effectiveAt) > +now)?.effectiveAt,
      listMonthlyVnd: {
        standard: total(config.standard.monthlyVnd),
        pro: total(config.pro.monthlyVnd),
      },
    },
    catalog: {
      currency: "vnd",
      tiers: { standard: amounts("standard"), pro: amounts("pro") },
    } satisfies BillingByokCatalog,
  };
}
