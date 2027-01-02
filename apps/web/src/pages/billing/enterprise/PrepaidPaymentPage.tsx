// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { Trans, useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import type { BillingOrder } from "@rakazo/contracts";
import { TOP_UP_PLAN_REQUIRED } from "@rakazo/contracts";
import { followStream } from "@rakazo/core";
import { fetchFresh } from "@rakazo/core/query";
import { formatBillingAmount, formatBillingDate } from "@rakazo/i18n/billing";
import { bestEffort } from "@rakazo/logging/best-effort";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  SectionHeading,
  Skeleton,
  toast,
} from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Check, CheckCircle2, Copy, Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { PrepaidCloudTerms } from "../../../components/billing/enterprise/PrepaidCloudTerms";
import { PrepaidPriceTerms } from "../../../components/billing/enterprise/PrepaidPriceTerms";
import { VnbotWordmark } from "../../../components/VnbotWordmark";
import { botShareDestination } from "../../../lib/auth/sign-in-next";
import { paymentPath, paymentSpaceId } from "../../../lib/billing/enterprise/payment-link";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { selectedSpaceId, selectSpace } from "../../../lib/query/rpc";
import { SpaceRpcProvider, useSpaceRpc } from "../../../lib/query/space-rpc";
import { errorCode, errorText } from "../../../lib/query/user-error";
import { useEventListener } from "../../../lib/use-event-listener";

import { CompanyInvoiceForm } from "./CompanyInvoiceForm";

type CopyField = "account" | "amount" | "content";

function TransferRow({
  label,
  value,
  mono = false,
  copied = false,
  onCopy,
}: {
  label: string;
  value: string;
  mono?: boolean;
  copied?: boolean;
  onCopy?: () => void;
}) {
  const { t } = useLingui();
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 text-body-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={
            mono
              ? "truncate font-mono font-medium text-foreground"
              : "truncate font-medium text-foreground"
          }
        >
          {value}
        </span>
        {onCopy ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t`Copy ${label}`}
            onClick={onCopy}
          >
            {copied ? (
              <Check aria-hidden className="size-3.5 text-success" />
            ) : (
              <Copy aria-hidden className="size-3.5 text-muted-foreground" />
            )}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Where the deployment takes receipts, a buyer whose transfer was not confirmed can send one. */
function PaymentHelp({ order }: { order: BillingOrder }) {
  if (!order.supportUrl) return null;
  return (
    <p data-testid="prepaid-payment-help" className="text-body-sm text-muted-foreground">
      <Trans>
        Already paid but not confirmed?{" "}
        <a
          href={order.supportUrl}
          target="_blank"
          rel="noreferrer"
          className="text-foreground underline underline-offset-2"
        >
          Send us the receipt
        </a>{" "}
        with the order code {order.code}.
      </Trans>
    </p>
  );
}

/**
 * A payment link names the Space that created the order, so an order opened here is read and
 * saved in that Space whatever another tab selected since. Without one it follows this browser.
 */
export function PrepaidPaymentPage() {
  const [params] = useSearchParams();
  const spaceId = paymentSpaceId(params);
  return (
    <SpaceRpcProvider spaceId={spaceId}>
      <PaymentOrder />
    </SpaceRpcProvider>
  );
}

function PaymentOrder() {
  const { orderId = "" } = useParams();
  const [params] = useSearchParams();
  const next = botShareDestination(params.get("next"));
  const navigate = useNavigate();
  const { t, i18n } = useLingui();
  const locale = i18n.locale || "vi";
  const client = useSpaceRpc();
  const queries = useSpaceQueries();

  const [copiedField, setCopiedField] = useState<CopyField | null>(null);
  const [elapsedExpiry, setElapsedExpiry] = useState<string>();

  useTimeout(
    () => setCopiedField(null),
    copiedField !== null ? 2000 : null,
    copiedField ?? undefined,
  );

  const queryClient = useQueryClient();
  const orderOptions = useMemo(
    () => queries.billing.getOrder.queryOptions({ input: { orderId } }),
    [queries, orderId],
  );
  const orderQuery = useQuery({
    ...orderOptions,
    enabled: Boolean(orderId),
    refetchOnMount: "always",
  });
  const order = orderQuery.isFetchedAfterMount && !orderQuery.isError ? orderQuery.data : undefined;
  const payable = order?.status === "pending" || order?.status === "underpaid";
  const expiry = payable ? order.expiresAt : undefined;
  const timeLeft = expiry ? Date.parse(expiry) - Date.now() : 0;
  const refreshingExpiredQuote =
    Boolean(expiry) && orderQuery.isFetching && (timeLeft <= 0 || expiry === elapsedExpiry);
  useTimeout(
    () => setElapsedExpiry(expiry),
    orderQuery.isFetching && timeLeft > 0 && timeLeft < 2_147_483_647 ? timeLeft : null,
    expiry,
  );
  useEffect(() => {
    if (next && order?.status === "paid" && !order.refunded && !order.appliedToUpgrade)
      navigate(next, { replace: true });
  }, [next, order?.status, order?.refunded, order?.appliedToUpgrade, navigate]);
  // A read started before the transfer may still be in flight, even on the first visit.
  const refetchOrder = useCallback(() => {
    if (orderId)
      void bestEffort("refresh prepaid order status", fetchFresh(queryClient, orderOptions));
  }, [orderId, queryClient, orderOptions]);

  // The server decides whether an elapsed quote expired or still has a partial balance.
  // Older servers only send the absolute expiry. Avoid overflowing the browser timer.
  const delay = payable
    ? (order.refreshAfterMs ?? Date.parse(order.expiresAt) - orderQuery.dataUpdatedAt)
    : 0;
  useTimeout(
    refetchOrder,
    delay > 0 && delay < 2_147_483_647 ? delay + 1 : null,
    orderQuery.dataUpdatedAt,
  );

  // Realtime confirmation: refetch immediately whenever the organization's billing changes.
  useEffect(() => {
    if (!orderId) return;
    return followStream(
      (signal) => client.notifications.subscribe(undefined, { signal }),
      (frame) => {
        if (frame.type === "organizations") {
          refetchOrder();
        }
      },
    );
  }, [client, orderId, refetchOrder]);

  // Also refresh when returning from a mobile banking app or another tab.
  const refreshIfPending = () => {
    if (document.visibilityState === "hidden") return;
    refetchOrder();
  };
  useEventListener(window, "focus", refreshIfPending);
  useEventListener(document, "visibilitychange", refreshIfPending);

  function copyValue(field: CopyField, value: string) {
    void navigator.clipboard?.writeText(value).then(
      () => setCopiedField(field),
      () => undefined,
    );
  }

  const recreateOrder = useSave({
    save: (current: BillingOrder, rpc) =>
      current.credits
        ? rpc.billing.createTopUpOrder({ credits: current.credits })
        : rpc.billing.createOrder({
            tier: current.tier,
            interval: current.interval,
          }),
    stale: [orderOptions.queryKey],
    closesScreen: true,
    onSaved: (next) => {
      navigate(paymentPath(next.id, paymentSpaceId(params), params.get("next")), { replace: true });
    },
  });

  const topUpNeedsPlan =
    Boolean(order?.credits) && errorCode(recreateOrder.error) === TOP_UP_PLAN_REQUIRED;
  function openPlans() {
    const spaceId = paymentSpaceId(params);
    if (spaceId && spaceId !== selectedSpaceId() && !selectSpace(spaceId)) {
      toast.error(t`Could not switch to this space.`);
      return;
    }
    navigate(next ? `/app?plans&next=${encodeURIComponent(next)}` : "/app?plans");
  }

  const invoiceForm =
    order &&
    (payable || order.status === "paid") &&
    (!order.refunded || order.companyInvoice === "issued") ? (
      <CompanyInvoiceForm key={order.id} order={order} />
    ) : null;
  // A part-paid order stays open past its deadline, at the price of the day.
  const heldUntil =
    order && (order.refreshAfterMs ?? Date.parse(order.expiresAt) - orderQuery.dataUpdatedAt) > 0
      ? new Date(order.expiresAt).toLocaleString(locale, {
          day: "2-digit",
          month: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        })
      : null;
  const tierName = order?.tierName ?? "";
  const creditNote = order?.credit ? (
    <p data-testid="prepaid-payment-credit" className="text-body-sm text-muted-foreground">
      <Trans>
        {formatBillingAmount(order.credit, order.currency, locale)} off for the time left on your
        current plan.
      </Trans>
    </p>
  ) : null;
  const intervalLabel = order?.credits
    ? ""
    : order?.interval === "year"
      ? t`Yearly`
      : order?.interval === "month"
        ? t`Monthly`
        : "";
  const remainingAmount = order ? Math.max(0, order.amount - order.receivedAmount) : 0;
  const displayAmount =
    order?.status === "underpaid" && remainingAmount > 0 ? remainingAmount : (order?.amount ?? 0);

  return (
    <div
      data-testid="prepaid-payment-page"
      className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-10"
    >
      <div className="mb-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <img src="/icon-192.png" alt="" className="size-7 rounded-lg" />
          <VnbotWordmark variant="wordmark" className="h-5 w-auto" />
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => navigate("/app?settings=billing")}
        >
          <ArrowLeft aria-hidden className="size-4" />
          <Trans>Back</Trans>
        </Button>
      </div>

      {orderQuery.isPaused ? (
        <Card>
          <CardHeader>
            <p role="status" className="text-body text-muted-foreground">
              {t`Waiting for a connection to confirm the amount due.`}
            </p>
          </CardHeader>
          <CardContent key="order" hidden>
            {invoiceForm}
          </CardContent>
        </Card>
      ) : orderId && (!orderQuery.isFetchedAfterMount || refreshingExpiredQuote) ? (
        <Card>
          <CardHeader className="space-y-2">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-9 w-44" />
          </CardHeader>
          <CardContent key="order" className="space-y-4">
            <Skeleton className="mx-auto size-56 rounded-xl" />
            <Skeleton className="h-24 w-full" />
            {invoiceForm}
          </CardContent>
        </Card>
      ) : orderQuery.isError || !order ? (
        <Card>
          <CardContent className="space-y-4 py-8 text-center">
            <p role="alert" className="text-body text-destructive">
              {errorCode(orderQuery.error) === "CONFLICT"
                ? t`Payment details have changed. Do not transfer money for this order. Contact support.`
                : errorText(orderQuery.error, t`Payment order not found`)}
            </p>
            <Button type="button" variant="secondary" onClick={() => navigate("/app")}>
              <Trans>Back to VNBot</Trans>
            </Button>
          </CardContent>
        </Card>
      ) : order.status === "paid" ? (
        <Card data-testid="prepaid-payment-paid">
          <CardContent key="order" className="space-y-5 py-8 text-center">
            <CheckCircle2 aria-hidden className="mx-auto size-12 text-success" />
            <div className="space-y-1.5">
              <h1 className="text-heading2 font-medium">
                {order.refunded ? <Trans>Refunded</Trans> : <Trans>Payment confirmed</Trans>}
              </h1>
              <div className="flex flex-wrap items-center justify-center gap-2 text-body text-muted-foreground">
                <Badge variant="outline">{tierName}</Badge>
                <span>{intervalLabel}</span>
                <span className="tabular-nums">
                  {formatBillingAmount(order.amount, order.currency, locale)}
                </span>
              </div>
              <PrepaidPriceTerms
                total={order.amount + (order.credit ?? 0)}
                vatRatePercent={order.vatRatePercent}
                foundingMonths={order.foundingMonths}
              />
              {creditNote}
              {!order.refunded && order.receivedAmount > order.amount && (
                <p role="status" className="text-body-sm text-muted-foreground">
                  {order.credits
                    ? order.extraCredits
                      ? t`The extra amount bought additional credits.`
                      : t`We received your full transfer.`
                    : t`The extra amount extended your plan.`}
                </p>
              )}
              {order.overpaidAmount && (
                <div role="status" className="text-body-sm">
                  <p>{t`Đã nhận thừa ${order.overpaidAmount.toLocaleString("vi-VN")} đ. AIKING sẽ liên hệ để hoàn lại.`}</p>
                  {order.supportUrl ? (
                    <a
                      href={order.supportUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="underline underline-offset-2"
                    >
                      <Trans>Send us the receipt</Trans>
                    </a>
                  ) : null}
                </div>
              )}
              {order.appliedToUpgrade ? (
                <p className="text-body-sm text-muted-foreground">
                  <Trans>The remaining value of this plan went toward your upgrade.</Trans>
                </p>
              ) : order.refunded && !order.refundedPeriodContinues ? null : order.periodStartsAt &&
                new Date(order.periodStartsAt) > new Date() ? (
                <p className="text-body-sm text-muted-foreground">
                  <Trans>
                    Starts {formatBillingDate(order.periodStartsAt, locale)}, when your current plan
                    ends.
                  </Trans>
                </p>
              ) : order.periodEndsAt ? (
                <p className="text-body-sm text-muted-foreground">
                  <Trans>Active until {formatBillingDate(order.periodEndsAt, locale)}</Trans>
                </p>
              ) : null}
            </div>
            {invoiceForm}
            <Button type="button" className="w-full" onClick={() => navigate("/app")}>
              <Trans>Continue to VNBot</Trans>
            </Button>
          </CardContent>
        </Card>
      ) : order.heldAmount ? (
        <Card data-testid="prepaid-payment-checking">
          <CardHeader className="space-y-2">
            <div className="flex items-center gap-2 text-body-sm">
              <Badge variant="outline">{tierName}</Badge>
              {intervalLabel}
            </div>
            <SectionHeading as="h2" variant="heading">
              <Trans>We are checking your transfer</Trans>
            </SectionHeading>
          </CardHeader>
          <CardContent key="order" className="space-y-4 text-body-sm">
            <p>
              <Trans>
                A transfer of {formatBillingAmount(order.heldAmount, order.currency, locale)} for
                this order needs a check by hand. Please do not transfer again.
              </Trans>
            </p>
            <PaymentHelp order={order} />
            {invoiceForm}
          </CardContent>
        </Card>
      ) : order.status === "expired" ? (
        <Card>
          <CardHeader className="space-y-2">
            <div className="flex items-center gap-2 text-body-sm">
              <Badge variant="outline">{tierName}</Badge>
              {intervalLabel}
            </div>
            <h1 className="text-heading2 font-medium">{t`Payment order expired`}</h1>
          </CardHeader>
          <CardContent className="space-y-4 text-body-sm">
            <p>
              {t`If you already paid, wait for confirmation and do not transfer again. Otherwise, create a new order to see the current amount.`}
            </p>
            {recreateOrder.error ? (
              <p role="alert" className="text-destructive">
                {errorText(recreateOrder.error, t`Could not create a new payment order`)}
              </p>
            ) : null}
            {topUpNeedsPlan ? (
              <Button type="button" className="w-full" onClick={openPlans}>
                <Trans>Choose a plan</Trans>
              </Button>
            ) : (
              <Button
                type="button"
                className="w-full"
                disabled={recreateOrder.pending || orderQuery.isFetching}
                onClick={() => recreateOrder.run(order)}
              >
                {recreateOrder.pending ? (
                  <Trans>Creating order…</Trans>
                ) : (
                  <Trans>Create new payment order</Trans>
                )}
              </Button>
            )}
            <PaymentHelp order={order} />
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="space-y-2 pb-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge variant="outline">{tierName}</Badge>
                <span className="text-body-sm text-muted-foreground">{intervalLabel}</span>
              </div>
              {order.status === "underpaid" ? (
                <Badge variant="destructive">
                  <Trans>Underpaid</Trans>
                </Badge>
              ) : null}
            </div>
            <h1 className="text-display font-medium tabular-nums">
              {formatBillingAmount(displayAmount, order.currency, locale)}
            </h1>
            <PrepaidPriceTerms
              total={order.amount + (order.credit ?? 0)}
              vatRatePercent={order.vatRatePercent}
              foundingMonths={order.foundingMonths}
            />
            {order.status === "underpaid" ? (
              <p className="text-body-sm text-muted-foreground">
                <Trans>Còn thiếu {remainingAmount.toLocaleString("vi-VN")} đ</Trans>
              </p>
            ) : null}
            {creditNote}
            {order.startsAt ? (
              <p
                data-testid="prepaid-payment-starts"
                className="text-body-sm text-muted-foreground"
              >
                <Trans>
                  Starts {formatBillingDate(order.startsAt, locale)}, when your current plan ends.
                </Trans>
              </p>
            ) : order.endsTrial ? (
              <p
                data-testid="prepaid-payment-ends-trial"
                className="text-body-sm text-muted-foreground"
              >
                {t`Your plan starts and your trial ends as soon as VNBot confirms full payment.`}
              </p>
            ) : (
              <p className="text-body-sm">
                {order.credits
                  ? t`Credits được cộng ngay khi VNBot xác nhận đủ tiền.`
                  : t`Your plan starts as soon as VNBot confirms full payment.`}
              </p>
            )}
            <p className="text-pretty text-body-sm text-muted-foreground">
              <PrepaidCloudTerms />
            </p>
          </CardHeader>

          <CardContent key="order" className="space-y-5">
            {order.status === "underpaid" ? (
              <div
                role="alert"
                className="flex gap-2.5 rounded-lg border border-warning/40 bg-warning/10 p-3 text-body-sm text-foreground"
              >
                <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
                <div className="space-y-1">
                  <p className="font-medium">
                    <Trans>
                      We received{" "}
                      {formatBillingAmount(order.receivedAmount, order.currency, locale)} of{" "}
                      {formatBillingAmount(order.amount, order.currency, locale)}.
                    </Trans>
                  </p>
                  <p className="text-muted-foreground">
                    <Trans>
                      Transfer the remaining{" "}
                      {formatBillingAmount(remainingAmount, order.currency, locale)} with the same
                      transfer content below to activate your plan.
                    </Trans>
                  </p>
                </div>
              </div>
            ) : null}

            <div className="flex flex-col items-center gap-2.5">
              <div className="rounded-xl border border-border bg-white p-3 shadow-xs">
                <img
                  src={order.payment.qrUrl}
                  alt={t`Bank transfer QR code`}
                  className="size-56 object-contain"
                />
              </div>
              <p className="text-body-sm text-muted-foreground">
                <Trans>Scan with any Vietnamese banking app</Trans>
              </p>
            </div>

            <div className="divide-y divide-border rounded-lg border border-border px-3.5">
              <TransferRow label={t`Bank`} value={order.payment.bankName} />
              <TransferRow
                label={t`Account number`}
                value={order.payment.accountNumber}
                mono
                copied={copiedField === "account"}
                onCopy={() => copyValue("account", order.payment.accountNumber)}
              />
              <TransferRow label={t`Account holder`} value={order.payment.accountHolder} />
              <TransferRow
                label={t`Amount`}
                value={formatBillingAmount(displayAmount, order.currency, locale)}
                mono
                copied={copiedField === "amount"}
                onCopy={() => copyValue("amount", String(displayAmount))}
              />
              <TransferRow
                label={t`Transfer content`}
                value={order.payment.transferContent}
                mono
                copied={copiedField === "content"}
                onCopy={() => copyValue("content", order.payment.transferContent)}
              />
            </div>

            {invoiceForm}
            <div className="space-y-1 text-body-sm text-muted-foreground">
              {heldUntil ? (
                <p data-testid="prepaid-payment-held" className="text-pretty text-foreground">
                  {order.status === "underpaid" ? (
                    <Trans>
                      This price is good until {heldUntil}. After that, the amount left may change.
                    </Trans>
                  ) : (
                    <Trans>
                      This price and QR code are good until {heldUntil}. After that, create a new
                      order instead of paying with this code.
                    </Trans>
                  )}
                </p>
              ) : null}
              <p className="flex items-center gap-2">
                <Loader2 aria-hidden className="size-3.5 animate-spin" />
                <Trans>Waiting for transfer confirmation…</Trans>
              </p>
            </div>
            <PaymentHelp order={order} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
