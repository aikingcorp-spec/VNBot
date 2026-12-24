import type { BillingOrder, Prisma } from "../database/client.js";
import { orderMoneyKept } from "./credit-wallet.js";
import { lastPrepaidSpend } from "./prepaid.js";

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
    SELECT 1 FROM billing_accounts WHERE "organizationId" = ${organizationId} FOR UPDATE`;
  const moneyKept = (order: { id: string; orderCode: string }) =>
    orderMoneyKept(tx, { id: order.id, code: order.orderCode });

  if (campaign) {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${campaign},0))`;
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
    creditMinor: refunded.creditMinor,
  };
}
