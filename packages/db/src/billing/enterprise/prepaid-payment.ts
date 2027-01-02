// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import type { BillingPrepaidTransfer } from "@rakazo/adapter-kit";
import { ClientError } from "@rakazo/core";
import { advisoryLock, prepaidPaymentLock } from "../../database/advisory-locks.js";
import type { BillingOrder, Prisma } from "../../database/client.js";
import { rowLockClause } from "../../database/row-locks.js";

/** Receiving accounts typed by hand may differ only in spaces or letter case. */
export function sameAccount(expected: string, received: string | null | undefined): boolean {
  return plainAccount(expected) === plainAccount(received ?? "");
}

function plainAccount(value: string) {
  return value.replace(/\s+/g, "").toUpperCase();
}

/** When the buyer paid by the bank's clock, never later than we heard of it. */
function paidAt(occurredAt: Date | null | undefined, receivedAt: Date) {
  return occurredAt && occurredAt < receivedAt ? occurredAt : receivedAt;
}

/** A second delivery ID needs its own audit trail, even if the bank reference matches. */
export async function matchPrepaidPayment(
  tx: Prisma.TransactionClient,
  order: BillingOrder | null,
  input: {
    provider: string;
    transfer: BillingPrepaidTransfer;
    matchedCode: string | null;
    unmatchedPaymentId?: string;
    now: Date;
  },
) {
  const { provider, transfer, matchedCode, unmatchedPaymentId, now } = input;
  let reportedCode = matchedCode;
  let pricedAt = now;
  if (unmatchedPaymentId) {
    if (!order) throw new ClientError("NOT_FOUND", "Không tìm thấy đơn thanh toán.");
    if (order.status === "paid") throw new ClientError("CONFLICT", "Đơn này đã được thanh toán.");
    const [payment] = await tx.$queryRaw<
      { receivedAt: Date; occurredAt: Date | null; matchedCode: string | null }[]
    >`
      SELECT "receivedAt", "occurredAt", "matchedCode" FROM billing_payments
      WHERE id = ${unmatchedPaymentId} AND provider = ${provider}
        AND outcome = 'unmatched' AND direction = 'in'
      ${rowLockClause("update")}`;
    // Read once the lock is held, so a refund that was just being recorded is seen.
    if (
      !payment ||
      (await tx.billingRefundRecord.count({ where: { paymentId: unmatchedPaymentId } }))
    )
      throw new ClientError("CONFLICT", "Khoản tiền này đã được dùng hoặc đã hoàn lại.");
    reportedCode = payment.matchedCode;
    // The buyer paid when the money arrived, not when an operator found the order.
    pricedAt = paidAt(payment.occurredAt, payment.receivedAt);
  } else {
    // The bank can report a transfer long after it was made.
    pricedAt = paidAt(transfer.occurredAt, pricedAt);
  }

  const referenceCode = transfer.referenceCode?.trim() || null;
  const paymentBase = {
    provider,
    providerEventId: transfer.providerEventId,
    matchedCode,
    amountMinor: transfer.amountMinor,
    currency: transfer.currency.toLowerCase(),
    direction: transfer.direction,
    content: transfer.content,
    referenceCode,
    gateway: transfer.gateway ?? null,
    accountNumber: transfer.accountNumber ?? null,
    occurredAt: transfer.occurredAt ?? null,
    receivedAt: now,
  };
  const savePayment = (outcome: string, orderId: string | null) =>
    unmatchedPaymentId
      ? tx.billingPayment.update({
          where: { id: unmatchedPaymentId },
          data: { orderId, matchedCode, outcome },
        })
      : tx.billingPayment.create({ data: { ...paymentBase, orderId, outcome } });

  if (referenceCode) {
    const key = JSON.stringify([provider, "reference", referenceCode]);
    await advisoryLock(tx, prepaidPaymentLock(key));
  }
  const existing = await tx.billingPayment.findFirst({
    where: {
      provider,
      providerEventId: transfer.providerEventId,
      ...(unmatchedPaymentId && { id: { not: unmatchedPaymentId } }),
    },
    select: { orderId: true },
  });
  const duplicate = (orderId: string | null) => ({
    outcome: "duplicate_event" as const,
    granted: false as const,
    orderId,
    organizationId: order && order.id === orderId ? order.organizationId : null,
  });
  if (existing) return duplicate(existing.orderId);

  // Older reports may have been stored with untrimmed bank references.
  const references = referenceCode
    ? await tx.$queryRaw<
        {
          id: string;
          orderId: string | null;
          matchedCode: string | null;
          content: string;
          amountMinor: number;
          outcome: string;
        }[]
      >`
        SELECT id, "orderId", "matchedCode", content, "amountMinor", outcome FROM billing_payments
        WHERE provider=${provider} AND direction=${transfer.direction} AND currency=${paymentBase.currency}
        AND btrim("referenceCode", E' \\t\\n\\r')=${referenceCode}
        AND outcome <> 'duplicate_event'`
    : [];
  const same = references.find(
    (p) =>
      p.id !== unmatchedPaymentId &&
      p.amountMinor === transfer.amountMinor &&
      // A manual assignment replaces the reported code. A new destination does
      // not distinguish two otherwise identical bank reports.
      ((!reportedCode && unmatchedPaymentId) ||
        p.matchedCode === reportedCode ||
        p.matchedCode === matchedCode ||
        (transfer.content.trim() && p.content === transfer.content)) &&
      (!unmatchedPaymentId || p.outcome !== "unmatched"),
  );
  if (same) {
    if (!unmatchedPaymentId) await savePayment("duplicate_event", null);
    return duplicate(same.orderId);
  }

  // The order lock serializes its reports. An unrelated entry (in particular
  // one with no memo) cannot establish that this order has received money.
  let ambiguous = !unmatchedPaymentId && references.length > 0;
  if (!unmatchedPaymentId && order && !ambiguous) {
    const [prior] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM billing_payments
      WHERE provider=${provider} AND direction='in' AND currency=${paymentBase.currency}
      AND "amountMinor"=${transfer.amountMinor} AND "matchedCode"=${matchedCode}
      AND upper(regexp_replace(coalesce("accountNumber", ''), '[[:space:]]', '', 'g'))=${plainAccount(paymentBase.accountNumber ?? "")}
      AND (${referenceCode}::text IS NULL OR "referenceCode" IS NULL OR "referenceCode" ~ '^[[:space:]]*$')
      AND (${paymentBase.occurredAt}::timestamp IS NULL OR "occurredAt" IS NULL OR
      date_trunc('minute',"occurredAt")=date_trunc('minute',${paymentBase.occurredAt}::timestamp))
      LIMIT 1`;
    ambiguous = !!prior;
  }
  if (
    ambiguous ||
    !order ||
    transfer.direction !== "in" ||
    order.currency.toLowerCase() !== transfer.currency.toLowerCase() ||
    (order.accountNumber && !sameAccount(order.accountNumber, transfer.accountNumber))
  ) {
    if (unmatchedPaymentId)
      throw new ClientError("CONFLICT", "Khoản tiền này không khớp tài khoản nhận của đơn.");
    await savePayment("unmatched", null);
    return {
      outcome: "unmatched" as const,
      granted: false as const,
      orderId: null,
      organizationId: null,
    };
  }

  if (order.status === "paid") {
    await savePayment("duplicate_order", order.id);
    return {
      outcome: "duplicate_order" as const,
      granted: false as const,
      orderId: order.id,
      organizationId: order.organizationId,
    };
  }

  return { outcome: "matched" as const, order, pricedAt, savePayment };
}

export async function lastInstalmentTime(
  tx: Prisma.TransactionClient,
  order: BillingOrder,
  pricedAt: Date,
) {
  // The last instalment by bank time determines the price, even when a report
  // arrives out of sequence. A returned instalment no longer helps pay this order.
  if (order.receivedMinor > 0) {
    const prior = await tx.billingPayment.findMany({
      where: { orderId: order.id, outcome: { in: ["applied", "underpaid"] } },
      select: {
        occurredAt: true,
        receivedAt: true,
        amountMinor: true,
        refunds: { select: { amountVnd: true } },
      },
    });
    for (const payment of prior) {
      if (payment.refunds.reduce((sum, r) => sum + r.amountVnd, 0) >= payment.amountMinor) continue;
      const at = paidAt(payment.occurredAt, payment.receivedAt);
      if (at > pricedAt) pricedAt = at;
    }
  }

  return pricedAt;
}
