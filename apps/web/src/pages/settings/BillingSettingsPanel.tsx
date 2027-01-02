import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { billingDateLabel, formatBillingPrice } from "@rakazo/i18n/billing";
import { Button, SectionHeading, Skeleton } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BillingOverview } from "../../components/billing/enterprise/BillingOverview";
import { ModelCreditsSettings } from "../../components/billing/ModelCredits";
import { Notice } from "../../components/Notice";
import { SettingsCard } from "../../components/settings/SettingsRows";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import type { RpcClient } from "../../lib/query/rpc";

/** `client` is the window's space: another tab can select another organization at any time. */
export function BillingSettingsPanel({ client }: { client: RpcClient }) {
  const { t, i18n } = useLingui();
  const locale = i18n.locale || "en";
  const queryClient = useQueryClient();
  const queries = useSpaceQueries();
  const statusRead = useQuery({
    ...queries.billing.status.queryOptions(),
    queryFn: () => client.billing.status(),
  });
  const status = statusRead.data;
  const error = statusRead.isError && !status;
  const canReadInvoices = Boolean(status?.prepaid && (status.canPay ?? status.canManage));
  const invoicesRead = useQuery({
    ...queries.billing.listInvoices.queryOptions(),
    queryFn: () => client.billing.listInvoices(),
    enabled: canReadInvoices,
  });
  // Desktop opens the URL in the system browser and this page stays, so the button comes back.
  const portal = useSave({
    save: (_, rpc) => rpc.billing.portal(),
    onSaved: ({ url }) => window.location.assign(url),
    failed: t`Could not open billing`,
  });

  const stateLabel = status
    ? status.state === "trialing"
      ? t`Trial`
      : status.state === "active"
        ? t`Active`
        : status.state === "past_due"
          ? t`Past due`
          : status.state === "canceled"
            ? t`Canceled`
            : t`Inactive`
    : null;

  const dateLabel = status ? billingDateLabel(status, locale) : null;

  const price = status?.price ? formatBillingPrice(status.price, locale) : null;
  const seats = status?.seats ?? 0;

  const refresh = async () => {
    await statusRead.refetch({ throwOnError: true });
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: queries.billing.computerUsage.queryKey(),
      }),
      ...(status?.prepaid
        ? [
            queryClient.invalidateQueries({
              queryKey: queries.billing.listInvoices.queryKey(),
            }),
          ]
        : []),
    ]);
  };

  // A deployment that sells no model credits bills only the own-key plan, so its page leads with
  // the plan, its use and its receipts.
  if (status?.prepaid || (status?.funding === "byok" && !status.creditPurchasesEnabled))
    return (
      <BillingOverview
        status={status}
        invoices={
          status.prepaid
            ? invoicesRead.data?.map((item) => ({
                id: item.id,
                number: item.code,
                issuedAt: item.paidAt ?? item.createdAt,
                amountMinor: item.amount,
                receivedAmount: item.receivedAmount,
                currency: item.currency,
                status: item.refunded ? "refunded" : item.status,
              }))
            : null
        }
        retryInvoices={
          invoicesRead.isError && !invoicesRead.data ? () => void invoicesRead.refetch() : undefined
        }
        refresh={refresh}
      />
    );

  if (status?.funding !== undefined)
    return <ModelCreditsSettings status={status} refresh={refresh} />;

  return (
    <SettingsCard data-testid="billing-settings">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          {status ? (
            <SectionHeading variant="heading">{stateLabel}</SectionHeading>
          ) : error ? null : (
            <Skeleton className="h-5 w-24" />
          )}
          {price ? (
            <p className="mt-3 flex flex-wrap gap-x-2 text-body text-foreground/75">
              <span>{price}</span>
              {seats > 1 ? (
                <span className="text-muted-foreground">
                  <Plural value={seats} one="# seat" other="# seats" />
                </span>
              ) : null}
            </p>
          ) : null}
          {dateLabel ? (
            <p className="mt-2 text-body-sm text-muted-foreground/80">{dateLabel}</p>
          ) : null}
        </div>
        {status?.canManage && status.hasCustomer ? (
          <Button
            variant="secondary"
            size="sm"
            disabled={portal.pending}
            onClick={() => portal.run()}
          >
            <Trans>Manage</Trans>
          </Button>
        ) : null}
      </div>
      {error ? (
        <Notice tone="error" className="mt-3">
          {t`Could not load billing`}
        </Notice>
      ) : null}
    </SettingsCard>
  );
}
