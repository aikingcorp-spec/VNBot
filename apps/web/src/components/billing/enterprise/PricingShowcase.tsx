// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { Trans, useLingui } from "@lingui/react/macro";
import type { BillingStatus, ByokInterval } from "@rakazo/contracts";
import { COMPUTER_SIZE_SPECS, vatBreakdown } from "@rakazo/contracts";
import { Badge, Button, Card, SectionHeading } from "@rakazo/ui-web";
import { Disclosure } from "@rakazo/ui-web/components/ui/disclosure";
import { Check, X } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { Fragment } from "react";
import { formatCredits } from "../../../lib/billing/enterprise/credits";
import { uiAppearancePreference } from "../../../lib/preferences/ui-appearance";
import { useResolvedAppearance } from "../../../lib/use-resolved-appearance";
import { VnbotWordmark } from "../../VnbotWordmark";
import { PrepaidCloudTerms } from "./PrepaidCloudTerms";
import "./pricing-showcase.css";

type CloudPricing = NonNullable<BillingStatus["cloudPricing"]>;
type Row = NonNullable<NonNullable<CloudPricing["showcase"]>["rows"]>[number];

export function PricingBanner({
  cloud,
  seconds,
  account,
}: {
  cloud: CloudPricing;
  seconds: number;
  account: ReactNode;
}) {
  const { t, i18n } = useLingui();
  const appearance = useResolvedAppearance();
  const banner = cloud.showcase?.banner;
  const slots = cloud.foundingRemainingSlots;
  const total = cloud.foundingTotalSlots;
  const hasCountdown = seconds > 0 && cloud.foundingEndsAt;
  const time = [
    { label: t`Days`, value: Math.floor(seconds / 86400) },
    { label: t`Hours`, value: Math.floor(seconds / 3600) % 24 },
    { label: t`Minutes`, value: Math.floor(seconds / 60) % 60 },
    { label: t`Seconds`, value: seconds % 60 },
  ];

  return (
    <div>
      <div className="pricing-brand">
        <div className="flex items-center gap-2.5">
          <img src="/icon-192.png" alt="" className="size-8 rounded-lg" />
          <VnbotWordmark variant="wordmark" className="h-6 w-auto" />
          <span className="text-body font-bold">Cloud</span>
        </div>
        <div className="flex items-center gap-1">
          {account}
          <Button
            variant="outline"
            size="sm"
            className="pricing-theme"
            onClick={() => uiAppearancePreference.set(appearance === "light" ? "dark" : "light")}
          >
            {appearance === "light" ? t`Dark mode` : t`Light mode`}
          </Button>
        </div>
      </div>
      <header className="pricing-banner">
        <div>
          {hasCountdown && <p className="pricing-lead">{banner?.lead ?? t`Founding offer`}</p>}
          <h1>{banner?.title ?? t`Choose your VNBot plan`}</h1>
          {banner?.subtitle && <p className="pricing-subtitle">{banner.subtitle}</p>}
          {hasCountdown && slots !== undefined && (
            <div className="pricing-slots">
              {total !== undefined && (
                <progress
                  aria-label={t`Founding places claimed`}
                  max={total}
                  value={Math.max(0, total - slots)}
                />
              )}
              <span>
                <Trans>Places remaining: {slots}</Trans>
              </span>
            </div>
          )}
          {hasCountdown && (
            <Button className="pricing-banner-action" render={<a href="#prepaid-plan-options" />}>
              {banner?.cta ?? t`Compare plans`}
            </Button>
          )}
        </div>
        {hasCountdown && (
          <div role="timer" aria-label={t`Founding offer countdown`} className="pricing-clock">
            {time.map(({ label, value }) => (
              <div key={label}>
                <strong>{String(value).padStart(2, "0")}</strong>
                <span>{label}</span>
              </div>
            ))}
            <p>
              {banner?.endsLabel ?? t`Ends on`}{" "}
              {i18n.date(new Date(hasCountdown), {
                day: "numeric",
                month: "numeric",
                year: "numeric",
              })}
            </p>
          </div>
        )}
      </header>
    </div>
  );
}

type PaidTier = "standard" | "pro";
type ShowcasePaidPlan = {
  tier: PaidTier;
  name: string;
  hours?: number;
  /** Monthly credits; with them the card shows these in place of the usage multiple. */
  credits?: number;
  members?: number;
  storageGB?: number;
  total: number;
  yearlyTotal?: number | null;
  badge?: string;
  sample?: boolean;
  action: (discount: ReactNode) => ReactNode;
  gifts?: ReactNode;
};

export function PricingPlans({
  cloud,
  plans,
  trialDays,
  trialAction,
  interval,
  foundActive,
}: {
  cloud: CloudPricing;
  plans: ShowcasePaidPlan[];
  trialDays: number;
  trialAction: ReactNode;
  interval: ByokInterval;
  foundActive: boolean;
}) {
  const { t, i18n } = useLingui();
  const standard = plans.find((plan) => plan.tier === "standard");
  const pro = plans.find((plan) => plan.tier === "pro");
  const custom = cloud.showcase;
  const vat = cloud.vatRatePercent;
  const beforeTax = (amount: number) => (vat ? vatBreakdown(amount, vat).base : amount);
  const vnd = (amount: number) => `${amount.toLocaleString("vi-VN")}đ`;
  function values(getValue: (plan: ShowcasePaidPlan) => string | undefined) {
    return Object.fromEntries(plans.map((plan) => [plan.tier, getValue(plan)]));
  }
  const yearlyOffers = values(({ tier, yearlyTotal }) => {
    if (!yearlyTotal) return undefined;
    const tenMonths = beforeTax(cloud.listMonthlyVnd[tier]) * 10;
    const yearly = beforeTax(yearlyTotal);
    const extra = Math.round(((tenMonths - yearly) * 100) / tenMonths);
    if (extra < 0 || Math.round((tenMonths * (100 - extra)) / 100) !== yearly) return undefined;
    return extra ? t`2 months free + extra ${extra}% off` : t`2 months free`;
  });
  const rows: Row[] = [
    ...(yearlyOffers.standard || yearlyOffers.pro
      ? [
          {
            label: t`Yearly offer`,
            values: yearlyOffers,
            accent: ["standard", "pro"] as PaidTier[],
          },
        ]
      : []),
    ...(custom?.rows ?? []),
    {
      label: t`Members`,
      values: {
        trial: standard?.members === undefined ? undefined : i18n.number(standard.members),
        ...values(({ members }) => (members === undefined ? undefined : i18n.number(members))),
      },
      accent: pro?.members && standard?.members && pro.members > standard.members ? ["pro"] : [],
    },
    {
      label: t`Storage`,
      values: {
        trial: `${i18n.number(cloud.trialStorageGB)} GB`,
        ...values(({ storageGB }) =>
          storageGB === undefined ? undefined : `${i18n.number(storageGB)} GB`,
        ),
      },
      accent: [
        ...(standard?.storageGB && standard.storageGB > cloud.trialStorageGB
          ? ["standard" as const]
          : []),
        ...(pro?.storageGB && standard?.storageGB && pro.storageGB > standard.storageGB
          ? ["pro" as const]
          : []),
      ],
    },
  ];
  const groupHeaders = rows.map((row, index) => row.group && row.group !== rows[index - 1]?.group);
  const gridRows = 7 + rows.length + groupHeaders.filter(Boolean).length;
  const months = cloud.foundingMonths;
  const comparison = custom?.comparison;
  const cards = [
    // Nobody is shown a trial they cannot start.
    ...(trialAction
      ? [{ tier: "trial" as const, name: t`Free trial`, action: () => trialAction }]
      : []),
    ...plans,
  ];
  return (
    <>
      <div id="prepaid-plan-options" className="pricing-grid" data-plans={cards.length}>
        {cards.map(({ tier, name, action, ...plan }) => {
          const trial = tier === "trial";
          const price = "total" in plan ? beforeTax(plan.total) : 0;
          const list = trial
            ? 0
            : beforeTax(cloud.listMonthlyVnd[tier]) * (interval === "year" ? 12 : 1);
          // A positive price never reads as free: the largest shown discount is 99%.
          const discount =
            list > price ? Math.min(price > 0 ? 99 : 100, Math.round((1 - price / list) * 100)) : 0;
          const hours = trial ? cloud.trialHours : "hours" in plan ? plan.hours : undefined;
          const multiple = standard?.hours && hours ? hours / standard.hours : undefined;
          const usage = trial
            ? t`Explore`
            : multiple === undefined
              ? "—"
              : `${i18n.number(multiple, { maximumFractionDigits: 2 })}X`;
          const filled = multiple === undefined ? 0 : Math.max(1, Math.round(multiple * 2));
          const credits = trial ? cloud.trialCredits : "credits" in plan ? plan.credits : undefined;
          const creditCount =
            credits === undefined ? undefined : formatCredits(credits, i18n.locale);
          const copy = custom?.tiers?.[tier];
          const badge =
            ("badge" in plan ? plan.badge : undefined) ??
            copy?.badge ??
            (tier === "standard" ? t`Most popular` : undefined);
          const savings = vnd(list - price);
          const monthly = interval === "year" ? price / 12 : price;
          const perDay = Math.floor(monthly / 30);
          // Round to thousands only where that stays within 10%, so a small price never shows 0đ.
          const daily = vnd(
            perDay >= 5000
              ? Math.round(perDay / 1000) * 1000
              : perDay >= 100
                ? Math.round(perDay / 100) * 100
                : perDay,
          );
          return (
            <Card
              key={tier}
              className="pricing-card"
              data-tier={tier}
              style={{ "--plan-row-count": gridRows } as CSSProperties}
            >
              <div className="pricing-card-hero">
                <div className="pricing-name">
                  <SectionHeading as="h3">{name}</SectionHeading>
                  {badge && <Badge className="pricing-badge">{badge}</Badge>}
                  {"sample" in plan && plan.sample && (
                    <Badge className="pricing-badge">
                      <Trans>Sample</Trans>
                    </Badge>
                  )}
                </div>
                <p className="pricing-tag">{copy?.tagline}</p>
                <p className="pricing-old">{list > price && <s>{vnd(list)}</s>}</p>
                <p className="pricing-price">
                  <strong data-plan-price={trial ? undefined : true}>{vnd(price)}</strong>
                  <span>
                    {trial
                      ? t`for ${trialDays} days`
                      : interval === "year"
                        ? t`/ year`
                        : t`/ month`}
                  </span>
                </p>
                <p className="pricing-note">
                  {!trial && t`≈ ${daily} per day`}
                  {!trial && interval === "year" && list > price && (
                    <span className="block">{t`Save ${savings} compared with 12 monthly payments at list price`}</span>
                  )}
                  {!trial && foundActive && months && list > price && (
                    <span className="block">{t`Founding price for the first ${months} months`}</span>
                  )}
                  {!trial && copy?.note && " "}
                  {copy?.note}
                </p>
                {action(
                  discount > 0 ? <span className="pricing-discount">−{discount}%</span> : null,
                )}
              </div>
              {creditCount !== undefined ? (
                <div className="pricing-row pricing-usage">
                  <span>
                    <Trans>Credits máy bot</Trans>
                  </span>
                  <strong data-testid="plan-credits">
                    {trial ? creditCount : t`${creditCount} mỗi tháng`}
                  </strong>
                </div>
              ) : (
                <div className="pricing-row pricing-usage">
                  <span>
                    <Trans>Usage level</Trans>
                  </span>
                  <strong>
                    <span className="pricing-meter" aria-hidden>
                      {[1, 2, 3, 4, 5, 6].map((step) => (
                        <i key={step} data-filled={step <= filled} />
                      ))}
                    </span>
                    {usage}
                  </strong>
                </div>
              )}
              {rows.map(({ group, label, values, accent }, index) => (
                <Fragment key={`${index}-${label}`}>
                  {groupHeaders[index] && <p className="pricing-group">{group}</p>}
                  <PricingRow
                    label={label}
                    value={values[tier]}
                    accent={tier !== "trial" && accent?.includes(tier)}
                  />
                </Fragment>
              ))}
            </Card>
          );
        })}
      </div>
      {comparison && (comparison.text || comparison.strike || comparison.highlight) && (
        <div className="pricing-comparison">
          {comparison.text && <span>{comparison.text}</span>}
          {comparison.strike && <s>{comparison.strike}</s>}
          {comparison.highlight && <strong>{comparison.highlight}</strong>}
        </div>
      )}
      <p className="pricing-fine">
        {vat !== undefined && (
          <>
            <Trans>Prices exclude VAT (+{vat}%).</Trans>{" "}
          </>
        )}
        {foundActive && months !== undefined && (
          <>
            <Trans>Founding price for the first {months} months on monthly plans.</Trans>{" "}
          </>
        )}
        <Trans>Pay by QR bank transfer. No automatic charges.</Trans> <PrepaidCloudTerms />
      </p>
      {plans.map(({ tier, gifts }) => (
        <Fragment key={tier}>{gifts}</Fragment>
      ))}
    </>
  );
}

function PricingRow({
  label,
  value,
  accent,
}: {
  label: string;
  value?: string | boolean;
  accent?: boolean;
}) {
  const { t } = useLingui();
  const Icon = value ? Check : X;
  return (
    <div className="pricing-row">
      <span>{label}</span>
      {typeof value === "boolean" ? (
        <span className="pricing-chip" data-included={value}>
          <Icon aria-hidden size={13} strokeWidth={3} />
          <span className="sr-only">{value ? t`Included` : t`Excluded`}</span>
        </span>
      ) : (
        <strong data-accent={accent}>{value ?? "—"}</strong>
      )}
    </div>
  );
}

export function PricingExtras({ children }: { children: ReactNode }) {
  return (
    <Disclosure
      summary={<Trans>Other ways to use VNBot</Trans>}
      summaryClassName="mx-auto text-body-sm text-muted-foreground"
      contentClassName="grid gap-4 pt-4"
    >
      {children}
    </Disclosure>
  );
}

/** The machines behind the plans. A plan shown in credits names no vCPU or RAM. */
export function PricingSpecs({ tiers }: { tiers: NonNullable<BillingStatus["byokTiers"]> }) {
  const { t } = useLingui();
  return (
    <Disclosure summary={t`Technical details`}>
      {tiers.map((offer) => {
        const spec = COMPUTER_SIZE_SPECS[offer.computerSize];
        return (
          <p key={offer.tier} className="flex flex-wrap gap-x-3">
            <span>{offer.name}</span>
            {offer.computerCredits === undefined && (
              <>
                <span>{t`${spec.vcpus} vCPU`}</span>
                <span>{t`${spec.memoryGb} GB RAM`}</span>
              </>
            )}
            {offer.storageLimitBytes != null && (
              <span>{t`${offer.storageLimitBytes / 1e9} GB storage`}</span>
            )}
          </p>
        );
      })}
    </Disclosure>
  );
}
