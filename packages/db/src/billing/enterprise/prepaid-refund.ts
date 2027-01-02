// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import { ClientError } from "@rakazo/core";
import { advisoryLock, prepaidCampaignLock } from "../../database/advisory-locks.js";
import type { BillingOrder, Prisma } from "../../database/client.js";
import { rowLockClause } from "../../database/row-locks.js";
import { orderMoneyKept } from "./credit-wallet.js";
import { addBillingPeriod, lastPrepaidSpend, prepaidExtraMinutes } from "./prepaid.js";

async function requireUpgradeRefund(
  tx: Prisma.TransactionClient,
  refunded: BillingOrder,
  now: Date,
) {
  const { organizationId } = refunded;
  // A superseded period cannot be taken back independently while its value
  // is still in a live upgrade. Work backwards through any chain of upgrades.
  if (refunded.supersededAt) {
    const upgrade = await tx.billingOrder.findFirst({
      where: {
        organizationId,
        status: "paid",
        supersededAt: null,
        creditMinor: { gt: 0 },
        periodEndsAt: { gt: now },
      },
      select: { orderCode: true },
    });
    if (upgrade)
      throw new ClientError(
        "CONFLICT",
        `Giá trị đơn này đã chuyển sang đơn nâng cấp ${upgrade.orderCode}. Hãy xử lý hoàn đơn nâng cấp trước.`,
      );
  }
}

/**
 * Ends what a fully refunded plan order still gives, and gives up its campaign place once no other
 * payment for that campaign is kept. Paid periods follow one another, so they end from the last one
 * back: a refunded period with a kept one after it runs on until that one is refunded too.
 */
export async function endRefundedPlan(
  tx: Prisma.TransactionClient,
  orderId: string,
  now = new Date(),
) {
  const refunded = await tx.billingOrder.findUnique({ where: { id: orderId } });
  if (refunded?.status !== "paid" || refunded.credits !== null) return null;
  const { organizationId, campaign } = refunded;
  await tx.$queryRaw`
    SELECT 1 FROM billing_accounts WHERE "organizationId" = ${organizationId} ${rowLockClause("update")}`;
  const moneyKept = (order: { id: string; orderCode: string }) =>
    orderMoneyKept(tx, { id: order.id, code: order.orderCode });

  await requireUpgradeRefund(tx, refunded, now);

  if (campaign) {
    await advisoryLock(tx, prepaidCampaignLock(campaign));
    const paid = await tx.billingOrder.findMany({
      where: { organizationId, campaign, status: "paid" },
      select: { id: true, orderCode: true },
    });
    const kept = await Promise.all(paid.map(moneyKept));
    if (kept.every((amount) => amount <= 0))
      await tx.$executeRaw`
        DELETE FROM billing_campaign_redemptions
        WHERE campaign = ${campaign} AND "organizationId" = ${organizationId}`;
  }

  const periods = await tx.billingOrder.findMany({
    where: {
      organizationId,
      status: "paid",
      credits: null,
      supersededAt: null,
      periodEndsAt: { gt: now },
    },
    orderBy: { periodEndsAt: "asc" },
  });
  const ended: BillingOrder[] = [];
  for (let last = periods.at(-1); last && (await moneyKept(last)) <= 0; last = periods.at(-1)) {
    ended.push(last);
    periods.pop();
  }
  const endsAt = periods.at(-1)?.periodEndsAt ?? null;
  if (ended.length) {
    // Open quotes that deducted this plan's value must not keep the deduction.
    const supersededAt = new Date(
      Math.max(now.getTime(), (await lastPrepaidSpend(tx, organizationId)) + 1),
    );
    for (const { id, periodStartsAt } of ended)
      await tx.billingOrder.update({
        where: { id },
        data: {
          supersededAt,
          periodEndsAt: periodStartsAt && periodStartsAt > now ? periodStartsAt : now,
        },
      });
    await tx.billingAccount.update({
      where: { organizationId },
      data: { currentPeriodEndsAt: endsAt ?? now, syncedAt: now },
    });
  }
  return {
    organizationId,
    ended: ended.length > 0,
    /** When the plan that is left ends, or null when none is. */
    endsAt,
    /** The later order that keeps this one's period running. */
    keptBy: periods.some(({ id }) => id === orderId) ? periods.at(-1)!.orderCode : null,
    /** Value of an earlier plan this order used up, which its own refund does not return. */
    creditMinor: refunded.creditMinor + refunded.surplusCreditMinor,
  };
}

/** Remove the tail bought by this refund. Keep later periods contiguous and their lengths intact. */
export async function refundSurplusMinutes(
  tx: Prisma.TransactionClient,
  order: BillingOrder,
  kept: number,
  returned: number,
  now = new Date(),
) {
  const { organizationId, periodStartsAt: start, periodEndsAt: end, amountMinor } = order;
  if (!start || !end) return null;
  await requireUpgradeRefund(tx, order, now);
  const regularEnd = order.regularMinutes
    ? new Date(+start + order.regularMinutes * 60_000)
    : addBillingPeriod(start, order.interval === "year" ? "year" : "month");
  const bonus = (money: number) =>
    prepaidExtraMinutes(
      start,
      regularEnd,
      amountMinor + order.creditMinor,
      money - amountMinor + order.surplusCreditMinor,
    );
  const minutes = bonus(kept + returned) - bonus(kept);
  if (minutes <= 0) return null;
  const unused = order.supersededAt ? 0 : Math.max(0, +end - Math.max(+regularEnd, +now));
  const removed = Math.min(unused, minutes * 60_000);
  const changed = [];
  if (removed > 0) {
    const later = await tx.billingOrder.findMany({
      where: { organizationId, status: "paid", supersededAt: null, periodStartsAt: { gte: end } },
      orderBy: { periodStartsAt: "asc" },
    });
    for (const period of [order, ...later]) {
      const startsAt =
        period.id === order.id ? undefined : new Date(+period.periodStartsAt! - removed);
      const endsAt = new Date(+period.periodEndsAt! - removed);
      const originalStart = period.periodStartsAt!;
      const regularMinutes =
        period.regularMinutes ??
        (+addBillingPeriod(originalStart, period.interval === "year" ? "year" : "month") -
          +originalStart) /
          60_000;
      await tx.billingOrder.update({
        where: { id: period.id },
        data: { periodStartsAt: startsAt, periodEndsAt: endsAt, regularMinutes },
      });
      await tx.billingAccountingRecord.updateMany({
        where: { orderId: period.id, issuedAt: null },
        data: {
          periodStartsAt: startsAt,
          periodEndsAt: endsAt,
          ...(startsAt && { revision: { increment: 1 } }),
        },
      });
      changed.push({ organizationId, orderId: period.id, startsAt, endsAt });
    }
    await tx.billingAccount.update({
      where: { organizationId },
      data: { currentPeriodEndsAt: changed.at(-1)!.endsAt, syncedAt: now },
    });
  }
  return { changed, removedMinutes: removed / 60_000, usedMinutes: minutes - removed / 60_000 };
}
