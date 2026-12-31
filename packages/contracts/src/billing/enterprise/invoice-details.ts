// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import * as z from "zod";

const INVOICE_TAX_ID_MESSAGE =
  "Nhập mã số thuế 10 chữ số, 10 chữ số kèm đuôi chi nhánh -XXX, hoặc số CCCD 12 chữ số.";
const INVOICE_PHONE_MESSAGE = "Nhập số điện thoại Việt Nam, ví dụ 0912 345 678.";

/** One line of an invoice: a line break would let a value pose as another line of the mail. */
const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^\P{Cc}*$/u);
const requiredLine = (max: number) => line(max).pipe(z.string().min(1));

/** A 10-digit tax code, with or without its branch suffix, or a 12-digit citizen ID. */
const taxId = z
  .string()
  .max(40)
  .transform((value) => value.replace(/\s/g, ""))
  .pipe(z.string().regex(/^(?:\d{10}(?:-\d{3})?|\d{12})$/, INVOICE_TAX_ID_MESSAGE));

/** A Vietnamese mobile or landline number, stored in its domestic form. */
const phone = z
  .string()
  .max(40)
  .transform((value) => value.replace(/[\s.()-]/g, "").replace(/^\+?84(?=\d{9,10}$)/, "0"))
  .pipe(z.string().regex(/^0(?:[35789]\d{8}|2\d{9})$/, INVOICE_PHONE_MESSAGE));

const email = z.string().trim().max(254).pipe(z.email());

/** What accounting needs to issue a VAT invoice, in the order the form asks for it. */
export const InvoiceDetailsSchema = z.object({
  buyerName: requiredLine(200),
  /** Empty when the buyer is a person. */
  companyName: line(200).default(""),
  taxId,
  address: requiredLine(500),
  phone,
  email,
});
export type InvoiceDetails = z.output<typeof InvoiceDetailsSchema>;

// compat-shim(after v0.31.0): the previous release's form sends only these four fields.
const FourFieldInvoiceSchema = z.strictObject({
  companyName: requiredLine(200),
  taxId,
  address: requiredLine(500),
  email,
});

export const CompanyInvoiceRequestSchema = z.union([InvoiceDetailsSchema, FourFieldInvoiceSchema]);
export type CompanyInvoiceRequest = z.input<typeof CompanyInvoiceRequestSchema>;

/** Details as stored: a row an older release wrote has no buyer name or phone. */
export const SavedInvoiceDetailsSchema = z.object({
  buyerName: z.string().optional(),
  companyName: z.string().optional(),
  taxId: z.string().optional(),
  address: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().optional(),
});
export type SavedInvoiceDetails = z.infer<typeof SavedInvoiceDetailsSchema>;
