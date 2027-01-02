import type {
  BillingProvider,
  BillingSubscriptionSnapshot,
  ProductAnalytics,
} from "@rakazo/adapter-kit";
import type { BillingAccount, PrismaClient } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { planTerms, subscriptionStarted } from "./byok-terms.js";
import { trialOutcome } from "./trial-outcome.js";

export function createBillingAnalytics(deps: {
  prisma: PrismaClient;
  analytics?: ProductAnalytics;
  provider: BillingProvider;
  ownerUserId: (organizationId: string) => Promise<string | undefined>;
}) {
  const { prisma, analytics, provider, ownerUserId } = deps;

  async function reportCancellation(
    previous: BillingAccount,
    live: BillingSubscriptionSnapshot,
    billingProvider: string,
  ) {
    if (
      !analytics ||
      !(live.cancellationReason || live.cancellationComment) ||
      (live.cancellationReason === (previous.cancellationReason ?? undefined) &&
        live.cancellationComment === (previous.cancellationComment ?? undefined))
    )
      return;
    const owner = await ownerUserId(previous.organizationId);
    if (!owner) return;
    analytics.capture(owner, {
      name: "subscription_cancel_feedback",
      billingProvider,
      billingCustomerId: previous.customerId,
      ...(live.cancellationReason ? { reason: live.cancellationReason } : {}),
      commented: Boolean(live.cancellationComment),
    });
    analytics.setPersonProperties(owner, { billingCustomerId: previous.customerId });
  }

  /**
   * Reports a new subscription, how its trial ended, or a failed first charge paid later, when a
   * sync records it. A trial's charge is collected after the subscription turns active, so the
   * trial ends for reporting once that charge is paid or the subscription stops being active.
   * Concurrent syncs can both see the change, so each event carries the subscription and a time
   * from its snapshot, which the analytics provider deduplicates on.
   */
  async function reportPlanChange(
    previous: BillingAccount,
    live: BillingSubscriptionSnapshot,
    billingProvider: string,
  ) {
    const same = live.subscriptionId === previous.subscriptionId;
    const started = subscriptionStarted(previous, live);
    const outcome = same ? trialOutcome(previous, live) : null;
    const firstPaidAt = previous.paidAt ? null : live.paidAt;
    const terms = planTerms(live);
    if (!analytics || !terms || !(started || outcome || firstPaidAt)) return;
    const owner = await ownerUserId(previous.organizationId);
    if (!owner) return;
    const billing = { ...terms, billingProvider, billingCustomerId: previous.customerId };
    const id = live.subscriptionId;
    if (firstPaidAt) {
      const firstPaymentAt =
        billingProvider === provider.describe().id && provider.firstPaymentAt
          ? await bestEffort("first subscription payment date", provider.firstPaymentAt(id))
          : firstPaidAt;
      analytics.capture(
        owner,
        {
          name: "subscription_first_paid",
          ...billing,
          ...(firstPaymentAt ? {} : { paymentDateEstimated: true }),
        },
        { id: previous.organizationId, at: firstPaymentAt ?? firstPaidAt },
      );
    }
    if (started)
      analytics.capture(
        owner,
        { name: "subscription_started", ...billing, trial: live.status === "trialing" },
        { id, at: live.currentPeriodStartsAt ?? new Date() },
      );
    else if (outcome === "recovered")
      analytics.capture(
        owner,
        { name: "payment_recovered", ...billing },
        { id, at: live.paidAt ?? new Date() },
      );
    else if (outcome)
      analytics.capture(
        owner,
        { name: "trial_ended", ...billing, converted: outcome === "paid", outcome },
        { id, at: live.trialEndsAt ?? new Date() },
      );
    analytics.setPersonProperties(owner, { billingCustomerId: previous.customerId });
  }

  /**
   * The outcome of choosing credits with none on the account: the purchase that funds it.
   * Only an owner whose latest try at connecting a first model was that choice is counted,
   * once. It lands from the payment provider, so no app is named.
   */
  async function reportCreditsConnected(organizationId: string) {
    if (!analytics) return;
    const waiting = await prisma.user.findFirst({
      where: {
        pendingCreditsConnect: { not: null },
        members: { some: { organizationId, role: { contains: "owner" } } },
      },
      select: { id: true, pendingCreditsConnect: true },
    });
    const attempt = waiting?.pendingCreditsConnect;
    if (!waiting || !attempt) return;
    const taken = await prisma.user.updateMany({
      where: { id: waiting.id, pendingCreditsConnect: attempt },
      data: { pendingCreditsConnect: null },
    });
    if (taken.count === 1)
      analytics.capture(waiting.id, { name: "model_connected", method: "credits", attempt });
  }

  return { reportCancellation, reportPlanChange, reportCreditsConnected };
}
