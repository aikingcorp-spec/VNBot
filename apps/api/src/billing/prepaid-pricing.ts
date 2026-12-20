import type { BillingByokCatalog } from "@rakazo/adapter-kit";
import { BYOK_TIERS } from "@rakazo/contracts";
import type { PrepaidConfig } from "@rakazo/contracts/commerce";
import { prepaidConfig } from "@rakazo/contracts/commerce-config.server";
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

type Store = Pick<Prisma.TransactionClient, "$queryRaw">;
type Campaign = NonNullable<PrepaidConfig["founding"]>;

export async function hasFoundingPlace(
  db: Store,
  organizationId: string,
  campaign: Campaign,
  now: Date,
) {
  const [usage] = await db.$queryRaw<{ used: number; reserved: boolean }[]>`
    SELECT count(*)::int AS used, bool_or("organizationId" = ${organizationId}) AS reserved
    FROM (
      SELECT "organizationId" FROM billing_campaign_redemptions WHERE campaign = ${campaign.id}
      UNION
      SELECT "organizationId" FROM billing_orders WHERE campaign = ${campaign.id}
        AND status IN ('pending','underpaid') AND "expiresAt" > ${now}
    ) places`;
  return Boolean(usage && (usage.reserved || usage.used < campaign.redemptionLimit));
}

export async function prepaidPricing(
  prisma: PrismaClient,
  organizationId: string,
  fallback: BillingByokCatalog | null,
  now = new Date(),
) {
  const config = prepaidConfig();
  if (!config) return { catalog: fallback };
  const campaign = config.founding;
  const open = campaign && +now < Date.parse(campaign.endsAt);
  const rows = campaign
    ? await runAsSystem("read prepaid payment history", () =>
        prisma.billingOrder.findMany({
          where: { organizationId, status: "paid" },
          orderBy: [{ paidAt: "desc" }, { periodEndsAt: "desc" }],
          take: campaign.months,
          select: { campaign: true, periodEndsAt: true, interval: true },
        }),
      )
    : [];
  const available =
    open &&
    !rows.length &&
    (await runAsSystem("count prepaid reservations", () =>
      hasFoundingPlace(prisma, organizationId, campaign, now),
    ));
  const renewalEnd =
    campaign &&
    rows.length < campaign.months &&
    rows.every((row) => row.campaign === campaign.id && row.interval === "month") &&
    rows[0]?.periodEndsAt &&
    rows[0].periodEndsAt > now
      ? rows[0].periodEndsAt
      : undefined;
  const founding = available || renewalEnd ? campaign : undefined;
  const vatRatePercent = config.vatRates?.findLast(
    (rate) => Date.parse(rate.effectiveAt) <= +now,
  )?.ratePercent;
  const total = (base: number) => base + Math.round((base * (vatRatePercent ?? 0)) / 100);
  const amounts = (tier: "standard" | "pro") => {
    const list = config[tier].monthlyVnd;
    return {
      monthlyAmount: total(Math.min(list, founding?.monthlyVnd[tier] ?? list)),
      annualAmount: total(list * 10),
    };
  };
  return {
    config,
    expiresBy: available ? new Date(campaign.endsAt) : renewalEnd,
    cloudPricing: {
      trialHours: config.trial.computerHours,
      trialStorageGB: config.trial.storageGB,
      foundingEndsAt: available ? campaign.endsAt : undefined,
      foundingMonths: founding?.months,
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
