import { PLAN_MEMBER_LIMIT, PREPAID_TIERS, prepaidTierTerms } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import {
  effectiveBillingStatus,
  hasBillingAccess,
  organizationSeatCount,
} from "../billing/billing.js";
import type { Prisma } from "../database/client.js";

/** Refuses one more member than the prepaid plan, or a smaller one already paid for, takes. */
export async function requireAvailableSeat(tx: Prisma.TransactionClient, organizationId: string) {
  const billing = await tx.billingAccount.findUnique({ where: { organizationId } });
  if (!billing?.prepaid || !hasBillingAccess(effectiveBillingStatus(billing))) return;
  const plan = prepaidTierTerms(billing.byokTier ?? "standard");
  if (!plan) return;
  const seats = await organizationSeatCount(tx, organizationId);
  // A smaller plan already paid for has to fit everyone the day it starts.
  const upcoming = await tx.billingOrder.findMany({
    where: {
      organizationId,
      status: "paid",
      credits: null,
      supersededAt: null,
      periodStartsAt: { gt: new Date() },
    },
    select: { tier: true },
  });
  for (const { tier } of upcoming) {
    const next = prepaidTierTerms(tier);
    if (next && next.memberLimit < plan.memberLimit && seats >= next.memberLimit)
      throw new ClientError(
        "CONFLICT",
        `Gói ${next.name} sắp bắt đầu chỉ dành cho tối đa ${next.memberLimit} người.`,
        PLAN_MEMBER_LIMIT,
      );
  }
  if (seats < plan.memberLimit) return;
  const upgrade =
    plan === PREPAID_TIERS.standard
      ? ` Lên gói Team để làm việc cùng tối đa ${PREPAID_TIERS.pro.memberLimit} người.`
      : " Liên hệ để dùng gói Business.";
  throw new ClientError(
    "CONFLICT",
    `Gói ${plan.name} dành cho tối đa ${plan.memberLimit} người.${upgrade}`,
    PLAN_MEMBER_LIMIT,
  );
}
