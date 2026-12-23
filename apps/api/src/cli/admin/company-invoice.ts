import { vatBreakdown } from "@rakazo/contracts";
import { runAsSystem } from "@rakazo/db";
import { notifyCloudOperationsChange } from "../../auth/cloud-operations-signals.js";
import { markInvoiceIssued } from "../../billing/invoice-details.js";
import type { AdminCommand } from "./admin-command.js";
import { AdminCommandError } from "./admin-command.js";
import { publishAdminBillingChange } from "./billing-provider.js";

const orderFields = { orderCode: true, amountMinor: true, currency: true, paidAt: true } as const;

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
              const row = await prisma.billingAccountingRecord.findFirst({
                where: { orderCode: code.trim().toUpperCase(), issuedAt: null },
                select: {
                  ...orderFields,
                  tier: true,
                  interval: true,
                  periodStartsAt: true,
                  periodEndsAt: true,
                  receivedMinor: true,
                  vatRatePercent: true,
                  buyerName: true,
                  companyName: true,
                  taxId: true,
                  address: true,
                  phone: true,
                  email: true,
                },
              });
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
            const orders = await prisma.billingAccountingRecord.findMany({
              where: { issuedAt: null },
              orderBy: [{ paidAt: "asc" }, { orderId: "asc" }],
              select: orderFields,
            });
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
