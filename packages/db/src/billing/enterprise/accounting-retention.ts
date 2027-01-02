// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import { createRetentionPruner } from "../../account/security-events.js";
import { rowLockClause } from "../../database/row-locks.js";
import { runAsSystem } from "../../database/row-security.js";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { parseRetentionDays } from "../../history/retention-days.js";

export function accountingInvoiceRetentionDays(source: NodeJS.ProcessEnv = process.env) {
  return parseRetentionDays(
    "BILLING_INVOICE_RETENTION_DAYS",
    source.BILLING_INVOICE_RETENTION_DAYS,
    7,
  );
}

export function createAccountingInvoicePruner(prisma: PrismaClient, retentionDays: number) {
  return createRetentionPruner(
    "billing.invoice_details",
    (now) => pruneAccountingInvoiceDetails(prisma, retentionDays, now),
    { intervalMs: 30_000 },
  );
}

export async function pruneAccountingInvoiceDetails(
  prisma: PrismaClient,
  retentionDays: number,
  now = new Date(),
) {
  const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
  const [result] = await runAsSystem(
    "erase buyer details from issued accounting records and pending notices",
    () => prisma.$queryRaw<{ count: bigint }[]>`
      WITH due AS (
        SELECT "orderId" FROM billing_accounting_records
        WHERE "issuedAt" <= ${cutoff} AND "erasedAt" IS NULL
        ORDER BY "issuedAt", "orderId" LIMIT 500
        ${rowLockClause("update", { wait: "skipLocked" })}
      ), erased AS (
        UPDATE billing_accounting_records r
        SET "buyerName" = NULL, "companyName" = NULL, "taxId" = NULL,
          address = NULL, phone = NULL, email = NULL, "erasedAt" = ${now}
        FROM due WHERE r."orderId" = due."orderId"
        RETURNING r."orderId"
      ), cleared_notices AS (
        UPDATE billing_accounting_notices n SET body = NULL, recipient = NULL
        FROM erased WHERE n."orderId" = erased."orderId" AND n.body IS NOT NULL
      )
      SELECT count(*) AS count FROM erased`,
  );
  return Number(result?.count ?? 0);
}
