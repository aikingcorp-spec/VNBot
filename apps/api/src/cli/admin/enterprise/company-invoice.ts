// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { vatBreakdown } from "@rakazo/contracts";
import type { BillingAccountingRecord } from "@rakazo/db";
import { orderFullyRefunded, Prisma, runAsSystem } from "@rakazo/db";
import { notifyCloudOperationsChange } from "../../../auth/enterprise/cloud-operations-signals.js";
import { markInvoiceIssued } from "../../../billing/enterprise/invoice-details.js";
import type { AdminCommand } from "../admin-command.js";
import { AdminCommandError } from "../admin-command.js";
import { publishAdminBillingChange } from "../billing-provider.js";

const pendingInvoice = Prisma.sql`FROM billing_accounting_records a WHERE "issuedAt" IS NULL
  AND NOT ${orderFullyRefunded(Prisma.sql`a."orderId"`, Prisma.sql`a."orderCode"`)}`;

export const companyInvoiceList: AdminCommand = {
  path: ["billing", "company-invoices"],
  usage: "[order-code]",
  flags: [],
  parse: ([code, ...rest]) =>
    rest.length
      ? null
      : async ({ prisma }) =>
          runAsSystem("read paid orders awaiting a VAT invoice", async () => {
            if (code) {
              const [row] = await prisma.$queryRaw<
                Omit<
                  BillingAccountingRecord,
                  "orderId" | "revision" | "notifiedRevision" | "issuedAt" | "erasedAt"
                >[]
              >`
                SELECT "orderCode", "amountMinor", currency, "paidAt", tier, interval,
                  "periodStartsAt", "periodEndsAt", "receivedMinor", "vatRatePercent",
                  "buyerName", "companyName", "taxId", address, phone, email
                ${pendingInvoice} AND "orderCode" = ${code.trim().toUpperCase()}`;
              if (!row)
                throw new AdminCommandError(
                  "Không tìm thấy đơn đã thanh toán đang chờ xuất hóa đơn.",
                );
              const invoice =
                row.vatRatePercent === null
                  ? row
                  : { ...row, ...vatBreakdown(row.amountMinor, row.vatRatePercent) };
              return { text: JSON.stringify(invoice), json: { invoice } };
            }
            const orders = await prisma.$queryRaw<
              Pick<BillingAccountingRecord, "orderCode" | "amountMinor" | "currency" | "paidAt">[]
            >`
              SELECT "orderCode", "amountMinor", currency, "paidAt" ${pendingInvoice}
              ORDER BY "paidAt", "orderId"`;
            return {
              text:
                orders
                  .map((o) =>
                    [o.orderCode, o.paidAt.toISOString(), o.amountMinor, o.currency].join(" "),
                  )
                  .join("\n") || "Không có đơn chờ xuất hóa đơn.",
              json: { orders },
            };
          }),
};

export const companyInvoiceIssued: AdminCommand = {
  path: ["billing", "company-invoice-issued"],
  usage: "<order-code> --confirm",
  flags: ["confirm"],
  parse: ([code, ...rest], flags) =>
    !code || rest.length || !flags.confirm
      ? null
      : async (context) => {
          const order = await markInvoiceIssued(
            context.prisma,
            code.trim().toUpperCase(),
            "server-cli",
          );
          if (!order) throw new AdminCommandError("Không tìm thấy đơn đã thanh toán.");
          if (order.changed) await notifyCloudOperationsChange(context.realtime);
          if (order.organizationId) await publishAdminBillingChange(context, order.organizationId);
          return { text: "Đã ghi nhận xuất hóa đơn.", json: { ok: true } };
        },
};
