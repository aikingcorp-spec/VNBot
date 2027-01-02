// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import type { BillingOrder, CompanyInvoiceRequest, SavedInvoiceDetails } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { orderFullyRefunded, Prisma, rowLockClause, runAsSystem } from "@rakazo/db";

export async function saveInvoiceDetails(
  prisma: PrismaClient,
  organizationId: string,
  orderId: string,
  details: CompanyInvoiceRequest,
  schedule?: (tx: Prisma.TransactionClient, orderId: string) => Promise<string | undefined>,
) {
  return runAsSystem("save billing invoice details", () =>
    prisma.$transaction(async (tx) => {
      // The settlement and issue paths lock this same order before reading invoice details.
      const [order] = await tx.$queryRaw<{ status: string }[]>`
        SELECT status FROM billing_orders
        WHERE id = ${orderId} AND "organizationId" = ${organizationId}
          AND (status IN ('paid', 'underpaid') OR (status = 'pending' AND "expiresAt" > CURRENT_TIMESTAMP))
        ${rowLockClause("update")}`;
      if (!order) throw unavailable();
      const [closed] = await tx.$queryRaw<{ orderId: string }[]>`
        SELECT "orderId" FROM billing_accounting_records a
        WHERE "orderId" = ${orderId} AND ("issuedAt" IS NOT NULL OR
          ${orderFullyRefunded(Prisma.sql`a."orderId"`, Prisma.sql`a."orderCode"`)})`;
      if (closed) throw unavailable();

      const buyerName = "buyerName" in details ? details.buyerName : undefined;
      const phone = "phone" in details ? details.phone : undefined;
      const { companyName = "", taxId, address, email } = details;
      const changed = await tx.$executeRaw`
        INSERT INTO company_invoice_requests
          ("orderId", "buyerName", "companyName", "taxId", address, phone, email, "updatedAt")
        VALUES (${orderId}, ${buyerName ?? null}, ${companyName}, ${taxId}, ${address},
          ${phone ?? null}, ${email}, statement_timestamp())
        ON CONFLICT ("orderId") DO UPDATE SET
          "buyerName" = COALESCE(excluded."buyerName", company_invoice_requests."buyerName"),
          "companyName" = excluded."companyName", "taxId" = excluded."taxId",
          address = excluded.address, phone = COALESCE(excluded.phone, company_invoice_requests.phone),
          email = excluded.email, "updatedAt" = excluded."updatedAt"
        WHERE company_invoice_requests."issuedAt" IS NULL`;
      if (!changed) throw unavailable();
      return order.status === "paid" ? schedule?.(tx, orderId) : undefined;
    }),
  );
}

/**
 * Erases the buyer details kept to fill in the next order. An order whose invoice is still to be
 * issued keeps its own. Accounting's record of a paid order is a separate copy with its own expiry.
 */
export function eraseSavedInvoiceDetails(prisma: PrismaClient, organizationId: string) {
  return runAsSystem(
    "erase the invoice details an organization saved",
    () => prisma.$executeRaw`
      DELETE FROM company_invoice_requests r
      USING billing_orders o LEFT JOIN billing_accounting_records a ON a."orderId" = o.id
      WHERE r."orderId" = o.id AND o."organizationId" = ${organizationId}
        AND (COALESCE(r."issuedAt", a."issuedAt") IS NOT NULL
          OR NOT (o.status IN ('paid', 'underpaid')
            OR (o.status = 'pending' AND o."expiresAt" > CURRENT_TIMESTAMP))
          OR ${orderFullyRefunded(Prisma.sql`o.id`, Prisma.sql`o."orderCode"`)})`,
  );
}

export function markInvoiceIssued(prisma: PrismaClient, orderCode: string, actorEmail?: string) {
  return runAsSystem("mark a paid invoice issued", () =>
    prisma.$transaction(async (tx) => {
      const [live] = await tx.$queryRaw<{ id: string; organizationId: string }[]>`
        SELECT id, "organizationId" FROM billing_orders
        WHERE "orderCode" = ${orderCode} AND status = 'paid'
        ${rowLockClause("update")}`;
      // Keep the invoice-edit lock order, including when the original order was deleted.
      const [record] = await tx.$queryRaw<{ orderId: string; issuedAt: Date | null }[]>`
        SELECT "orderId", "issuedAt" FROM billing_accounting_records
        WHERE "orderCode" = ${orderCode} ${rowLockClause("update")}`;
      if (!record) return undefined;
      if (record.issuedAt) return { organizationId: live?.organizationId, changed: false };
      // Recording a refund holds the same accounting record.
      const [money] = await tx.$queryRaw<{ refunded: boolean }[]>`
        SELECT ${orderFullyRefunded(Prisma.sql`${record.orderId}`, Prisma.sql`${orderCode}`)} AS refunded`;
      if (money?.refunded)
        throw new ClientError("CONFLICT", "Đơn này đã hoàn tiền nên không xuất hóa đơn.");
      if (live) {
        await tx.$executeRaw`
          UPDATE company_invoice_requests SET "issuedAt" = statement_timestamp()
          WHERE "orderId" = ${live.id} AND "issuedAt" IS NULL`;
      }
      // The request trigger fills this when there was a request.
      await tx.$executeRaw`
        UPDATE billing_accounting_records SET "issuedAt" = statement_timestamp()
        WHERE "orderCode" = ${orderCode} AND "issuedAt" IS NULL`;
      if (actorEmail) {
        await tx.cloudOperationsEvent.create({
          data: { actorEmail, action: "invoiceIssued", target: orderCode },
        });
      }
      return { organizationId: live?.organizationId, changed: true };
    }),
  );
}

function unavailable() {
  return new ClientError("CONFLICT", "Đơn không còn nhận yêu cầu hóa đơn.");
}

export async function readOrderInvoice(
  prisma: PrismaClient,
  organizationId: string,
  orderId: string,
): Promise<Pick<BillingOrder, "companyInvoice" | "invoiceDetails" | "invoiceIssuedAt">> {
  return runAsSystem("read billing invoice details for a managed organization", async () => {
    const [invoice] = await prisma.$queryRaw<
      (Record<keyof SavedInvoiceDetails, string | null> & {
        requested: boolean | null;
        issuedAt: Date | null;
      })[]
    >`
      SELECT COALESCE(a."issuedAt", CASE WHEN i."orderId" = o.id THEN i."issuedAt" END) AS "issuedAt", i."orderId" = o.id AS requested,
        i."buyerName", i."companyName", i."taxId", i.address, i.phone, i.email
      FROM billing_orders o
      LEFT JOIN billing_accounting_records a ON a."orderId" = o.id
      LEFT JOIN LATERAL (
        SELECT r.* FROM company_invoice_requests r
        JOIN billing_orders own ON own.id = r."orderId" AND own."organizationId" = o."organizationId"
        WHERE r."orderId" = o.id OR a."issuedAt" IS NULL
        ORDER BY (r."orderId" = o.id) DESC, r."updatedAt" DESC, r."orderId" DESC
        LIMIT 1
      ) i ON true
      WHERE o.id = ${orderId} AND o."organizationId" = ${organizationId}
        AND (a."issuedAt" IS NOT NULL OR o.status <> 'paid' OR NOT ${orderFullyRefunded(Prisma.sql`o.id`, Prisma.sql`o."orderCode"`)})`;
    if (!invoice) return {};
    const { issuedAt, requested, buyerName, companyName, taxId, address, phone, email } = invoice;
    return {
      ...(issuedAt
        ? { companyInvoice: "issued" as const, invoiceIssuedAt: issuedAt.toISOString() }
        : requested
          ? { companyInvoice: "requested" as const }
          : {}),
      ...(email !== null && {
        invoiceDetails: {
          buyerName: buyerName ?? undefined,
          companyName: companyName ?? undefined,
          taxId: taxId ?? undefined,
          address: address ?? undefined,
          phone: phone ?? undefined,
          email,
        },
      }),
    };
  });
}
