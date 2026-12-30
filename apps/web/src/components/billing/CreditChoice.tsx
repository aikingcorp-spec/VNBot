import { Trans, useLingui } from "@lingui/react/macro";
import { useNow } from "@rakazo/chat-ui/hooks";
import type { BillingStatus, ByokInterval, ByokTier } from "@rakazo/contracts";
import {
  billingPortalOffered,
  COMPUTER_SIZE_SPECS,
  DEFAULT_MONTHLY_CREDIT_AMOUNT,
  ModelCreditAmountSchema,
  PLAN_CURRENCY,
  PLAN_MEMBER_LIMIT,
  PREPAID_PLAN_WORTH_MORE,
  prepaidContinuationAvailable,
} from "@rakazo/contracts";
import { subscribedTier, VNBOT_HELP } from "@rakazo/core";
import { formatBillingAmount, formatMonthlyPrice } from "@rakazo/i18n/billing";
import { isBillingUnavailable } from "@rakazo/i18n/user-error";
import { bestEffort } from "@rakazo/logging/best-effort";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  SectionHeading,
  toast,
} from "@rakazo/ui-web";
import { Disclosure } from "@rakazo/ui-web/components/ui/disclosure";
import { cn } from "@rakazo/ui-web/lib/utils";
import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { Fragment, useEffect, useRef, useState } from "react";
import { botShareDestination } from "../../lib/auth/sign-in-next";
import { useSignOut } from "../../lib/auth/sign-out";
import { usePaymentPath } from "../../lib/billing/enterprise/payment-link";
import { desktopBridge } from "../../lib/platform/desktop";
import type { RpcClient } from "../../lib/query/rpc";
import { rpc } from "../../lib/query/rpc";
import { errorCode, errorText } from "../../lib/query/user-error";
import { VNBOT_CATALOG_URL, VNBOT_CONTACT_URL, VNBOT_DOWNLOAD_URL } from "../../lib/vnbot-links";
import { AccountMenu } from "../account/AccountMenu";
import { InfoTooltip } from "../InfoTooltip";
import { VnbotWordmark } from "../VnbotWordmark";
import { PlanGifts, useCommerceBenefits } from "./enterprise/Benefits";
import { ContinuePrepaid } from "./enterprise/ContinuePrepaid";
import { DemoCheckout } from "./enterprise/DemoCheckout";
import { PhoneTrialDialog, PhoneTrialTerms } from "./enterprise/PhoneTrialDialog";
import { PlanChoiceError } from "./enterprise/PlanChoiceError";
import { PrepaidCloudTerms } from "./enterprise/PrepaidCloudTerms";
import {
  PricingBanner,
  PricingExtras,
  PricingPlans,
  PricingSpecs,
} from "./enterprise/PricingShowcase";
import { planText } from "./enterprise/plan-text";
import type { CreditAmount } from "./PlanControls";
import { ByokIntervalToggle, ByokTierSelect, CreditAmountSelect } from "./PlanControls";

/** A checked line on a plan, with more about it behind an info button when it needs it. */
type PlanFeature = string | { text: string; info: { label: string; text: string } };

/** One plan to choose: its name, price, what it includes and the button that picks it. */
function PlanCard({
  title,
  titleAction,
  price,
  detail,
  features,
  action,
  commerce,
  highlighted = false,
}: {
  title: ReactNode;
  /** Beside the title, in a row as tall as a segmented toggle so cards side by side line up. */
  titleAction?: ReactNode;
  price: ReactNode;
  detail?: ReactNode;
  features: PlanFeature[];
  action: ReactNode;
  commerce?: ReactNode;
  highlighted?: boolean;
}) {
  return (
    <Card className={highlighted ? "ring-2 ring-primary" : undefined}>
      <CardHeader className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <SectionHeading as="h2" variant="heading">
          {title}
        </SectionHeading>
        {titleAction}
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4">
        {price}
        {detail ? <p className="text-body text-muted-foreground">{detail}</p> : null}
        {commerce !== undefined && (
          <SectionHeading variant="label">
            <Trans>What’s included</Trans>
          </SectionHeading>
        )}
        <ul className="space-y-3 text-body">
          {features.map((feature) => {
            const text = typeof feature === "string" ? feature : feature.text;
            return (
              <li key={text} className="flex gap-2">
                <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span className="text-pretty">{planText(text)}</span>
                {typeof feature === "string" ? null : (
                  <InfoTooltip label={feature.info.label}>{feature.info.text}</InfoTooltip>
                )}
              </li>
            );
          })}
        </ul>
        {commerce}
      </CardContent>
      <CardFooter className="border-t-0 bg-transparent">{action}</CardFooter>
    </Card>
  );
}

/** "$12 / month", the way a plan card shows its price. */
function MonthlyPrice({ cents, currency = "usd" }: { cents: number; currency?: string }) {
  const { i18n } = useLingui();
  return (
    <p className="flex items-baseline gap-1">
      <span data-plan-price className="text-display font-medium tracking-tight">
        {formatBillingAmount(cents, currency, i18n.locale)}
      </span>
      <span className="text-body text-muted-foreground">
        <Trans>/ month</Trans>
      </span>
    </p>
  );
}

export function CreditChoice({
  openBilling,
  status,
  client,
  dismissible = false,
  billingEnabled,
  onTrialStarted,
  initialTier = "standard",
  initialInterval,
}: {
  openBilling?: (url: string, target: "checkout" | "portal") => void;
  status: BillingStatus;
  client: RpcClient;
  dismissible?: boolean;
  billingEnabled?: boolean;
  onTrialStarted?: () => void;
  initialTier?: ByokTier;
  initialInterval?: ByokInterval;
}) {
  const { t, i18n } = useLingui();
  const features = [
    t`Bots and browser automation`,
    t`Scheduled routines`,
    t`Web, desktop and mobile`,
  ];
  const trialDays = status.trialDays;
  // A deployment that sells no model credits offers only the own-key plan, so it shows one card
  // per tier instead of the own-key and credits pair.
  const tierChoice =
    !status.creditPurchasesEnabled && (status.byokTiers?.length ?? 0) >= (status.prepaid ? 1 : 2);
  const [amount, setAmount] = useState<CreditAmount>(DEFAULT_MONTHLY_CREDIT_AMOUNT);
  const [chosenInterval, setByokInterval] = useState<ByokInterval>(
    () =>
      initialInterval ??
      (status.prepaid
        ? (new URLSearchParams(window.location.search).get("interval") ??
            (status.state === "active" ? status.byokInterval : null)) === "year"
          ? "year"
          : "month"
        : "year"),
  );
  const tiers = status.byokTiers ?? [];
  const [chosenTier, setTier] = useState(initialTier);
  const tier = tiers.some((candidate) => candidate.tier === chosenTier) ? chosenTier : "standard";
  const offer = tiers.find((candidate) => candidate.tier === tier);
  const monthlyCents = offer?.monthlyPriceCents ?? status.byokPriceCents;
  const annualCents = offer ? offer.annualPriceCents : status.byokAnnualPriceCents;
  // A tier offered monthly only bills monthly whatever was picked before.
  const supportsAnnual = tierChoice
    ? tiers.some((candidate) => candidate.annualPriceCents != null)
    : Boolean(annualCents);
  const interval = supportsAnnual ? chosenInterval : "month";
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [membersOffered, setMembersOffered] = useState(false);
  const [checkoutUnavailable, setCheckoutUnavailable] = useState(false);
  const unavailable =
    billingEnabled === false || checkoutUnavailable || (status.prepaid && !tierChoice);
  const [phoneTrialOpen, setPhoneTrialOpen] = useState(false);
  const { logOut, signingOut } = useSignOut("/sign-in", (message) => toast.error(message));

  // A choice that answers after the plans were closed must not leave the app.
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);
  function go(url: string, target: "checkout" | "portal" = "checkout") {
    if (closed.current) return;
    if (openBilling) openBilling(url, target);
    else window.location.assign(url);
  }
  // Reported once, as first shown, and only when required: opened from the app it is not a
  // first plan choice.
  useEffect(() => {
    if (dismissible) return;
    void bestEffort(
      "report the plans screen",
      Promise.resolve().then(() =>
        rpc.analytics.screen({
          screen: "plans",
          surface: desktopBridge() ? "desktop" : "web",
        }),
      ),
    );
  }, []);
  const payAt = usePaymentPath();
  async function choose(ownKey: boolean, tier?: ByokTier) {
    if (unavailable) return;
    setPending(true);
    setError(null);
    const target = desktopBridge() ? { client: "desktop" as const } : undefined;
    const terms = { ...target, interval, ...(tier ? { tier } : {}) };
    try {
      if (ownKey && status.prepaid && tier) {
        const order = await client.billing.createOrder({ tier, interval });
        const next = botShareDestination(new URLSearchParams(window.location.search).get("next"));
        go(payAt(order.id, next));
        return;
      }
      if (ownKey && status.byokFreeUntil) {
        go((await client.billing.checkout(terms)).url);
      } else if (ownKey) {
        const { url } = await client.billing.selectFunding({ funding: "byok", ...terms });
        go(url ?? "/onboarding");
      } else {
        const { url } = await client.billing.purchaseCredits({
          ...target,
          amountCents: amount,
          monthly: true,
        });
        go(url);
      }
    } catch (cause) {
      if (isBillingUnavailable(cause)) {
        setCheckoutUnavailable(true);
        return;
      }
      const tooManyPeople = errorCode(cause) === PLAN_MEMBER_LIMIT;
      setMembersOffered(tooManyPeople);
      if (tooManyPeople) return setError(errorText(cause, t`Could not open billing`));
      setError(
        errorCode(cause) === PREPAID_PLAN_WORTH_MORE
          ? t`Your current plan is worth more than this one. Choose a yearly plan, or switch when it ends.`
          : errorText(cause, t`Could not open billing`),
      );
    } finally {
      // Desktop opens the URL in the system browser and this page stays, so re-enable.
      setPending(false);
    }
  }
  async function openPortal() {
    setPending(true);
    try {
      go((await client.billing.portal()).url, "portal");
    } catch {
      toast.error(t`Could not open billing`);
    } finally {
      setPending(false);
    }
  }
  const showcase = status.cloudPricing && !unavailable && tierChoice;
  const continuation =
    !unavailable && prepaidContinuationAvailable(status) ? (
      <ContinuePrepaid
        status={status}
        onPlans={() =>
          document.getElementById("prepaid-plan-options")?.scrollIntoView({ block: "start" })
        }
      />
    ) : null;
  const accountMenu = dismissible ? null : (
    <AccountMenu
      disabled={pending}
      signingOut={signingOut}
      onLogOut={() => void logOut()}
      className={showcase ? "static" : undefined}
    />
  );
  return (
    <div
      data-testid="billing-paywall"
      className={cn(
        "mx-auto flex min-h-dvh flex-col justify-center gap-8 px-6 py-12",
        status.prepaid ? "max-w-6xl" : "max-w-3xl",
        showcase && "pricing-showcase max-w-none",
      )}
    >
      {!showcase && accountMenu}
      {!showcase && continuation}
      {unavailable ? (
        <p role="status" className="text-muted-foreground">
          <Trans>Billing is not available yet</Trans>
        </p>
      ) : tierChoice ? (
        <TierChoice
          account={showcase && accountMenu}
          continuation={showcase && continuation}
          client={client}
          status={status}
          interval={interval}
          onInterval={setByokInterval}
          pending={pending}
          current={
            dismissible && status.access && (!status.prepaid || status.state === "active")
              ? subscribedTier(status)?.tier
              : undefined
          }
          onChoose={(tier) => void choose(true, tier)}
          onStartPhoneTrial={() => setPhoneTrialOpen(true)}
        />
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <h1 className="text-heading1 font-medium">
              <Trans>Choose how to use VNBot</Trans>
            </h1>
            {status.freePeriodEnded ? (
              <p className="text-body text-muted-foreground">
                <Trans>
                  Thanks for being an early user. Running VNBot in the cloud has real costs, so it's
                  now paid. It's still free if you{" "}
                  <a
                    className="whitespace-nowrap underline underline-offset-4 hover:text-foreground"
                    href={VNBOT_HELP.selfHost}
                    target="_blank"
                    rel="noreferrer"
                  >
                    self-host
                  </a>
                  .
                </Trans>
              </p>
            ) : null}
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <PlanCard
              title={<Trans>Your own AI</Trans>}
              titleAction={
                monthlyCents && annualCents ? (
                  <ByokIntervalToggle
                    monthlyCents={monthlyCents}
                    annualCents={annualCents}
                    value={interval}
                    onChange={setByokInterval}
                  />
                ) : null
              }
              price={
                tiers.length > 1 ? (
                  <ByokTierSelect
                    wide
                    tiers={tiers}
                    interval={interval}
                    value={tier}
                    disabled={pending}
                    onChange={(next) => setTier(next.tier)}
                  />
                ) : (
                  <div className="flex h-12 items-center">
                    {monthlyCents && annualCents ? (
                      <MonthlyPrice
                        cents={interval === "year" ? Math.round(annualCents / 12) : monthlyCents}
                      />
                    ) : (
                      <p className="text-display font-medium tracking-tight">
                        {monthlyCents ? (
                          formatMonthlyPrice(monthlyCents, i18n.locale)
                        ) : (
                          <Trans>Free</Trans>
                        )}
                      </p>
                    )}
                  </div>
                )
              }
              detail={<Trans>Works with your ChatGPT or Claude plan.</Trans>}
              features={features}
              action={
                <Button
                  className="w-full bg-background dark:bg-transparent"
                  variant="outline"
                  disabled={pending || !status.canManage}
                  aria-label={
                    status.byokPriceCents && !status.trialAvailable
                      ? t`Subscribe with your own AI`
                      : undefined
                  }
                  onClick={() => void choose(true, offer?.tier)}
                >
                  {!status.byokPriceCents ? (
                    <Trans>Connect my own</Trans>
                  ) : status.trialAvailable ? (
                    <Trans>Start {trialDays}-day free trial</Trans>
                  ) : (
                    <Trans>Subscribe</Trans>
                  )}
                </Button>
              }
            />
            <PlanCard
              title={<Trans>AI included</Trans>}
              price={
                <CreditAmountSelect
                  monthly
                  value={amount}
                  onChange={(next) => setAmount(ModelCreditAmountSchema.parse(next))}
                />
              }
              detail={<Trans>No API key needed. AI usage included.</Trans>}
              features={features}
              action={
                <Button
                  className="w-full"
                  disabled={pending || !status.canManage || !status.creditPurchasesEnabled}
                  aria-label={t`Subscribe to AI included`}
                  onClick={() => void choose(false)}
                >
                  <Trans>Subscribe</Trans>
                </Button>
              }
            />
          </div>
        </>
      )}
      {error ? <PlanChoiceError error={error} members={membersOffered} /> : null}
      {!unavailable && billingPortalOffered(status) ? (
        <Button
          className="self-center"
          variant="ghost"
          disabled={pending}
          onClick={() => void openPortal()}
        >
          <Trans>Manage billing</Trans>
        </Button>
      ) : null}
      {phoneTrialOpen && !unavailable ? (
        <PhoneTrialDialog
          open={phoneTrialOpen}
          onOpenChange={setPhoneTrialOpen}
          trialDays={trialDays}
          cloudPricing={status.cloudPricing}
          onGranted={() => {
            if (onTrialStarted) onTrialStarted();
            else go("/onboarding");
          }}
        />
      ) : null}
    </div>
  );
}

/** The tier marked as the one to pick when the organization has none yet. */
const RECOMMENDED_TIER: ByokTier = "pro";

/**
 * The own-key plan's tiers side by side. Each card names only what sets the tier apart (its
 * computer and allowance); what every tier includes is listed once under the cards.
 */
function TierChoice({
  account,
  continuation,
  client,
  status,
  interval,
  onInterval,
  pending,
  current,
  onChoose,
  onStartPhoneTrial,
}: {
  account: ReactNode;
  /** What someone whose plan ended can do, under the page's title. */
  continuation: ReactNode;
  status: BillingStatus;
  interval: ByokInterval;
  client: RpcClient;
  onInterval: (interval: ByokInterval) => void;
  pending: boolean;
  /** The organization's tier when it already has the plan and opened this from the app. */
  current: ByokTier | undefined;
  onChoose: (tier: ByokTier) => void;
  onStartPhoneTrial: () => void;
}) {
  const { t, i18n } = useLingui();
  const canPay = status.canPay ?? status.canManage;
  const canStartTrial = canPay && status.canManage;
  const cloud = status.cloudPricing;
  const Extras = cloud ? PricingExtras : Fragment;
  const deadline = cloud?.foundingEndsAt ? Date.parse(cloud.foundingEndsAt) : 0;
  const now = useNow(deadline > Date.now() ? 1000 : null);
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  const commerce = useCommerceBenefits(client, Boolean(status.prepaid));
  const offers = commerce.data?.offers ?? [];
  const selectedPlan = new URLSearchParams(window.location.search).get("plan");
  const partners = offers.filter((item) => item.group === "partner");
  const tiers = status.byokTiers ?? [];
  const currency = status.price?.currency ?? PLAN_CURRENCY;
  const base = tiers.find((offer) => offer.annualPriceCents != null) ?? tiers[0]!;
  const trialDays = status.trialDays;
  const showPhoneTrial =
    Boolean(status.prepaid) &&
    Boolean(status.phoneTrialRequired) &&
    status.trialAvailable &&
    current === undefined;
  function prepaidAction(offer: (typeof tiers)[number], discount?: ReactNode) {
    const team = offer.tier === "pro";
    if (commerce.data?.demoCoupon) {
      return (
        <DemoCheckout
          client={client}
          plan={team ? "team" : "starter"}
          interval={interval}
          coupon={commerce.data.demoCoupon}
          enabled={canPay}
        />
      );
    }
    return (
      <Button
        className={cloud ? "pricing-action" : undefined}
        variant={team ? "default" : "outline"}
        disabled={pending || commerce.isPending || commerce.isError || !canPay}
        onClick={() => onChoose(offer.tier)}
      >
        {offer.tier === current && interval === status.byokInterval
          ? t`Renew ${offer.name}`
          : t`Choose ${offer.name}`}
        {discount}
      </Button>
    );
  }
  function prepaidPrice(offer: (typeof tiers)[number]) {
    const sample = commerce.data?.demoMonthlyVnd?.[offer.tier === "pro" ? "team" : "starter"];
    const list =
      interval === "month"
        ? cloud?.listMonthlyVnd[offer.tier === "pro" ? "pro" : "standard"]
        : undefined;
    const price =
      deadline && !seconds && list
        ? list
        : sample
          ? sample * (interval === "year" ? 10 : 1)
          : interval === "year"
            ? offer.annualPriceCents
            : offer.monthlyPriceCents;
    return { price, sample };
  }
  const freeCard = (
    <PlanCard
      commerce={<PlanGifts offers={offers} plan="free" />}
      title={t`Free`}
      detail={planText(t`Runs on your computer`)}
      price={
        <strong className="text-display">{formatBillingAmount(0, currency, i18n.locale)}</strong>
      }
      features={[
        t`Bots run on your computer`,
        t`Use your existing AI subscription`,
        t`Community bot catalog`,
      ]}
      action={
        <Button
          variant="outline"
          render={<a href={VNBOT_DOWNLOAD_URL} />}
        >{t`Download the free app`}</Button>
      }
    />
  );
  return (
    <>
      {cloud && (
        <PricingBanner
          cloud={cloud}
          seconds={interval === "month" ? seconds : 0}
          account={account}
        />
      )}
      {continuation}
      <div
        className={cn(
          "flex flex-wrap items-end gap-3",
          cloud ? "pricing-heading" : "justify-between",
        )}
      >
        {cloud ? (
          <SectionHeading as="h2">
            <Trans>Compare plans</Trans>
          </SectionHeading>
        ) : (
          <div>
            <div className="mb-4 flex items-center gap-2.5">
              <img src="/icon-192.png" alt="" className="size-8 rounded-lg" />
              <VnbotWordmark variant="wordmark" className="h-6 w-auto" />
            </div>
            <h1 className="text-heading1 font-medium">
              {status.prepaid ? (
                planText(t`Choose how your AI team works`)
              ) : (
                <Trans>Choose your VNBot plan</Trans>
              )}
            </h1>
            {status.prepaid && (
              <p className="flex flex-wrap gap-x-4 text-body text-muted-foreground">
                <span className="max-w-3xl text-pretty">
                  <PrepaidCloudTerms />
                </span>
                <span>{planText(t`Pay by QR bank transfer`)}</span>
                <span>{t`No automatic charges`}</span>
              </p>
            )}
          </div>
        )}
        {base.monthlyPriceCents && base.annualPriceCents ? (
          <ByokIntervalToggle
            prepaid={status.prepaid}
            showcase={Boolean(cloud)}
            monthlyCents={
              cloud?.listMonthlyVnd[base.tier === "pro" ? "pro" : "standard"] ??
              base.monthlyPriceCents
            }
            annualCents={base.annualPriceCents}
            value={interval}
            onChange={onInterval}
          />
        ) : null}
      </div>
      {status.prepaid && !canPay && (
        <p className="text-body-sm text-muted-foreground">
          <Trans>Ask your organization owner or an admin.</Trans>
        </p>
      )}
      {commerce.data?.demoPercent && (
        <p>
          <Trans>Launch offer</Trans>{" "}
          <Badge variant="outline">
            <Trans>Sample</Trans>
          </Badge>
          <span className="block">
            <Trans>
              {commerce.data.demoPercent}% off your first payment. Pay for 10 months with annual
              billing.
            </Trans>
          </span>{" "}
          {commerce.data.demoEndsAt && (
            <Trans>
              Until {i18n.date(new Date(commerce.data.demoEndsAt), { dateStyle: "medium" })}.
            </Trans>
          )}
        </p>
      )}
      {showPhoneTrial && !cloud ? (
        <div
          data-testid="phone-trial-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 px-4 py-3.5"
        >
          <p className="text-body text-foreground">
            <PhoneTrialTerms trialDays={trialDays} cloudPricing={status.cloudPricing} />
          </p>
          <Button
            type="button"
            variant="secondary"
            disabled={pending || !canStartTrial}
            onClick={onStartPhoneTrial}
          >
            <Trans>Start trial</Trans>
          </Button>
        </div>
      ) : null}
      {status.prepaid ? (
        <>
          {cloud && (
            <PricingPlans
              cloud={cloud}
              interval={interval}
              foundActive={
                interval === "month" && (deadline ? seconds > 0 : Boolean(cloud.foundingMonths))
              }
              trialDays={trialDays}
              trialAction={
                showPhoneTrial && (
                  <Button
                    type="button"
                    className="pricing-action"
                    disabled={pending || !canStartTrial}
                    onClick={onStartPhoneTrial}
                  >
                    <Trans>Start trial</Trans>
                  </Button>
                )
              }
              plans={tiers.flatMap((offer) => {
                const tier = offer.tier;
                if (tier !== "standard" && tier !== "pro") return [];
                const { price, sample } = prepaidPrice(offer);
                if (price == null) return [];
                const plan = tier === "pro" ? "team" : "starter";
                return [
                  {
                    tier,
                    name: offer.name,
                    hours: offer.computerHours,
                    credits: offer.computerCredits,
                    yearlyTotal: sample ? undefined : offer.annualPriceCents,
                    members: offer.memberLimit,
                    storageGB:
                      offer.storageLimitBytes == null ? undefined : offer.storageLimitBytes / 1e9,
                    total: price,
                    badge: selectedPlan === plan ? t`Selected` : undefined,
                    sample: Boolean(sample),
                    action: (discount: ReactNode) => prepaidAction(offer, discount),
                    gifts: <PlanGifts offers={offers} plan={plan} />,
                  },
                ];
              })}
            />
          )}
          <Extras>
            <div
              id={cloud ? undefined : "prepaid-plan-options"}
              className={cn(
                "grid gap-4",
                cloud ? "sm:grid-cols-2" : "min-[480px]:grid-cols-2 lg:grid-cols-4",
              )}
            >
              {freeCard}
              {!cloud &&
                tiers.map((offer) => {
                  const team = offer.tier === "pro";
                  const { price, sample } = prepaidPrice(offer);
                  if (price === null) return null;
                  const daily = Math.round(price / (interval === "year" ? 365 : 30) / 100) * 100;
                  const members = offer.memberLimit;
                  return (
                    <PlanCard
                      key={offer.tier}
                      commerce={<PlanGifts offers={offers} plan={team ? "team" : "starter"} />}
                      highlighted={selectedPlan === "starter" ? !team : team}
                      title={
                        <span className="flex flex-wrap items-center gap-2">
                          {offer.name}
                          {selectedPlan === (team ? "team" : "starter") ? (
                            <Badge>
                              <Trans>Selected</Trans>
                            </Badge>
                          ) : (
                            team && (
                              <Badge>
                                <Trans context="plan card badge">Recommended</Trans>
                              </Badge>
                            )
                          )}
                        </span>
                      }
                      detail={planText(
                        team ? t`Sales and marketing teams` : t`Individuals and small teams`,
                      )}
                      price={
                        <div>
                          <strong className="text-heading2" data-plan-price>
                            {price.toLocaleString(i18n.locale)}đ
                          </strong>{" "}
                          {interval === "year" ? t`/ year` : t`/ month`}{" "}
                          {sample && (
                            <Badge variant="outline">
                              <Trans>Sample</Trans>
                            </Badge>
                          )}
                          <p className="text-muted-foreground">
                            {planText(t`≈ ${daily.toLocaleString(i18n.locale)} VND per day`)}
                          </p>
                        </div>
                      }
                      features={[
                        ...(team
                          ? [
                              t`Large cloud bot computer`,
                              t`All premium bot collections`,
                              t`A separate Space for each department`,
                            ]
                          : [
                              t`Cloud bot computer`,
                              t`Premium bot collections with official updates`,
                              t`Share bots with coworkers and students by link`,
                            ]),
                        ...(offer.storageLimitBytes != null
                          ? [t`${offer.storageLimitBytes / 1e9} GB storage allowance`]
                          : []),
                        ...(members ? [t`Up to ${members} people`] : []),
                      ]}
                      action={prepaidAction(offer)}
                    />
                  );
                })}
              <PlanCard
                commerce={<PlanGifts offers={offers} plan="business" />}
                title={status.contactPlan?.name ?? t`Business`}
                detail={planText(t`For businesses`)}
                price={<strong className="text-heading2">{t`Contact us`}</strong>}
                features={[
                  t`VNBot for teams on your infrastructure`,
                  t`Bot collections for your workflows`,
                  t`Seats and limits tailored to your needs`,
                  t`Deployment support from AIKING`,
                ]}
                action={
                  <Button
                    variant="outline"
                    render={<a href={VNBOT_CONTACT_URL} />}
                  >{t`Contact AIKING`}</Button>
                }
              />
            </div>
            <footer className="space-y-2 text-body-sm text-muted-foreground">
              <SectionHeading>
                <Trans>Included with every plan</Trans>
              </SectionHeading>
              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <strong>
                    <Trans>Available to everyone</Trans>
                  </strong>
                  <ul>
                    <li>
                      <Trans>Free app</Trans>
                    </li>
                    <li>
                      <a className="underline" href={VNBOT_CATALOG_URL}>
                        <Trans>Community bot catalog</Trans>
                      </a>
                    </li>
                    <li>
                      <Trans>AIKING community</Trans>
                    </li>
                    <li>
                      <Trans>Vietnamese documentation</Trans>
                    </li>
                  </ul>
                </div>
                <div>
                  <strong>
                    <Trans>Paid plans also include</Trans>
                  </strong>
                  <ul>
                    <li>VNBot Cloud</li>
                    <li>
                      <Trans>Premium bot collections and official updates</Trans>
                    </li>
                    <li>
                      <Trans>Earlier access to new AIKING bot collections</Trans>
                    </li>
                  </ul>
                </div>
                <div>
                  <strong>
                    <Trans>Partner offers with eligibility requirements</Trans>
                  </strong>
                  {partners.length ? (
                    partners.map((item) => (
                      <Disclosure
                        key={item.title}
                        summary={
                          <>
                            <span>
                              {item.title}{" "}
                              {item.demo && (
                                <Badge variant="outline">
                                  <Trans>Sample</Trans>
                                </Badge>
                              )}
                            </span>
                            <span className="block text-muted-foreground">
                              <Trans>See eligibility</Trans>
                            </span>
                          </>
                        }
                      >
                        {item.conditions}
                      </Disclosure>
                    ))
                  ) : (
                    <p>
                      <Trans>No offers yet.</Trans>
                    </p>
                  )}
                </div>
              </div>
              {status.hostedMedia?.status === "coming_soon" && (
                <p>
                  <Trans>Voice, images and video with VNBot’s key are coming soon</Trans>
                </p>
              )}
              <PricingSpecs tiers={tiers} />
            </footer>
          </Extras>
        </>
      ) : (
        <>
          <div className="grid gap-3 min-[480px]:grid-cols-2">
            {tiers.map((offer) => {
              const { vcpus, memoryGb } = COMPUTER_SIZE_SPECS[offer.computerSize];
              const multiple = base.computerHours
                ? Math.round(offer.computerHours / base.computerHours)
                : 1;
              const annual = interval === "year" ? offer.annualPriceCents : null;
              const yearPrice = annual ? formatBillingAmount(annual, currency, i18n.locale) : "";
              const monthly = annual ? Math.round(annual / 12) : offer.monthlyPriceCents;
              const recommended = offer.tier === RECOMMENDED_TIER && current === undefined;
              const name = offer.name;
              const baseName = base.name;
              return (
                <PlanCard
                  key={offer.tier}
                  highlighted={recommended}
                  title={
                    <span className="flex items-center justify-between gap-2">
                      {name}
                      {offer.tier === current ? (
                        <Badge variant="secondary">
                          <Trans>Current plan</Trans>
                        </Badge>
                      ) : recommended ? (
                        <Badge>
                          <Trans context="plan card badge">Recommended</Trans>
                        </Badge>
                      ) : null}
                    </span>
                  }
                  price={
                    monthly ? (
                      <div>
                        <MonthlyPrice cents={monthly} currency={currency} />
                        {annual ? (
                          <p className="text-body-sm text-muted-foreground">
                            <Trans>Billed {yearPrice} once a year</Trans>
                          </p>
                        ) : null}
                      </div>
                    ) : null
                  }
                  features={[
                    t`Cloud computer with ${vcpus} vCPU and ${memoryGb} GB RAM`,
                    multiple > 1
                      ? t`${multiple}× the ${baseName} computer allowance`
                      : t`Computer allowance for everyday work`,
                  ]}
                  action={
                    <Button
                      className={cn("w-full", !recommended && "bg-background dark:bg-transparent")}
                      variant={recommended ? "default" : "outline"}
                      disabled={pending || !status.canManage || offer.tier === current}
                      aria-label={t`Subscribe to ${name}`}
                      onClick={() => onChoose(offer.tier)}
                    >
                      {status.trialAvailable && !status.prepaid ? (
                        <Trans>Start {trialDays}-day free trial</Trans>
                      ) : (
                        <Trans>Subscribe</Trans>
                      )}
                    </Button>
                  }
                />
              );
            })}
          </div>
          <div className="text-body-sm text-muted-foreground">
            <p className="font-medium text-foreground">
              <Trans>Every plan includes</Trans>
            </p>
            <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
              {[
                t`Bots and browser automation`,
                t`Scheduled routines`,
                t`Web, desktop and mobile`,
              ].map((feature) => (
                <li key={feature} className="flex items-center gap-1.5">
                  <Check aria-hidden className="size-4 shrink-0" />
                  {feature}
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </>
  );
}
