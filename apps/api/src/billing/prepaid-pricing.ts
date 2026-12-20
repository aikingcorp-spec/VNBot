import type { BillingByokCatalog } from "@rakazo/adapter-kit";
import type { PrepaidConfig } from "@rakazo/contracts/commerce";
import { prepaidConfig } from "@rakazo/contracts/commerce-config.server";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { addBillingPeriod, prepaidPlanChange, runAsSystem } from "@rakazo/db";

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
    SELECT count(DISTINCT "organizationId")::int AS used, bool_or("organizationId" = ${organizationId}) AS reserved
    FROM billing_orders WHERE campaign = ${campaign.id}
      AND (status IN ('paid','underpaid') OR (status='pending' AND "expiresAt" > ${now}))`;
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
    ? await runAsSystem("read prepaid price protection", () =>
        prisma.billingOrder.findMany({
          where: { organizationId, status: "paid" },
          orderBy: { paidAt: "asc" },
          select: {
            campaign: true,
            paidAt: true,
            periodEndsAt: true,
            interval: true,
            tier: true,
            amountMinor: true,
            creditMinor: true,
          },
        }),
      )
    : [];
  const first = rows[0];
  const last = rows.at(-1);
  const until =
    first?.paidAt &&
    first.campaign === campaign?.id &&
    last?.campaign === campaign?.id &&
    last?.periodEndsAt &&
    last.periodEndsAt > now
      ? addBillingPeriod(first.paidAt, "year")
      : null;
  const available =
    open &&
    !first &&
    (await runAsSystem("count prepaid reservations", () =>
      hasFoundingPlace(prisma, organizationId, campaign, now),
    ));
  const amounts = (tier: "standard" | "pro") => {
    const list = config[tier].monthlyVnd;
    const previous = rows.find((r) => r.tier === tier && r.campaign === campaign?.id);
    function quote(interval: "month" | "year") {
      const factor = interval === "year" ? 10 : 1;
      if (available && campaign) return campaign.monthlyVnd[tier] * factor;
      if (previous && until && last?.periodEndsAt) {
        const change = prepaidPlanChange(
          {
            tier: last.tier === "pro" ? "pro" : "standard",
            interval: last.interval === "year" ? "year" : "month",
          },
          { tier, interval },
        );
        const start = change === "upgrade" ? now : last.periodEndsAt;
        if (start < until)
          return (
            Math.min(
              list,
              (previous.amountMinor + previous.creditMinor) /
                (previous.interval === "year" ? 10 : 1),
            ) * factor
          );
      }
      return list * factor;
    }
    return { monthlyAmount: quote("month"), annualAmount: quote("year") };
  };
  return {
    config,
    catalog: {
      currency: "vnd",
      tiers: { standard: amounts("standard"), pro: amounts("pro") },
    } satisfies BillingByokCatalog,
    foundingEndsAt: available ? campaign?.endsAt : undefined,
    protectedUntil:
      until && until > now && last?.periodEndsAt
        ? new Date(Math.min(+until, +last.periodEndsAt))
        : undefined,
  };
}
