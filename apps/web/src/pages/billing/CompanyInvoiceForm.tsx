import { useLingui } from "@lingui/react/macro";
import type { BillingOrder, InvoiceDetails } from "@rakazo/contracts";
import { InvoiceDetailsSchema } from "@rakazo/contracts";
import { Button, Input, Label } from "@rakazo/ui-web";
import { useState } from "react";
import { useSave, useSpaceQueries } from "../../lib/query/query";

export function CompanyInvoiceForm({ order }: { order: BillingOrder }) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const [errors, setErrors] = useState<Partial<Record<keyof InvoiceDetails, string>>>({});
  const save = useSave({
    save: (details: InvoiceDetails, client) =>
      client.billing.requestCompanyInvoice({ orderId: order.id, details }),
    stale: [queries.billing.getOrder.queryKey({ input: { orderId: order.id } })],
  });
  const fields = [
    { name: "buyerName", label: t`Buyer name`, error: t`Enter the buyer name.`, maxLength: 200 },
    {
      name: "companyName",
      label: t`Organization name`,
      help: t`Leave blank if buying as an individual`,
      error: t`Check the organization name.`,
      maxLength: 200,
    },
    {
      name: "taxId",
      label: t`Tax code or citizen ID`,
      error: t`Enter a 10-digit tax code, a 10-digit tax code with a -XXX branch suffix, or a 12-digit citizen ID.`,
      maxLength: 40,
    },
    { name: "address", label: t`Address`, error: t`Enter the billing address.`, maxLength: 500 },
    {
      name: "phone",
      label: t`Phone number`,
      error: t`Enter a Vietnamese phone number.`,
      maxLength: 40,
      type: "tel",
    },
    {
      name: "email",
      label: t({ message: "Email", context: "VAT invoice field" }),
      error: t`Enter a valid email address to receive the invoice.`,
      maxLength: 254,
      type: "email",
    },
  ] as const;

  const issued = order.companyInvoice === "issued";
  const issueDate = order.invoiceIssuedAt
    ? new Intl.DateTimeFormat(i18n.locale, {
        dateStyle: "medium",
        timeZone: "Asia/Ho_Chi_Minh",
      }).format(new Date(order.invoiceIssuedAt))
    : undefined;
  return (
    <details className="text-body-sm">
      <summary>
        {issued
          ? issueDate
            ? t`Invoice issued on ${issueDate}`
            : t`Invoice issued`
          : order.companyInvoice === "requested"
            ? t`VAT invoice details saved`
            : t`I need a VAT invoice`}
      </summary>
      <form
        key={issued ? "issued" : "draft"}
        className="mt-3 space-y-3"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (issued) return;
          const details = InvoiceDetailsSchema.safeParse(
            Object.fromEntries(new FormData(event.currentTarget)),
          );
          if (details.success) {
            setErrors({});
            save.run(details.data);
            return;
          }
          const fieldErrors = details.error.flatten().fieldErrors;
          setErrors(
            Object.fromEntries(
              fields
                .filter(({ name }) => fieldErrors[name])
                .map(({ name, error }) => [name, error]),
            ),
          );
          const first = fields.find(({ name }) => fieldErrors[name]);
          if (first)
            (event.currentTarget.elements.namedItem(first.name) as HTMLInputElement).focus();
        }}
      >
        {fields.map((field) => {
          const { name, label, maxLength } = field;
          const id = name === "companyName" ? "invoice-company" : `invoice-${name}`;
          const help = "help" in field && !issued ? field.help : undefined;
          const description = [help && `${id}-help`, !issued && errors[name] && `${id}-error`]
            .filter(Boolean)
            .join(" ");
          return (
            <div key={name} className="space-y-1">
              <Label htmlFor={id}>{label}</Label>
              <Input
                id={id}
                name={name}
                type={"type" in field ? field.type : "text"}
                maxLength={maxLength}
                required={!issued && name !== "companyName"}
                readOnly={issued}
                defaultValue={order.invoiceDetails?.[name]}
                aria-invalid={!issued && !!errors[name]}
                aria-describedby={description || undefined}
              />
              {help && (
                <p id={`${id}-help`} className="text-muted-foreground">
                  {help}
                </p>
              )}
              {!issued && errors[name] && (
                <p id={`${id}-error`} role="alert" className="text-destructive">
                  {errors[name]}
                </p>
              )}
            </div>
          );
        })}
        {save.error && !issued && (
          <p role="alert">{t`Could not save the VAT invoice details. Please try again.`}</p>
        )}
        {!issued && (
          <Button type="submit" variant="outline" disabled={save.pending}>
            {t`Save invoice details`}
          </Button>
        )}
      </form>
    </details>
  );
}
