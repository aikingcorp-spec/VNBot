import { ORPCError } from "@orpc/server";
import type {
  BillingProvider,
  BillingSubscriptionSnapshot,
  JobPublisher,
  MediaGenerationProvider,
  PartnerProgram,
  PhoneVerificationSender,
  ProductAnalytics,
  RealtimeFanout,
  SandboxProvider,
  StoreBillingProvider,
} from "@rakazo/adapter-kit";
import { BillingCheckoutCompletedError, BillingCustomerNotFoundError } from "@rakazo/adapter-kit";
import type { Experiments } from "@rakazo/adapters";
import {
  mediaBalance,
  mediaWithinAllowance,
  sandboxAllowance,
  sandboxDisplayedHourMicros,
  sandboxHoursLeft,
  sandboxKindCapabilities,
} from "@rakazo/adapters";
import type {
  Actor,
  BillingClient,
  BillingStatus,
  ByokInterval,
  ByokTier,
} from "@rakazo/contracts";
import {
  BYOK_TIERS,
  byokTierPriceCents,
  INVITED_TRIAL_WEEKS,
  PREPAID_HOSTED_MEDIA,
  prepaidTierTerms,
  SANDBOX_SIZE_HOURLY_COST_MICROS,
  TRIAL_DAYS,
} from "@rakazo/contracts";
import { prepaidConfig } from "@rakazo/contracts/commerce-config.server";
import { ClientError, retry } from "@rakazo/core";
import type { BillingAccount, PrismaClient } from "@rakazo/db";
import {
  activeFreeByokTier,
  billingAccountForOrganization,
  byokFreeUntil,
  createBillingAccount,
  creditAccount,
  effectiveBillingStatus,
  expireModelCredits,
  extendByokTrialCheckout,
  hasBillingAccess,
  hasModelAccess,
  holdsUnspentCreditGrant,
  MICROS_PER_DOLLAR,
  monthlyCreditUsage,
  needsBillingPortal,
  organizationOwnerHadTrial,
  organizationOwnerId,
  organizationRole,
  organizationSeatCount,
  ownedBillingAccounts,
  personalOrganizationIds,
  prepaidRetentionEndsAt,
  publishOrganizationChange,
  releaseByokTrialCheckout,
  releaseByokTrialCheckouts,
  replaceBillingCustomer,
  reserveByokTrialCheckout,
  syncBillingSnapshot,
  syncCreditPurchases,
  unexpiredCreditAccount,
} from "@rakazo/db";
import { bestEffort, getLogger, runWithLogContext } from "@rakazo/logging";
import { applyAccessGrants, grantCreditCode } from "../auth/access-grants.js";
import type { ScheduleLifecycleEmail } from "../email/lifecycle-email.js";
import { activateByokPlan } from "./activate-byok-plan.js";
import { createBillingAnalytics } from "./billing-analytics.js";
import { createBillingLookups } from "./billing-lookups.js";
import type { BillingService } from "./billing-service.js";
import { createByokPlanChanger } from "./byok-plan-changes.js";
import {
  byokTierOffers,
  byokTrialAvailable,
  catalogTierPrice,
  planAtTier,
  renewedPlan,
  subscribedByokPrice,
  subscriptionStarted,
  yearlyPlan,
} from "./byok-terms.js";
import type { UnderLease } from "./checkout-lease.js";
import { withCheckoutLease } from "./checkout-lease.js";
import { createComputerSizes, readComputerUsage } from "./computer-usage.js";
import { demoPioneer } from "./demo-launch.js";
import { changeMonthlyCreditAmount } from "./monthly-credits.js";
import { createPartnerSales } from "./partner-sales.js";
import { schedulePlanStartEmails } from "./plan-start-emails.js";
import { createPrepaidBilling } from "./prepaid-billing.js";
import { prepaidPricing } from "./prepaid-pricing.js";
import { createReferrals } from "./referrals.js";
import { createSeatReconciliation } from "./seat-count.js";
import { createStoreBilling, storeCheckoutOpen } from "./store-billing.js";

export type { BillingClient } from "@rakazo/contracts";
export type { BillingService } from "./billing-service.js";
export { TRIAL_DAYS };
export const INVITED_TRIAL_DAYS = INVITED_TRIAL_WEEKS * 7;

/** Stripe returns here after checkout; served by the API through the web origin. */
export const BILLING_RETURN_PATH = "/api/v1/billing/return";

export function createBillingService(deps: {
  prisma: PrismaClient;
  provider: BillingProvider;
  /** Optional one-time code sender for phone-verified cardless free trials. */
  phoneVerification?: PhoneVerificationSender;
  store?: StoreBillingProvider;
  seatBackups?: boolean;
  /** Prices computer time for the monthly allowance; without it none is shown. */
  sandbox?: SandboxProvider;
  /** The deployment's hosted media provider; without one no media balance is shown. */
  mediaGeneration?: MediaGenerationProvider;
  realtime?: RealtimeFanout;
  managedModelsAvailable?: boolean;
  /** The session cookie lives on the web origin, which also proxies /api to this server. */
  webOrigin: string;
  analytics?: ProductAnalytics;
  experiments?: Experiments;
  partnerProgram?: PartnerProgram;
  scheduleLifecycleEmail?: ScheduleLifecycleEmail;
  /** Queues a prepaid plan that starts when the running one ends; required to sell plan changes. */
  jobs?: Pick<JobPublisher, "enqueueIn">;
}): BillingService {
  const { prisma, provider } = deps;
  const appUrl = `${deps.webOrigin}/app`;
  const returnUrl = `${deps.webOrigin}${BILLING_RETURN_PATH}`;
  const nativeReturnUrl = (client: BillingClient) => {
    // Electron opens the system browser. It may be signed out or signed in as someone else.
    if (client === "desktop") return `${deps.webOrigin}/integrations/callback`;
    return client ? `${returnUrl}?client=${client}` : null;
  };
  const capabilities = provider.describe().capabilities;
  const prepaid = capabilities.prepaid === true;
  const modelCredits = capabilities.modelCredits === true && !prepaid;
  const ownKeyPlans = prepaid || modelCredits;
  const fallbackCurrency = capabilities.currency ?? "usd";
  const phoneTrialRequired = prepaid && Boolean(deps.phoneVerification);
  const referrals = createReferrals(deps);
  const partnerSales = createPartnerSales({ ...deps, program: deps.partnerProgram });
  const billingAnalytics = createBillingAnalytics({
    prisma,
    provider,
    analytics: deps.analytics,
    ownerUserId,
  });
  const supportsComputerSizing = () =>
    deps.sandbox && sandboxKindCapabilities(deps.sandbox.describe().id).sizedUsage === true;
  const { price, loadByokCatalog, organization, managedOrganization, organizationBeingDeleted } =
    createBillingLookups(prisma, provider);

  async function sync(customerId: string): Promise<void> {
    await pull(customerId);
    await bestEffort("seat count after a billing change", reconcileSeats({ customerId }));
  }

  const { reconcileSeats, drainSeatUpdates } = createSeatReconciliation(
    prisma,
    provider,
    pull,
    deps.seatBackups,
  );

  // A member refreshing the provider snapshot need not be the owner who made the purchase.
  function pull(customerId: string): Promise<void> {
    return runWithLogContext({ "client.os": undefined, "client.app_version": undefined }, () =>
      pullSnapshot(customerId),
    );
  }

  async function syncSnapshot(
    customerId: string,
    load: () => Promise<BillingSubscriptionSnapshot | null>,
    store?: Parameters<typeof syncBillingSnapshot>[3],
  ) {
    const experiments = deps.experiments;
    const result = await syncBillingSnapshot(
      prisma,
      customerId,
      load,
      store,
      experiments?.running("trial-model-picker")
        ? (userId) => experiments.variant("trial-model-picker", userId)
        : undefined,
    );
    if (result?.enrolledOwner && result.snapshot) {
      try {
        deps.analytics?.capture(
          result.enrolledOwner,
          { name: "trial_model_picker_assigned" },
          { id: result.snapshot.subscriptionId, at: new Date() },
        );
      } catch (error) {
        getLogger().warn("trial model picker analytics failed", { error });
      }
    }
    return result;
  }

  async function pullSnapshot(customerId: string): Promise<void> {
    const account = modelCredits
      ? await prisma.billingAccount.findUnique({ where: { customerId } })
      : null;
    if (modelCredits && provider.listCreditPurchases) {
      if (account) {
        const listCreditPurchases = provider.listCreditPurchases.bind(provider);
        const added = await syncCreditPurchases(prisma, account.organizationId, () =>
          listCreditPurchases(customerId),
        );
        const funded = { organizationId: account.organizationId, balanceMicros: { gt: 0n } };
        const data = { mode: "credits", pendingCreditCheckout: false };
        const first = await prisma.modelCreditAccount.updateMany({
          where: { ...funded, mode: null },
          data,
        });
        if (added)
          await prisma.modelCreditAccount.updateMany({
            where: { ...funded, pendingCreditCheckout: true },
            data,
          });
        if (first.count > 0)
          await bestEffort(
            "credits connect analytics",
            billingAnalytics.reportCreditsConnected(account.organizationId),
          );
      }
    }
    if (account?.storePurchaseToken) return;
    const result = await syncSnapshot(customerId, () =>
      provider.getCustomerSubscription(customerId),
    );
    if (!result) {
      getLogger().warn("billing sync for unknown customer", { "billing.customer_id": customerId });
      return;
    }
    const { previous, snapshot: live, applied } = result;
    if (applied && previous.seats !== (live?.seats ?? null))
      await publishOrganizationChange(prisma, deps.realtime, previous.organizationId);
    // Measurement never decides whether a paid plan activates.
    if (live)
      try {
        await billingAnalytics.reportCancellation(previous, live);
        await billingAnalytics.reportPlanChange(previous, live);
      } catch (error) {
        getLogger().warn("billing analytics failed", {
          "error.message": error instanceof Error ? error.message : String(error),
        });
      }
    if (live && hasBillingAccess(live.status)) {
      await activatePlan(previous, live);
      await referrals.settle(previous.organizationId, live.cardFingerprint);
    }
    if (!modelCredits || !live) return;
    // Monthly credits include the own-key plan, even when they will not renew, and a free plan
    // bills nothing.
    if (
      provider.endByokPlans &&
      hasBillingAccess(live.status) &&
      (live.creditAmountCents ||
        (BYOK_TIERS.standard.monthlyPriceCents === null &&
          live.byokPlan &&
          !live.cancelAtPeriodEnd))
    )
      await provider.endByokPlans(customerId);
  }

  async function activatePlan(previous: BillingAccount, live: BillingSubscriptionSnapshot) {
    if (modelCredits && live.byokPlan) await activateByokPlan(deps, previous, live);
    if (subscriptionStarted(previous, live))
      await schedulePlanStartEmails(
        { schedule: deps.scheduleLifecycleEmail, modelCredits, ownerUserId },
        previous.organizationId,
        live,
      );
  }

  function ownerUserId(organizationId: string) {
    return organizationOwnerId(prisma, organizationId);
  }

  async function cancel(organizationId: string, expectedCustomerId?: string) {
    // Holds the organization's checkout lease, so a checkout still opening finishes first and
    // the session it leaves is expired here instead of outliving the cancellation. The account
    // is read under the lease: that checkout may have replaced its customer.
    await withCheckoutLease(prisma, organizationId, async (underLease) => {
      const account = await billingAccountForOrganization(prisma, organizationId);
      if (expectedCustomerId && account?.customerId !== expectedCustomerId)
        throw new ClientError(
          "CONFLICT",
          "The billing account changed. Preview the cancellation again.",
        );
      if (!account) return;
      if (account.storePurchaseToken) await storeProvider().cancel(account.storePurchaseToken);
      await provider.cancelCustomerSubscriptions(account.customerId);
      // A checkout may have completed before expiration. Sync the resulting subscription before
      // releasing the hold, so another organization cannot offer that owner a second trial.
      await sync(account.customerId);
      await underLease((tx) => releaseByokTrialCheckouts(tx, organizationId));
    });
  }

  async function newCustomer(actor: Actor, organizationId: string) {
    return (await provider.createCustomer({ email: actor.email, organizationId })).customerId;
  }

  /** Runs `call`; if the provider deleted the customer, swaps in a new one and runs it again. */
  async function withLiveCustomer<T>(
    actor: Actor,
    account: BillingAccount,
    call: (customerId: string) => Promise<T>,
  ): Promise<T> {
    try {
      return await call(account.customerId);
    } catch (error) {
      if (!(error instanceof BillingCustomerNotFoundError)) throw error;
      const replaced = await replaceBillingCustomer(prisma, {
        organizationId: account.organizationId,
        previousCustomerId: account.customerId,
        customerId: await newCustomer(actor, account.organizationId),
      });
      return call(replaced.customerId);
    }
  }

  /** Opens a checkout, one per organization at a time across API instances. */
  async function openCheckout(
    actor: Actor,
    account: BillingAccount,
    call: (customerId: string, underLease: UnderLease) => Promise<{ id: string; url: string }>,
  ) {
    // Opening another recurring checkout expires the old one.
    const session = await withCheckoutLease(
      prisma,
      account.organizationId,
      async (underLease) => {
        // The entry check ran before this request waited for the lease, and a deletion's
        // cancellation holds the same lease: re-check, so no session opens that the
        // cancellation cannot see and the organization cannot outlive.
        if (await organizationBeingDeleted(account.organizationId))
          throw new ORPCError("CONFLICT", { message: "Organization is being deleted" });
        const latest = await billingAccountForOrganization(prisma, account.organizationId);
        if (latest && (latest.storePurchaseToken || storeCheckoutOpen(latest)))
          throw new ClientError("CONFLICT", "Finish managing your subscription in the app store.");
        return withLiveCustomer(actor, account, (customerId) => call(customerId, underLease));
      },
      // A cancellation that took the lease over may have run before this session existed, so
      // it would stay payable after the cancellation.
      (late) =>
        bestEffort(
          "expire late checkout",
          retry(() => provider.expireCheckout(late.id), { attempts: 3 }),
        ),
    );
    return { url: session.url };
  }

  async function trialDays(organizationId: string) {
    const config = prepaid ? prepaidConfig() : undefined;
    if (config) return config.trial.days;
    return (await referrals.invited(organizationId)) ? INVITED_TRIAL_DAYS : TRIAL_DAYS;
  }

  async function billingAccountFor(actor: Actor, organizationId: string) {
    return (
      (await billingAccountForOrganization(prisma, organizationId)) ??
      createBillingAccount(prisma, {
        organizationId,
        customerId: await newCustomer(actor, organizationId),
      })
    );
  }

  const prepaidBilling = createPrepaidBilling({
    ...deps,
    prepaid,
    loadByokCatalog,
    organization,
    managedOrganization,
    organizationBeingDeleted,
    billingAccountFor,
    ownerUserId,
    trialDays,
    readStatus,
  });

  async function byokCheckout(
    actor: Actor,
    organizationId: string,
    client: BillingClient,
    interval: ByokInterval = "month",
    tier: ByokTier = "standard",
  ) {
    if (prepaid) {
      const order = await prepaidBilling.createPrepaidOrderForOrganization(
        actor,
        organizationId,
        tier,
        interval,
      );
      return { url: `${deps.webOrigin}/billing/pay/${order.id}` };
    }
    const amountCents = byokTierPriceCents(tier, interval);
    if (amountCents === null || !provider.createByokCheckout) throw new ORPCError("NOT_FOUND");
    const [account, credits, days, hadTrial] = await Promise.all([
      billingAccountFor(actor, organizationId),
      creditAccount(prisma, organizationId),
      trialDays(organizationId),
      organizationOwnerHadTrial(prisma, organizationId, "byok"),
    ]);
    try {
      const session = await openCheckout(actor, account, async (customerId, underLease) => {
        // Expire the open sessions first: once none is payable none holds the trial, so a
        // failure after this step gives this attempt's hold back in full. A failure while
        // expiring keeps the earlier hold, since its session may still be payable.
        await provider.expireOpenCheckouts(customerId);
        // A session paid before it could be expired leaves a subscription whose webhook may
        // not have arrived: record it, using up the owners' trial, while the earlier hold
        // still protects it. A failed sync keeps that hold.
        await sync(customerId);
        // One trial per owner: the sync can outlast the lease, after which a newer request
        // may hold a newer session's hold, so release and reserve only while the lease is
        // still this request's and its row stays locked.
        const hold = await underLease(async (tx) => {
          await releaseByokTrialCheckouts(tx, organizationId);
          return byokTrialAvailable(account, credits, hadTrial)
            ? reserveByokTrialCheckout(tx, organizationId)
            : null;
        });
        let session: { id: string; url: string };
        try {
          session = await provider.createByokCheckout!({
            customerId,
            amountCents,
            interval,
            tier,
            ...(hold ? { trialDays: days } : {}),
            successUrl: nativeReturnUrl(client) ?? returnUrl,
            cancelUrl: nativeReturnUrl(client) ?? appUrl,
          });
        } catch (error) {
          // No session came out of this attempt, so its hold goes back; a newer payable
          // session's hold keeps its own expiry and survives.
          if (hold && !(error instanceof BillingCheckoutCompletedError))
            await releaseByokTrialCheckout(prisma, organizationId, hold);
          throw error;
        }
        // The session starts expiring at its creation, so the hold lasts from there too. A
        // failure here must not give the hold back: the session exists and stays payable.
        if (hold) await extendByokTrialCheckout(prisma, organizationId, hold);
        return session;
      });
      deps.analytics?.capture(actor.userId, {
        name: "checkout_opened",
        plan: "own_key",
        tier,
        interval,
        amountCents,
      });
      return session;
    } catch (error) {
      if (!(error instanceof BillingCheckoutCompletedError)) throw error;
      await sync(account.customerId);
      throw new ORPCError("CONFLICT", { message: "Manage your existing subscription in Billing" });
    }
  }

  const { storeProvider, ...storeBilling } = createStoreBilling({
    ...deps,
    managedOrganization,
    organizationBeingDeleted,
    billingAccountFor,
    activatePlan,
    syncSnapshot,
    sync,
  });
  const changeByokPlan = createByokPlanChanger({
    prisma,
    provider,
    sandbox: deps.sandbox,
    managedOrganization,
    sync,
  });

  async function readStatus(actor: Actor): Promise<BillingStatus> {
    if (ownKeyPlans) {
      const { organizationId, isOwner } = await organization(actor);
      if (isOwner)
        await applyAccessGrants(prisma, { ...actor, organizationId }).catch((error) =>
          getLogger().error("access grant failed", error),
        );
      const sized = supportsComputerSizing();
      const media = prepaid ? undefined : deps.mediaGeneration;
      const fits = media && mediaWithinAllowance(media);
      const [
        credits,
        account,
        computerAllowance,
        mediaLeft,
        days,
        hadTrial,
        providerCatalog,
        usage,
      ] = await Promise.all([
        unexpiredCreditAccount(prisma, organizationId),
        billingAccountForOrganization(prisma, organizationId),
        deps.sandbox ? sandboxAllowance({ prisma, sandbox: deps.sandbox }, organizationId) : null,
        media &&
        ((fits?.images && media.prices.imageMicros > 0) ||
          (fits?.video && media.prices.videoMicros > 0))
          ? mediaBalance(prisma, organizationId)
          : null,
        trialDays(organizationId),
        organizationOwnerHadTrial(prisma, organizationId, "byok"),
        loadByokCatalog(),
        modelCredits ? monthlyCreditUsage(prisma, organizationId) : null,
      ]);
      const retentionDeadline = prepaidRetentionEndsAt(account);
      const now = new Date();
      const pricing = prepaid
        ? await prepaidPricing(prisma, organizationId, providerCatalog, now)
        : undefined;
      const catalog = pricing?.catalog ?? providerCatalog;
      const effectiveStatus = effectiveBillingStatus(account, now);
      const free = activeFreeByokTier(credits, effectiveStatus, now);
      const freeAccessUntil = byokFreeUntil(credits, now);
      const access = hasModelAccess(credits, effectiveStatus, now);
      const freePeriodEnded =
        !access && !account?.subscribedAt && credits.byokFreeUntil !== null && !freeAccessUntil;
      const catalogCurrency = catalog?.currency ?? fallbackCurrency;
      const defaultMonthlyPrice =
        prepaid && !catalog ? null : catalogTierPrice("standard", "month", catalog);
      const freeUntil =
        credits.mode === "byok" &&
        defaultMonthlyPrice !== null &&
        !hasBillingAccess(effectiveStatus) &&
        !needsBillingPortal(effectiveStatus)
          ? freeAccessUntil
          : null;
      const subscribed =
        pricing?.config && effectiveStatus === "trialing" ? null : subscribedByokPrice(account);
      const tier = free?.tier ?? subscribed?.tier ?? "standard";
      const hourMicros = prepaid
        ? SANDBOX_SIZE_HOURLY_COST_MICROS.standard
        : deps.sandbox && sandboxDisplayedHourMicros(deps.sandbox);
      const config = pricing?.config;
      const resources =
        effectiveStatus === "trialing"
          ? config?.trial
          : tier === "standard" || tier === "pro"
            ? config?.[tier]
            : undefined;
      const offers = byokTierOffers(Boolean(sized), hourMicros, catalog, prepaid, config);
      const plan = prepaid && prepaidTierTerms(tier);
      const seats = prepaid ? await organizationSeatCount(prisma, organizationId) : 1;
      const member =
        prepaid && !isOwner
          ? await prisma.member.findUnique({
              where: { organizationId_userId: { organizationId, userId: actor.userId } },
              select: { role: true },
            })
          : null;
      const canChange = isOwner && !account?.storePurchaseToken;
      const showRawUsage =
        isOwner || actor.isDeploymentOwner || (member && organizationRole(member.role) === "admin");
      return {
        access,
        ...(account?.storePurchaseToken && { storeManaged: true as const }),
        ...(modelCredits &&
          deps.store &&
          canChange &&
          !hasBillingAccess(effectiveStatus) &&
          !needsBillingPortal(effectiveStatus) && {
            storeBilling: deps.store.describe().capabilities.store,
          }),
        ...(freePeriodEnded && { freePeriodEnded: true as const }),
        funding: prepaid
          ? hasBillingAccess(effectiveStatus) || credits.mode === "byok"
            ? "byok"
            : null
          : credits.mode === "byok"
            ? "byok"
            : credits.balanceMicros > 0n || credits.mode === "credits"
              ? "credits"
              : null,
        balanceUsd: prepaid ? 0 : Number(credits.balanceMicros) / MICROS_PER_DOLLAR,
        monthlyAmountCents: prepaid ? null : (account?.creditAmountCents ?? null),
        ...(credits.mode === "credits" &&
          account?.creditAmountCents &&
          hasBillingAccess(effectiveStatus) &&
          usage && {
            planUsage: {
              usedPercent: usage.usedPercent,
              resetsAt: usage.resetsAt.toISOString(),
              // Top-ups stay outside the meter, so what is left of them is shown beside it.
              extraUsd: Number(usage.extraMicros) / MICROS_PER_DOLLAR,
            },
          }),
        ...(modelCredits &&
          canChange &&
          provider.setMonthlyCredits && { canChangeMonthlyCredits: true as const }),
        creditPurchasesEnabled:
          modelCredits &&
          Boolean(provider.createCreditCheckout) &&
          (deps.managedModelsAvailable ?? true),
        byokPriceCents:
          defaultMonthlyPrice &&
          (free
            ? catalogTierPrice(free.tier, "month", catalog)
            : (subscribed?.cents ?? defaultMonthlyPrice)),
        byokInterval: free ? "month" : (subscribed?.interval ?? "month"),
        byokAnnualPriceCents: prepaid && !catalog ? null : catalogTierPrice(tier, "year", catalog),
        byokTier: tier,
        ...(modelCredits &&
          canChange &&
          provider.changeByokPlan && {
            canChangeByokPlan: true as const,
            canRenewByokTrial: true as const,
          }),
        ...(offers.length ? { byokTiers: offers } : {}),
        byokFreeUntil: freeUntil?.toISOString() ?? null,
        canManage: isOwner,
        ...(!prepaid && canChange && provider.endTrial && { canEndTrial: true as const }),
        ...(prepaid
          ? { canPay: isOwner || (!!member && organizationRole(member.role) === "admin") }
          : {}),
        trialAvailable:
          defaultMonthlyPrice !== null && byokTrialAvailable(account, credits, hadTrial),
        trialDays: days,
        state: (effectiveStatus ?? "none") as BillingStatus["state"],
        price:
          !prepaid && account?.creditAmountCents
            ? {
                amount: account.creditAmountCents,
                currency: "usd",
                interval: "month" as const,
                intervalCount: 1,
              }
            : catalog && (subscribed?.cents ?? defaultMonthlyPrice)
              ? {
                  amount: (subscribed?.cents ?? defaultMonthlyPrice)!,
                  currency: catalogCurrency,
                  interval: subscribed?.interval ?? ("month" as const),
                  intervalCount: 1,
                }
              : null,
        seats,
        ...(plan && { memberUsagePercent: Math.round((seats * 100) / plan.memberLimit) }),
        ...(prepaid && {
          ...(config && {
            cloudPricing: {
              trialHours: config.trial.computerHours,
              trialStorageGB: config.trial.storageGB,
              foundingEndsAt: pricing?.foundingEndsAt,
              listMonthlyVnd: { standard: config.standard.monthlyVnd, pro: config.pro.monthlyVnd },
            },
          }),
          demoPioneer: await demoPioneer(prisma, organizationId),
          ...(retentionDeadline && {
            retentionEndsAt: retentionDeadline.toISOString(),
          }),
          contactPlan: { name: "Business" as const, checkout: false as const, price: null },
          hostedMedia: PREPAID_HOSTED_MEDIA,
          ...(computerAllowance && {
            ...(showRawUsage && {
              computerUsageMicros: {
                used: computerAllowance.usedMicros,
                limit: computerAllowance.limitMicros,
              },
            }),
            ...(computerAllowance.limitMicros > 0 && {
              computerUsagePercent: Math.floor(
                (computerAllowance.usedMicros * 100) / computerAllowance.limitMicros,
              ),
            }),
          }),
        }),
        trialEndsAt: account?.trialEndsAt?.toISOString() ?? null,
        currentPeriodEndsAt: account?.currentPeriodEndsAt?.toISOString() ?? null,
        cancelAtPeriodEnd: account?.cancelAtPeriodEnd ?? false,
        hasCustomer: Boolean(account),
        computerHoursLeft:
          computerAllowance &&
          sandboxHoursLeft(
            computerAllowance,
            resources
              ? (resources.computerAllowanceCents * 10_000) / resources.computerHours
              : sized
                ? SANDBOX_SIZE_HOURLY_COST_MICROS.standard
                : hourMicros,
          ),
        ...((prepaid || sized) && { standardComputerHours: true as const }),
        computerHoursResetAt: computerAllowance?.resetsAt?.toISOString() ?? null,
        ...(mediaLeft?.limitMicros && {
          media: {
            // A cent is 10,000 micros; a part-spent cent shows as spent.
            leftCents: Math.max(
              0,
              Math.floor((mediaLeft.limitMicros - mediaLeft.usedMicros) / 10_000),
            ),
            limitCents: mediaLeft.limitMicros / 10_000,
          },
        }),
        referral: await referrals.status(organizationId, isOwner),
        ...(prepaid ? { prepaid: true } : {}),
        ...(phoneTrialRequired ? { phoneTrialRequired: true } : {}),
      };
    }
    const { organizationId, isOwner } = await organization(actor);
    const [account, currentPrice, days, hadTrial] = await Promise.all([
      billingAccountForOrganization(prisma, organizationId),
      price(),
      trialDays(organizationId),
      organizationOwnerHadTrial(prisma, organizationId, "managed"),
    ]);
    const status = effectiveBillingStatus(account);
    return {
      access: hasBillingAccess(status),
      canManage: isOwner,
      ...(!prepaid &&
        isOwner &&
        !account?.storePurchaseToken &&
        provider.endTrial && { canEndTrial: true as const }),
      trialAvailable: !account?.subscribedAt && !hadTrial,
      trialDays: days,
      state: (status ?? "none") as BillingStatus["state"],
      price: currentPrice,
      seats: account?.seats ?? (await organizationSeatCount(prisma, organizationId)),
      trialEndsAt: account?.trialEndsAt?.toISOString() ?? null,
      currentPeriodEndsAt: account?.currentPeriodEndsAt?.toISOString() ?? null,
      cancelAtPeriodEnd: account?.cancelAtPeriodEnd ?? false,
      hasCustomer: Boolean(account),
      ...(prepaid ? { prepaid: true } : {}),
      ...(phoneTrialRequired ? { phoneTrialRequired: true } : {}),
    };
  }

  return {
    modelCreditsEnabled: modelCredits,
    referralsEnabled: referrals.enabled,
    ...storeBilling,
    async selectFunding(actor, funding, client, interval, tier) {
      const { organizationId, isOwner } =
        prepaid && funding === "byok"
          ? await prepaidBilling.invoiceOrganization(actor)
          : await managedOrganization(actor);
      // Choosing credits must see the balance left after any lapsed monthly credits expire.
      if (funding === "credits" && prepaid)
        throw new ClientError("NOT_FOUND", "Gói tín dụng model không khả dụng.");
      if (funding === "credits") await expireModelCredits(prisma, organizationId);
      const account = await creditAccount(prisma, organizationId);
      // Until checkout funds the account, keep the current plan and any pending checkout.
      if (funding === "credits" && account.balanceMicros <= 0n) return { ok: true };
      const subscription = await billingAccountForOrganization(prisma, organizationId);
      const effectiveStatus = effectiveBillingStatus(subscription);
      if (
        funding === "byok" &&
        subscription?.creditAmountCents &&
        !subscription.cancelAtPeriodEnd &&
        !["canceled", "incomplete_expired"].includes(effectiveStatus ?? "")
      )
        throw new ORPCError("CONFLICT", {
          message: "Cancel monthly credits in Billing before switching to your API key.",
        });
      // An unpaid own-key choice keeps the current funding until checkout completes.
      if (funding === "byok" && !hasModelAccess({ ...account, mode: "byok" }, effectiveStatus))
        return { ok: true, ...(await byokCheckout(actor, organizationId, client, interval, tier)) };
      if (!isOwner) throw new ORPCError("FORBIDDEN");
      await prisma.modelCreditAccount.update({
        where: { organizationId },
        data: {
          mode: funding,
          pendingCreditCheckout: false,
        },
      });
      return { ok: true };
    },

    async purchaseCredits(actor, { client, ...input }) {
      if (!modelCredits || !provider.createCreditCheckout) throw new ORPCError("NOT_FOUND");
      if (deps.managedModelsAvailable === false) throw new ORPCError("PRECONDITION_FAILED");
      const { organizationId } = await managedOrganization(actor);
      const account = await billingAccountFor(actor, organizationId);
      await creditAccount(prisma, organizationId);
      try {
        const checkout = await openCheckout(actor, account, (customerId) =>
          provider.createCreditCheckout!({
            customerId,
            ...input,
            successUrl: nativeReturnUrl(client) ?? returnUrl,
            cancelUrl: nativeReturnUrl(client) ?? `${appUrl}?billing=canceled`,
          }),
        );
        await prisma.modelCreditAccount.update({
          where: { organizationId },
          data: { pendingCreditCheckout: true },
        });
        if (input.monthly)
          deps.analytics?.capture(actor.userId, {
            name: "checkout_opened",
            plan: "credits",
            interval: "month",
            amountCents: input.amountCents,
          });
        return checkout;
      } catch (error) {
        if (error instanceof BillingCheckoutCompletedError)
          throw new ORPCError("CONFLICT", {
            message: "Manage your existing subscription in Billing",
          });
        throw error;
      }
    },

    async setMonthlyCredits(actor, amountCents, expectedAmountCents) {
      if (!modelCredits) throw new ORPCError("NOT_FOUND");
      await changeMonthlyCreditAmount({ prisma, provider, managedOrganization, sync }, actor, {
        amountCents,
        expectedAmountCents,
      });
      return { ok: true };
    },

    async computerUsage(actor) {
      const { organizationId, isOwner } = await organization(actor);
      if (!isOwner) throw new ORPCError("FORBIDDEN");
      if (!ownKeyPlans || !deps.sandbox) return { computers: [], otherHours: 0 };
      return readComputerUsage(prisma, deps.sandbox, organizationId, actor.spaceId);
    },

    ...createComputerSizes({
      prisma,
      realtime: deps.realtime,
      sizable: () => ownKeyPlans && supportsComputerSizing() === true,
      organization,
      managedOrganization,
    }),

    async modelFundingAccess(actor) {
      if (!modelCredits) {
        return { creditsAvailable: false, creditPurchasesEnabled: false };
      }
      const { organizationId, isOwner } = await organization(actor);
      if (isOwner)
        await applyAccessGrants(prisma, { ...actor, organizationId }).catch((error) =>
          getLogger().error("access grant failed", error),
        );
      const credits = await unexpiredCreditAccount(prisma, organizationId);
      const funded = credits.balanceMicros > 0n;
      return {
        creditsAvailable: credits.mode === "credits" || funded,
        starterCredits:
          funded &&
          credits.mode === "byok" &&
          (await holdsUnspentCreditGrant(prisma, organizationId)),
        creditPurchasesEnabled: deps.managedModelsAvailable ?? true,
      };
    },

    status: readStatus,
    createOrder: prepaidBilling.createOrder,
    requestCompanyInvoice: prepaidBilling.requestCompanyInvoice,
    getOrder: prepaidBilling.getOrder,
    createDemoOrder: prepaidBilling.createDemoOrder,
    demoQuote: prepaidBilling.demoQuote,
    listInvoices: prepaidBilling.listInvoices,
    settlePrepaidTransfer: prepaidBilling.settlePrepaidTransfer,
    requestTrialCode: prepaidBilling.requestTrialCode,
    verifyTrialCode: prepaidBilling.verifyTrialCode,

    async checkout(actor, client, interval, tier) {
      const { organizationId } =
        prepaid && ownKeyPlans
          ? await prepaidBilling.invoiceOrganization(actor)
          : await managedOrganization(actor);
      if (ownKeyPlans) return byokCheckout(actor, organizationId, client, interval, tier);
      let account = await billingAccountForOrganization(prisma, organizationId);
      if (account && !prepaid) {
        // Decide from the provider, not a snapshot a missed webhook may have left stale.
        await sync(account.customerId);
        account = await billingAccountForOrganization(prisma, organizationId);
      }
      const effectiveStatus = effectiveBillingStatus(account);
      if (hasBillingAccess(effectiveStatus)) {
        throw new ORPCError("CONFLICT", { message: "Already subscribed" });
      }
      // The existing subscription resumes once paid; a new checkout would bill twice.
      if (needsBillingPortal(effectiveStatus)) {
        throw new ORPCError("CONFLICT", { message: "Resume the subscription in billing" });
      }
      account ??= await createBillingAccount(prisma, {
        organizationId,
        customerId: await newCustomer(actor, organizationId),
      });
      const seats = await organizationSeatCount(prisma, organizationId);
      const trial =
        account.subscribedAt || (await organizationOwnerHadTrial(prisma, organizationId, "managed"))
          ? {}
          : { trialDays: await trialDays(organizationId) };
      try {
        return await openCheckout(actor, account, (customerId) =>
          provider.createCheckout({
            customerId,
            seats,
            ...trial,
            successUrl: nativeReturnUrl(client) ?? returnUrl,
            cancelUrl: nativeReturnUrl(client) ?? appUrl,
          }),
        );
      } catch (error) {
        if (!(error instanceof BillingCheckoutCompletedError)) throw error;
        await sync(account.customerId);
        throw new ORPCError("CONFLICT", { message: "Already subscribed" });
      }
    },

    async portal(actor, client) {
      if (prepaid) {
        throw new ClientError("NOT_FOUND", "Billing portal is not available for prepaid plans");
      }
      const { organizationId } = await managedOrganization(actor);
      const account = await billingAccountForOrganization(prisma, organizationId);
      if (!account) throw new ORPCError("NOT_FOUND", { message: "No billing account" });
      if (account.storePurchaseToken) return { url: storeProvider().manageUrl() };
      return withLiveCustomer(actor, account, (customerId) =>
        provider.createPortal({
          customerId,
          returnUrl: nativeReturnUrl(client) ?? appUrl,
        }),
      );
    },

    async endTrial(actor) {
      const endTrial = provider.endTrial?.bind(provider);
      if (!endTrial) throw new ORPCError("NOT_FOUND");
      const { organizationId } = await managedOrganization(actor);
      const account = await billingAccountForOrganization(prisma, organizationId);
      if (!account) throw new ORPCError("NOT_FOUND", { message: "No billing account" });
      if (account.storePurchaseToken)
        throw new ClientError("CONFLICT", "Manage your subscription in the app store.");
      await endTrial(account.customerId);
      await sync(account.customerId);
    },

    async switchToYearly(actor, quote) {
      await changeByokPlan(actor, yearlyPlan, { quote });
    },

    async changeTier(actor, tier, quote) {
      await changeByokPlan(actor, (from) => planAtTier(from, tier), { quote });
    },

    async renewTrial(actor, tier, interval, quote) {
      await changeByokPlan(actor, (from) => renewedPlan(from, tier, interval), {
        resume: true,
        quote,
      });
    },

    // Each billing event fixes missed seat counts; a failed update fails it, so it is redelivered.
    async sync(customerId) {
      if (prepaid) return;
      await pull(customerId);
      await reconcileSeats({ customerId });
    },
    async reportPartnerSales(customerId) {
      const account = await prisma.billingAccount.findUnique({
        where: { customerId },
        select: { organizationId: true },
      });
      await partnerSales.report(customerId, account?.organizationId ?? null);
    },

    async syncForActor(actor) {
      if (prepaid) return;
      const { organizationId } = await organization(actor);
      const account = await billingAccountForOrganization(prisma, organizationId);
      if (account?.storePurchaseToken)
        await storeBilling.syncStorePurchase(account.storePurchaseToken);
      else if (account) await sync(account.customerId);
    },

    syncSeats: (organizationId) =>
      prepaid ? Promise.resolve() : reconcileSeats({ organizationId }),
    drainSeatUpdates,

    async claimReferral(actor, code) {
      const { organizationId, isOwner } = await organization(actor);
      if (isOwner) await referrals.claim(organizationId, code, actor.userId);
    },

    async redeemCreditCode(actor, code) {
      const { organizationId } = await managedOrganization(actor);
      const credited = await grantCreditCode(prisma, {
        userId: actor.userId,
        organizationId,
        code,
      });
      await publishOrganizationChange(prisma, deps.realtime, credited);
    },

    async cancelForDeletedUser(userId) {
      const departing = new Set(await personalOrganizationIds(prisma, userId));
      for (const account of await ownedBillingAccounts(prisma, userId))
        if (departing.has(account.organizationId)) await cancel(account.organizationId);
    },

    async cancelOrganizationSubscriptions(organizationId, expectedCustomerId) {
      if (expectedCustomerId || (await billingAccountForOrganization(prisma, organizationId)))
        await cancel(organizationId, expectedCustomerId);
    },
  };
}
