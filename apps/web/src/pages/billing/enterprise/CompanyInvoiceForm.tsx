// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { useLingui } from "@lingui/react/macro";
import type { BillingOrder, InvoiceDetails } from "@rakazo/contracts";
import { InvoiceDetailsSchema } from "@rakazo/contracts";
import { Button, FieldError, Input, Label } from "@rakazo/ui-web";
import { useState } from "react";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { useSave, useSpaceQueries } from "../../../lib/query/query";

export function CompanyInvoiceForm({ order }: { order: BillingOrder }) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const [errors, setErrors] = useState<Partial<Record<keyof InvoiceDetails, string>>>({});
  const save = useSave({
    save: (details: InvoiceDetails, client) =>
      client.billing.requestCompanyInvoice({ orderId: order.id, details }),
    stale: [queries.billing.getOrder.queryKey({ input: { orderId: order.id } })],
  });
  const [confirmingErase, setConfirmingErase] = useState(false);
  const [erased, setErased] = useState(false);
  const erase = useSave({
    save: (_: undefined, client) => client.billing.eraseInvoiceDetails(),
    stale: [queries.billing.getOrder.key()],
    onSaved: () => {
      setConfirmingErase(false);
      setErrors({});
      setErased(true);
    },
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
  const issuedLabel = issueDate ? t`Invoice issued on ${issueDate}` : t`Invoice issued`;
  if (issued && !order.invoiceDetails) return <p className="text-body-sm">{issuedLabel}</p>;
  // An invoice still to be issued needs its details, so only the copies kept for later can go.
  const erasable = Boolean(order.invoiceDetails) && order.companyInvoice !== "requested";
  // The fields keep their text until they mount again, once the order comes back without details.
  const cleared = erased && !order.invoiceDetails;
  return (
    <details className="text-body-sm">
      <summary>
        {issued
          ? issuedLabel
          : order.companyInvoice === "requested"
            ? t`VAT invoice details saved`
            : t`I need a VAT invoice`}
      </summary>
      <form
        key={issued ? "issued" : cleared ? "cleared" : "draft"}
        className="mt-3 space-y-3 text-left"
        noValidate
        onChange={() => {
          if (!save.pending && save.input) save.reset();
        }}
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
                <FieldError id={`${id}-error`}>{errors[name]}</FieldError>
              )}
            </div>
          );
        })}
        {save.error && !issued && (
          <p role="alert">{t`Could not save the VAT invoice details. Please try again.`}</p>
        )}
        {!issued && (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="outline" disabled={save.pending}>
              {t`Save invoice details`}
            </Button>
            {!save.pending && !save.error && save.input && (
              <span role="status" className="text-muted-foreground">
                {t`VAT invoice details saved`}
              </span>
            )}
          </div>
        )}
        {erasable && (
          <Button type="button" variant="ghost" onClick={() => setConfirmingErase(true)}>
            {t`Delete saved details`}
          </Button>
        )}
      </form>
      <ConfirmDialog
        open={confirmingErase}
        onCancel={() => setConfirmingErase(false)}
        title={t`Delete the saved invoice details?`}
        description={t`Your next order will not be filled in for you. Orders still waiting for an invoice keep their details until it is issued.`}
        error={erase.error && t`Could not delete the invoice details. Please try again.`}
        confirmLabel={t`Delete`}
        busy={erase.pending}
        onConfirm={() => erase.run(undefined)}
      />
    </details>
  );
}
