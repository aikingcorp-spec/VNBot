-- Only pending invoices follow outstanding cash. Issued invoices are immutable.
WITH kept AS (
  SELECT a."orderId", sum(p."amountMinor" - COALESCE((
    SELECT sum(r."amountVnd") FROM billing_refund_records r WHERE r."paymentId" = p.id
  ), 0))::integer AS amount
  FROM billing_accounting_records a
  JOIN billing_payments p ON p."orderId" = a."orderId"
    OR (p."orderId" IS NULL AND p."matchedCode" = a."orderCode")
  WHERE a."issuedAt" IS NULL AND p.outcome IN ('applied', 'underpaid')
  GROUP BY a."orderId"
)
UPDATE billing_accounting_records a
SET "amountMinor" = kept.amount, revision = a.revision + 1
FROM kept
WHERE a."orderId" = kept."orderId" AND a."issuedAt" IS NULL
  AND a."amountMinor" <> kept.amount;
