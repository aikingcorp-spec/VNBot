import { ORPCError } from "@orpc/server";
import {
  changeUserTimezone,
  createReleaseFreshness,
  credentialProviderOriginsFor,
  deviceWorkScope,
  incomingCallThreadWhere,
  meetingCalendarScope,
  nativeCalendarScope,
  PushSessionEndedError,
  settleCallRequest,
} from "@rakazo/adapters";
import type { Actor, Me, SpaceChangeKind } from "@rakazo/contracts";
import { toggleStoredLab } from "@rakazo/contracts";
import {
  abortableDelay,
  approvalModeFromPreference,
  approvalPreferenceFromMode,
  ClientError,
  callRequestClientNonce,
  mergeDismissedChangelogIds,
  PRODUCT_CHANGELOG,
  RetryAfterError,
} from "@rakazo/core";
import { urlSite } from "@rakazo/core/egress";
import {
  accountPreferencesChangesScope,
  auditLogAccess,
  auditLogScope,
  botSharesChangesScope,
  commitBotUpdate,
  deploymentModelChangesScope,
  integrationInventoryScope,
  isRecordNotFound,
  isSpaceOrganizationOwner,
  listApprovalRules,
  listAuditEvents,
  listVoicePreferences,
  machineOwnerUserId,
  newestVoiceCredentialOrder,
  organizationForMember,
  pageChangesScope,
  readEffectiveApprovalRules,
  removeApprovalRule,
  reserveRateLimit,
  runAsSystem,
  runAsTenant,
  saveApprovalRule,
  saveAutoReviewPreference,
  securityRequestCaller,
  spaceStorageUsage,
  vaultChangesScope,
  voicePreferenceTarget,
} from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { aiConsentStatus, allowAiConsent, declineAiConsent } from "../account/ai-consent.js";
import { desktopPresence, registerDesktopPush } from "../account/desktop-push.js";
import { submitFeedback } from "../account/feedback.js";
import { analyticsRoutes } from "../analytics/analytics-routes.js";
import {
  createAccessGrant,
  listAccessGrants,
  listCreditCodes,
  revokeAccessGrant,
} from "../auth/access-grants.js";
import { requireAdmin } from "../auth/admins.js";
import { cloudOperationsSignals } from "../auth/cloud-operations-signals.js";
import type { BillingService } from "../billing/billing.js";
import { commerceBenefits } from "../billing/commerce.js";
import { refreshTrialMark, trialBrowser } from "../billing/trial-start.js";
import { incomingCallStream } from "../calls/incoming-call-stream.js";
import { selectVoice } from "../calls/select-voice.js";
import {
  disconnectVoiceCredential,
  effectiveVoiceStatus,
  loadDefaultVoiceCredential,
  loadVoiceCredential,
  persistVoiceCredential,
  prepareVoice,
  toVoiceCredential,
  voiceContext,
  voiceProviderFor,
  withVoiceConnection,
} from "../calls/voice.js";
import { createVoiceCatalogCache } from "../calls/voice-catalog-cache.js";
import { accountVoiceCatalog, voiceCredentialDetails } from "../calls/voice-model-connection.js";
import {
  listConnectionVoices,
  lookupConnectionVoice,
  updateVoiceRealtimeModel,
  updateVoiceSpeechModel,
} from "../calls/voice-models.js";
import { throttleKey } from "../http/window-counter.js";
import { recordCreditsChoice, startModelConnect } from "../models/model-connect-analytics.js";
import {
  configureRealtimeVoice,
  connectRealtimeVoice,
  realtimeVoiceStatus,
} from "../realtime-voice.js";
import type { RouterDeps } from "../router.js";
import { updaterRoutes } from "../updater/updater-routes.js";
import {
  approvalRuleDto,
  defaultAutoReviewPreference,
  loadAutoReviewSettings,
} from "./auto-review-settings.js";
import type { RouterContext } from "./context.js";
import {
  HEARTBEAT,
  meDto,
  mergeStreams,
  SIGNAL_FAILURE_HOLD_MS,
  userChanges,
  withHeartbeats,
} from "./shared.js";

export function accountRoutes(ctx: RouterContext) {
  const { deps, os, authed } = ctx;
  const releaseFreshness = createReleaseFreshness({ revision: deps.env?.gitSha });
  const voiceCatalogCache = createVoiceCatalogCache();
  const preferencesChanged = (userId: string) =>
    deps.events.publishSpaceChange?.(accountPreferencesChangesScope(userId), "preferences");

  return {
    releaseFreshness: authed.releaseFreshness.handler(async ({ context }) => {
      await requireAdmin(deps, context.actor.userId);
      return releaseFreshness();
    }),
    aiConsent: {
      status: authed.aiConsent.status.handler(({ context, input }) =>
        aiConsentStatus(deps, context.actor, input),
      ),
      allow: authed.aiConsent.allow.handler(({ context, input }) =>
        allowAiConsent(deps, context.actor, input),
      ),
      decline: authed.aiConsent.decline.handler(({ context, input }) =>
        declineAiConsent(deps, context.actor, input),
      ),
      revoke: authed.aiConsent.revoke.handler(async ({ context, input }) => {
        const where = {
          userId: context.actor.userId,
          spaceId: context.actor.spaceId,
          recipientKey: input.key ?? undefined,
        };
        // Withdrawing starts over: every recipient is asked about again.
        await deps.prisma.$transaction(async (tx) => {
          await tx.aiDataConsent.deleteMany({ where });
          await tx.aiDataDecline.deleteMany({ where });
        });
        return aiConsentStatus(deps, context.actor);
      }),
    },
    analytics: analyticsRoutes(ctx),
    health: os.health.handler(async () => ({ ok: true as const, version: "0.1.0" })),
    dismissComputerModeNotice: authed.dismissComputerModeNotice.handler(async ({ context }) => {
      const { actor } = context;
      if (
        !(
          (await machineOwnerUserId(deps.prisma)) === actor.userId &&
          (await isSpaceOrganizationOwner(deps.prisma, actor))
        )
      )
        throw new ClientError(
          "FORBIDDEN",
          "Chỉ chủ máy mới có thể ẩn thông báo.",
          "MACHINE_OWNER_REQUIRED",
        );
      await runAsSystem("dismiss the machine owner upgrade notice", () =>
        deps.prisma.deploymentSettings.updateMany({
          where: { id: "default", computerModeNoticeOwnerId: actor.userId },
          data: { computerModeNoticeOwnerId: null },
        }),
      );
      await deps.events.publishSpaceChange?.(
        accountPreferencesChangesScope(actor.userId),
        "preferences",
      );
      return { ok: true as const };
    }),
    me: authed.me.handler(async ({ context }): Promise<Me> => meDto(deps, context.actor)),
    feedback: {
      submit: authed.feedback.submit.handler(({ context, input }) => {
        if (!deps.billing) {
          throw new ClientError(
            "FORBIDDEN",
            "In-app feedback is only available on hosted deployments.",
          );
        }
        return submitFeedback(deps.prisma, context.actor, input);
      }),
    },
    cloudComputers: {
      size: {
        get: authed.cloudComputers.size.get.handler(
          async ({ context, input }) =>
            (await deps.billing?.computerSizeSetting(context.actor, input.scope)) ?? null,
        ),
        set: authed.cloudComputers.size.set.handler(async ({ context, input }) => {
          const billing = requireBilling(deps);
          await billing.saveComputerSizeSetting(context.actor, input.scope, input.size);
          return { ok: true as const };
        }),
      },
    },
    billing: {
      createDemoOrder: authed.billing.createDemoOrder.handler(({ context, input }) =>
        requireBilling(deps).createDemoOrder(context.actor, input),
      ),
      demoQuote: authed.billing.demoQuote.handler(({ context, input }) =>
        requireBilling(deps).demoQuote(context.actor, input),
      ),
      benefits: authed.billing.benefits.handler(async ({ context }) =>
        commerceBenefits((await deps.billing?.status(context.actor)) ?? null),
      ),
      selectFunding: authed.billing.selectFunding.handler(async ({ context, input }) => {
        const billing = requireBilling(deps);
        const started =
          input.funding === "credits" && billing.modelCreditsEnabled
            ? await startModelConnect(deps, context.actor, "credits", undefined, {
                surface: input.surface,
                appVersion: input.appVersion,
              })
            : undefined;
        const selected = await billing.selectFunding(
          context.actor,
          input.funding,
          input.client,
          input.interval,
          input.tier,
        );
        if (started) await recordCreditsChoice(deps, context.actor, started);
        return selected;
      }),
      purchaseCredits: authed.billing.purchaseCredits.handler(async ({ context, input }) =>
        requireBilling(deps).purchaseCredits(context.actor, input),
      ),
      setMonthlyCredits: authed.billing.setMonthlyCredits.handler(async ({ context, input }) =>
        requireBilling(deps).setMonthlyCredits(
          context.actor,
          input.amountCents,
          input.expectedAmountCents,
        ),
      ),
      status: authed.billing.status.handler(async ({ context, input }) => {
        const billing = requireBilling(deps);
        // A failed claim fails the request, so the client keeps the code and sends it again.
        if (input?.referralCode) await billing.claimReferral(context.actor, input.referralCode);
        const browser = trialBrowser(context);
        if (browser) await refreshTrialMark(deps.prisma, context.actor.userId, browser);
        return billing.status(context.actor);
      }),
      storageUsage: authed.billing.storageUsage.handler(async ({ context }) => {
        const usage = await spaceStorageUsage(deps.prisma, context.actor.spaceId);
        return {
          ...usage,
          usedPercent:
            usage.limitBytes === null
              ? null
              : Math.round((usage.usedBytes * 100) / usage.limitBytes),
        };
      }),
      computerUsage: authed.billing.computerUsage.handler(async ({ context }) =>
        requireBilling(deps).computerUsage(context.actor),
      ),
      refresh: authed.billing.refresh.handler(async ({ context }) => {
        const billing = requireBilling(deps);
        await billing.syncForActor(context.actor);
        return billing.status(context.actor);
      }),
      checkout: authed.billing.checkout.handler(async ({ context, input }) =>
        requireBilling(deps).checkout(context.actor, input?.client, input?.interval, input?.tier),
      ),
      startStorePurchase: authed.billing.startStorePurchase.handler(({ context }) =>
        requireBilling(deps).startStorePurchase(context.actor),
      ),
      verifyStorePurchase: authed.billing.verifyStorePurchase.handler(
        async ({ context, input }) => {
          const billing = requireBilling(deps);
          await billing.verifyStorePurchase(context.actor, input.purchaseToken);
          return billing.status(context.actor);
        },
      ),
      portal: authed.billing.portal.handler(async ({ context, input }) =>
        requireBilling(deps).portal(context.actor, input?.client),
      ),
      endTrial: authed.billing.endTrial.handler(async ({ context }) => {
        const billing = requireBilling(deps);
        await billing.endTrial(context.actor);
        return billing.status(context.actor);
      }),
      switchToYearly: authed.billing.switchToYearly.handler(async ({ context, input }) => {
        const billing = requireBilling(deps);
        await billing.switchToYearly(context.actor, input?.quote);
        return billing.status(context.actor);
      }),
      changeTier: authed.billing.changeTier.handler(async ({ context, input }) => {
        const billing = requireBilling(deps);
        await billing.changeTier(context.actor, input.tier, input.quote);
        return billing.status(context.actor);
      }),
      renewTrial: authed.billing.renewTrial.handler(async ({ context, input }) => {
        const billing = requireBilling(deps);
        await billing.renewTrial(context.actor, input.tier, input.interval, input.quote);
        return billing.status(context.actor);
      }),
      claimReferral: authed.billing.claimReferral.handler(async ({ context, input }) => {
        const claimed = await requireBilling(deps).claimReferral(context.actor, input.code);
        return { ok: true as const, claimed };
      }),
      createOrder: authed.billing.createOrder.handler(async ({ context, input }) =>
        requireBilling(deps).createOrder(context.actor, input),
      ),
      createTopUpOrder: authed.billing.createTopUpOrder.handler(({ context, input }) =>
        requireBilling(deps).createTopUpOrder(context.actor, input.credits),
      ),
      requestCompanyInvoice: authed.billing.requestCompanyInvoice.handler(({ context, input }) =>
        requireBilling(deps).requestCompanyInvoice(context.actor, input),
      ),
      eraseInvoiceDetails: authed.billing.eraseInvoiceDetails.handler(({ context }) =>
        requireBilling(deps).eraseInvoiceDetails(context.actor),
      ),
      getOrder: authed.billing.getOrder.handler(async ({ context, input }) =>
        requireBilling(deps).getOrder(context.actor, input.orderId),
      ),
      listInvoices: authed.billing.listInvoices.handler(async ({ context }) =>
        requireBilling(deps).listInvoices(context.actor),
      ),
      trialDeviceCheck: authed.billing.trialDeviceCheck.handler(async ({ context }) =>
        requireBilling(deps).trialDeviceCheck(context.actor),
      ),
      requestTrialCode: authed.billing.requestTrialCode.handler(async ({ context, input }) =>
        requireBilling(deps).requestTrialCode(
          context.actor,
          input.phone,
          trialBrowser(context),
          input.deviceEvent,
        ),
      ),
      verifyTrialCode: authed.billing.verifyTrialCode.handler(async ({ context, input }) =>
        requireBilling(deps).verifyTrialCode(context.actor, input, trialBrowser(context)),
      ),
      redeemCreditCode: authed.billing.redeemCreditCode.handler(async ({ context, input }) => {
        const billing = requireBilling(deps);
        const checkAttempts = async (subject: string) => {
          const { retryAfterSeconds } = await reserveRateLimit(deps.prisma, {
            scope: "redeem",
            subject,
            maxRequests: 10,
            windowMs: 15 * 60_000,
          });
          if (retryAfterSeconds) throw new RetryAfterError(retryAfterSeconds);
        };
        await checkAttempts(throttleKey(securityRequestCaller()?.ip));
        const org = await organizationForMember(deps.prisma, context.actor);
        if (!org?.isOwner) throw new ORPCError("FORBIDDEN");
        await checkAttempts(`org:${org.organizationId}`);
        const code = billing.modelCreditsEnabled
          ? deps.env.creditCodes?.get(input.code.toUpperCase())
          : undefined;
        if (!code)
          throw new ClientError("NOT_FOUND", "That code isn't valid", "CREDIT_CODE_INVALID");
        await billing.redeemCreditCode(context.actor, code);
        return { creditCents: code.creditCents };
      }),
    },
    accessGrants: {
      list: authed.accessGrants.list.handler(async ({ context }) => {
        await requireGrantAdmin(deps, context.actor);
        return listAccessGrants(deps.prisma);
      }),
      codes: authed.accessGrants.codes.handler(async ({ context }) => {
        await requireGrantAdmin(deps, context.actor);
        return listCreditCodes(deps.prisma, deps.env.creditCodes, deps.env.webOrigin);
      }),
      create: authed.accessGrants.create.handler(async ({ context, input }) => {
        await requireGrantAdmin(deps, context.actor);
        return createAccessGrant(deps.prisma, context.actor.userId, input);
      }),
      revoke: authed.accessGrants.revoke.handler(async ({ context, input }) => {
        await requireGrantAdmin(deps, context.actor);
        return revokeAccessGrant(deps.prisma, input.id);
      }),
    },
    preferences: {
      update: authed.preferences.update.handler(async ({ context, input }): Promise<Me> => {
        const userId = context.actor.userId;
        const botAvatarSet = input.botAvatarSet;
        // A feature the deployment turns on is not the account's choice, so it is not saved with it.
        const deploymentLabs = deps.env?.deploymentLabs ?? [];
        const computeNextLabs = (currentLabs: readonly string[]) => {
          if (input.labToggle !== undefined) {
            const { feature, enabled } = input.labToggle;
            return toggleStoredLab(
              currentLabs,
              feature,
              enabled && !deploymentLabs.includes(feature),
            );
          }
          return undefined;
        };
        const updatingLabs = input.labToggle !== undefined;
        const dismissChangelogIds = input.dismissChangelogIds;
        const baseData = {
          ...(input.locale === undefined ? {} : { locale: input.locale }),
          ...(botAvatarSet === undefined ? {} : { botAvatarSet }),
          ...input.chatPreferences,
          ...(input.chatPreferences?.chatSuggestions === undefined
            ? {}
            : { ignoredChatSuggestions: 0 }),
        };
        const updateUserLockedArrays = (includeBaseData: boolean) =>
          deps.prisma.$transaction(async (tx) => {
            const [row] = await tx.$queryRaw<
              Array<{ labs: string[]; dismissedChangelogIds: string[] }>
            >`SELECT "labs", "dismissedChangelogIds" FROM "user" WHERE "id" = ${userId} FOR UPDATE`;
            const nextLabs =
              includeBaseData && updatingLabs ? computeNextLabs(row?.labs ?? []) : undefined;
            const nextDismissed = dismissChangelogIds
              ? mergeDismissedChangelogIds(
                  row?.dismissedChangelogIds ?? [],
                  dismissChangelogIds,
                  new Set(PRODUCT_CHANGELOG.map((entry) => entry.id)),
                )
              : undefined;
            await tx.user.update({
              where: { id: userId },
              // An avatar style from an older app is accepted and ignored: there is only one.
              data: {
                ...(includeBaseData ? baseData : {}),
                ...(nextLabs === undefined ? {} : { labs: nextLabs }),
                ...(nextDismissed === undefined ? {} : { dismissedChangelogIds: nextDismissed }),
              },
            });
          });
        if (input.timezone !== undefined) {
          // The routines that took the account zone keep their local schedule in the new
          // one, and the other fields (including labs) commit in the same save. The move's
          // row lock still waits for any bot creation holding the user row, so no new bot is missed below.
          await changeUserTimezone(
            deps,
            userId,
            input.timezone,
            baseData,
            updatingLabs ? computeNextLabs : undefined,
          );
          if (dismissChangelogIds) await updateUserLockedArrays(false);
        } else if (updatingLabs || dismissChangelogIds) {
          await updateUserLockedArrays(true);
        } else {
          await deps.prisma.user.update({ where: { id: userId }, data: baseData });
        }
        await preferencesChanged(userId);
        if (input.chatPreferences?.unifiedInbox !== undefined) {
          await deps.events.publishRosterChange?.({ userIds: [userId] });
        }
        if (botAvatarSet !== undefined) {
          // Every bot of this user not pinned to another set follows the new default, in every
          // space they own bots in, announced like any edit so other devices redraw it.
          const bots = await runAsSystem("restyle the user's own bots in all their spaces", () =>
            deps.prisma.bot.findMany({
              where: { userId, avatarSetPinned: false, avatarSet: { not: botAvatarSet } },
              select: { id: true, spaceId: true, thread: { select: { id: true } } },
            }),
          );
          for (const bot of bots) {
            const threadId = bot.thread?.id;
            if (!threadId) continue;
            // A newer save changed the default again: its own pass owns the remaining bots.
            const current = await deps.prisma.user.findUniqueOrThrow({
              where: { id: userId },
              select: { botAvatarSet: true },
            });
            if (current.botAvatarSet !== botAvatarSet) break;
            // The default is saved; a bot that fails here keeps its style until the next save.
            await runAsTenant({ spaceId: bot.spaceId, userId }, () =>
              commitBotUpdate({
                prisma: deps.prisma,
                notify: (thread, seq) => deps.events.notify(thread, seq),
                spaceId: bot.spaceId,
                threadId,
                botId: bot.id,
                emitBotUpdated: true,
                // Pinned since it was listed: leave the owner's choice alone.
                expectedSettings: { avatarSetPinned: false },
                // Re-read under lock inside the transaction: a newer save of the
                // default that lands while this writes owns the bot instead.
                expectedUserAvatarSet: { userId, botAvatarSet },
                data: { avatarSet: botAvatarSet },
              }),
            ).catch((error) => {
              if (!isRecordNotFound(error)) getLogger().error("bot style restyle", error);
            });
          }
        }
        return meDto(deps, context.actor);
      }),
      adoptTimezone: authed.preferences.adoptTimezone.handler(
        async ({ context, input }): Promise<Me> => {
          // Conditional in one statement: a concurrent explicit save always wins.
          const updated = await deps.prisma.user.updateMany({
            where: { id: context.actor.userId, timezone: null },
            data: { timezone: input.timezone },
          });
          if (updated.count > 0) await preferencesChanged(context.actor.userId);
          return meDto(deps, context.actor);
        },
      ),
    },
    // Retain wire compatibility for older clients, but app accounts have no server authority.
    deployment: {
      get: authed.deployment.get.handler(() => {
        throw new ORPCError("FORBIDDEN");
      }),
      update: authed.deployment.update.handler(() => {
        throw new ORPCError("FORBIDDEN");
      }),
    },
    security: {
      events: authed.security.events.handler(() => {
        throw new ORPCError("FORBIDDEN");
      }),
    },
    audit: {
      events: authed.audit.events.handler(async ({ context, input }) => {
        const access = await auditLogAccess(deps.prisma, context.actor);
        if (!access) throw new ORPCError("FORBIDDEN");
        return runAsSystem("read the organization's audit log", () =>
          listAuditEvents(deps.prisma, access.organizationId, auditLogScope(access, input)),
        );
      }),
    },
    ...updaterRoutes(ctx),
    approvalRules: {
      effective: authed.approvalRules.effective.handler(async ({ context }) => {
        const { target, rules, preference } = await readEffectiveApprovalRules(
          deps.prisma,
          context.actor,
        );
        return {
          target,
          rules: rules.map(approvalRuleDto),
          mode: approvalModeFromPreference(preference ?? defaultAutoReviewPreference),
        };
      }),
      list: authed.approvalRules.list.handler(async ({ context, input }) => {
        const rows = await listApprovalRules(deps.prisma, context.actor, input?.scope);
        return rows.map(approvalRuleDto);
      }),
      set: authed.approvalRules.set.handler(async ({ context, input }) => {
        const { scope, expectedTarget, ...rule } = input;
        const saved = await deps.prisma.$transaction((tx) =>
          saveApprovalRule(tx, context.actor, rule, scope, expectedTarget),
        );
        await preferencesChanged(context.actor.userId);
        return approvalRuleDto(saved);
      }),
      remove: authed.approvalRules.remove.handler(async ({ context, input }) => {
        await deps.prisma.$transaction((tx) =>
          removeApprovalRule(tx, context.actor, input.id, input.scope, input.expectedTarget),
        );
        await preferencesChanged(context.actor.userId);
        return { ok: true as const };
      }),
    },
    // The user's own list for the external-link prompt, kept apart from approval rules: a
    // trusted link site never lets a bot fetch, and a site rule never skips the prompt.
    trustedLinkSites: {
      list: authed.trustedLinkSites.list.handler(async ({ context }) => {
        const rows = await deps.prisma.trustedLinkSite.findMany({
          where: { userId: context.actor.userId },
          orderBy: { site: "asc" },
        });
        return rows.map((row) => row.site);
      }),
      trust: authed.trustedLinkSites.trust.handler(async ({ context, input }) => {
        // The server names the site, so the list only ever holds sites.
        const site = urlSite(input.url);
        if (!site) throw new ORPCError("BAD_REQUEST", { message: "Not a web link." });
        await deps.prisma.trustedLinkSite.createMany({
          data: { userId: context.actor.userId, site },
          skipDuplicates: true,
        });
        return { site };
      }),
      remove: authed.trustedLinkSites.remove.handler(async ({ context, input }) => {
        await deps.prisma.trustedLinkSite.deleteMany({
          where: { userId: context.actor.userId, site: input.site },
        });
        return { ok: true as const };
      }),
    },
    autoReview: {
      get: authed.autoReview.get.handler(async ({ context, input }) => {
        return loadAutoReviewSettings(deps, context.actor, input?.scope);
      }),
      set: authed.autoReview.set.handler(async ({ context, input }) => {
        await deps.prisma.$transaction((tx) =>
          saveAutoReviewPreference(
            tx,
            context.actor,
            input.mode
              ? approvalPreferenceFromMode(input.mode)
              : { enabled: input.enabled, skipApprovals: input.skipApprovals },
            defaultAutoReviewPreference,
            input.scope,
            input.expectedTarget,
          ),
        );
        await preferencesChanged(context.actor.userId);
        return loadAutoReviewSettings(deps, context.actor, input.scope);
      }),
    },
    notifications: {
      subscribe: authed.notifications.subscribe.handler(async function* ({ context, input }) {
        const {
          followChatAlerts,
          followOrganizationChanges,
          followRosterChanges,
          followSpaceChanges,
        } = deps.events;
        if (!followChatAlerts) throw new ORPCError("NOT_FOUND");
        const { spaceId, userId } = context.actor;
        const spaceChanges = async function* (
          signal: AbortSignal,
          special?:
            | "meetingCalendar"
            | "nativeCalendar"
            | "deviceWork"
            | "pages"
            | "deploymentModel"
            | "preferences"
            | "botShares"
            | "integrationInventory"
            | "vault",
        ): AsyncGenerator<{ spaceChange: SpaceChangeKind }> {
          if (!followSpaceChanges) return;
          let scope = spaceId;
          if (special === "meetingCalendar") {
            if (!deps.meetingCalendar) return;
            scope = meetingCalendarScope(spaceId, userId);
          } else if (special === "nativeCalendar") {
            if (!context.nativeSessionId) return;
            scope = nativeCalendarScope({ spaceId, userId, sessionId: context.nativeSessionId });
          } else if (special === "deviceWork") {
            scope = deviceWorkScope(userId);
          } else if (special === "pages") {
            scope = pageChangesScope(userId);
          } else if (special === "deploymentModel") {
            scope = deploymentModelChangesScope;
          } else if (special === "preferences") {
            scope = accountPreferencesChangesScope(userId);
          } else if (special === "botShares") {
            scope = botSharesChangesScope(userId);
          } else if (special === "integrationInventory") {
            scope = integrationInventoryScope(userId);
          } else if (special === "vault") {
            scope = vaultChangesScope(userId);
          }
          // The app re-reads what these cover only on signals, so a failure ends the stream and
          // the app reconnects and re-reads. Alerts keep flowing for a while first, so a lasting
          // failure costs one reconnect every half minute rather than a tight loop.
          try {
            for await (const spaceChange of followSpaceChanges(scope, signal)) {
              if (
                special
                  ? spaceChange === special ||
                    (special === "preferences" && spaceChange === "memory") ||
                    (special === "deploymentModel" && spaceChange === "botTemplates")
                  : spaceChange !== "meetingCalendar" &&
                    spaceChange !== "nativeCalendar" &&
                    spaceChange !== "deviceWork" &&
                    spaceChange !== "deploymentModel" &&
                    spaceChange !== "botTemplates" &&
                    spaceChange !== "preferences" &&
                    spaceChange !== "botShares" &&
                    spaceChange !== "integrationInventory" &&
                    spaceChange !== "vault" &&
                    spaceChange !== "cloudOperations"
              )
                yield { spaceChange };
            }
          } catch (error) {
            await abortableDelay(SIGNAL_FAILURE_HOLD_MS, signal);
            throw error;
          }
        };
        const alerts = !context.spacePaused && input?.desktopAlerts;
        const desktop = desktopPresence(deps, context, alerts);
        const frames = withHeartbeats(context, (signal) =>
          context.spacePaused
            ? mergeStreams(
                userChanges(userId, followRosterChanges, "roster", signal),
                spaceChanges(signal, "integrationInventory"),
                userChanges(userId, followOrganizationChanges, "organizations", signal),
              )
            : mergeStreams(
                followChatAlerts(userId, spaceId, signal, desktop.onListening),
                userChanges(userId, followRosterChanges, "roster", signal),
                spaceChanges(signal),
                ...(input?.cloudOperations ? [cloudOperationsSignals(deps, context, signal)] : []),
                spaceChanges(signal, "meetingCalendar"),
                spaceChanges(signal, "nativeCalendar"),
                // Only a paired phone acts on it; it reads its work with its own credential.
                ...(context.nativeSessionId && !context.desktopDevice
                  ? [spaceChanges(signal, "deviceWork")]
                  : []),
                spaceChanges(signal, "pages"),
                spaceChanges(signal, "deploymentModel"),
                spaceChanges(signal, "preferences"),
                spaceChanges(signal, "botShares"),
                spaceChanges(signal, "integrationInventory"),
                // Only provider logins change the vault behind the person's back.
                ...(credentialProviderOriginsFor(userId).length
                  ? [spaceChanges(signal, "vault")]
                  : []),
                userChanges(userId, followOrganizationChanges, "organizations", signal),
              ),
        );
        for await (const next of desktop.follow(frames)) {
          if (next === HEARTBEAT) yield { type: "heartbeat" as const };
          else if (next === "chat") yield { type: "roster" as const, chatOnly: true as const };
          else if (typeof next === "string") yield { type: next };
          else if ("spaceChange" in next) yield { type: next.spaceChange };
          else if (next.spaceId === spaceId) yield { type: "alert" as const, alert: next };
        }
      }),
      subscribeCalls: incomingCallStream(ctx),
      declineIncomingCall: authed.notifications.declineIncomingCall.handler(
        async ({ context, input }) => {
          if (!deps.env?.phoneCallsEnabled) throw new ORPCError("NOT_FOUND");
          // A locked device has only the call id, and may be viewing a different Space.
          const settled = await runAsSystem(
            "decline the signed-in call owner's incoming call",
            async () => {
              const message = await deps.prisma.message.findFirst({
                where: {
                  clientNonce: callRequestClientNonce(input.callId),
                  role: "bot",
                  thread: incomingCallThreadWhere(context.actor.userId),
                },
                select: { threadId: true },
              });
              if (!message) throw new ORPCError("NOT_FOUND");
              return settleCallRequest(deps, {
                threadId: message.threadId,
                userId: context.actor.userId,
                callId: input.callId,
                from: ["ringing"],
                status: "declined",
              });
            },
          );
          if (settled?.status !== "declined") throw new ORPCError("CONFLICT");
          return { ok: true as const };
        },
      ),
      registerCallPush: authed.notifications.registerCallPush.handler(
        async ({ context, input }) => {
          if (!context.sessionId) throw new ORPCError("UNAUTHORIZED");
          try {
            await deps.pushTokens.saveDevice?.(context.actor.userId, input, context.sessionId);
          } catch (error) {
            if (error instanceof PushSessionEndedError)
              throw new ClientError("UNAUTHORIZED", "Unauthorized");
            throw error;
          }
          return { ok: true as const };
        },
      ),
      registerPush: authed.notifications.registerPush.handler(async ({ context, input }) => {
        const sessionId = context.sessionId;
        if (!sessionId) throw new ORPCError("UNAUTHORIZED");
        try {
          await deps.pushTokens.save(
            context.actor.userId,
            input.token,
            sessionId,
            input.presentation,
          );
        } catch (error) {
          if (error instanceof PushSessionEndedError)
            throw new ClientError("UNAUTHORIZED", "Unauthorized");
          throw error;
        }
        return { ok: true as const };
      }),
      registerDesktopPush: authed.notifications.registerDesktopPush.handler(({ context, input }) =>
        registerDesktopPush(deps, context, input.token),
      ),
      unregisterPush: authed.notifications.unregisterPush.handler(async ({ context }) => {
        if (context.sessionId) {
          // Only the calling session's registration: another device of this account,
          // which registered from its own session, keeps its notifications.
          await Promise.all([
            deps.pushTokens.endSession(context.actor.userId, context.sessionId),
            deps.workActivities?.endSession(context.actor.userId, context.sessionId),
          ]);
          return { ok: true as const };
        }
        await deps.pushTokens.remove(context.actor.userId);
        return { ok: true as const };
      }),
      followWorkActivity: authed.notifications.followWorkActivity.handler(
        async ({ context, input }) => {
          // The card ends with the session that registered it.
          if (!context.sessionId) throw new ORPCError("UNAUTHORIZED");
          if (!input.token) return { following: Boolean(deps.workActivities) };
          const following = await deps.workActivities?.register(
            context.actor.userId,
            context.sessionId,
            input.token,
          );
          return { following: following ?? false };
        },
      ),
      registerWorkActivityStarts: authed.notifications.registerWorkActivityStarts.handler(
        async ({ context, input }) => {
          // The phone stops getting cards with the session that registered it.
          if (!context.sessionId) throw new ORPCError("UNAUTHORIZED");
          await deps.workActivities?.registerStarts(
            context.actor.userId,
            context.sessionId,
            input.token,
          );
          return { ok: true as const };
        },
      ),
    },
    voice: {
      realtime: {
        status: authed.voice.realtime.status.handler(async ({ context }) =>
          realtimeVoiceStatus(deps, context.actor),
        ),
        configure: authed.voice.realtime.configure.handler(async ({ context, input }) => {
          await configureRealtimeVoice(deps, context.actor, input);
          return { ok: true as const };
        }),
        connect: authed.voice.realtime.connect.handler(({ context, input }) =>
          connectRealtimeVoice(
            deps,
            context.actor,
            input,
            context.signal ?? new AbortController().signal,
          ),
        ),
      },
      catalog: authed.voice.catalog.handler(async ({ context }) =>
        accountVoiceCatalog(deps, context.actor),
      ),
      status: authed.voice.status.handler(async ({ context, input }) => {
        return effectiveVoiceStatus(deps, context.actor, input?.scope);
      }),
      credentials: authed.voice.credentials.handler(async ({ context, input }) => {
        const target = await voicePreferenceTarget(deps.prisma, context.actor, input?.scope);
        const [rows, preferences] = await Promise.all([
          deps.prisma.userVoiceCredential.findMany({
            where: { userId: context.actor.userId },
            orderBy: newestVoiceCredentialOrder,
          }),
          listVoicePreferences(deps.prisma, target),
        ]);
        const byCredential = new Map(preferences.map((saved) => [saved.credentialId, saved]));
        const details = await voiceCredentialDetails(deps, context.actor, rows);
        return rows.map((row, index) => {
          const preference = byCredential.get(row.id);
          return toVoiceCredential({
            ...row,
            isDefault: preference?.isDefault ?? false,
            voiceId: preference?.voiceId ?? "",
            speechModel: preference?.speechModel ?? "",
            realtimeModel: preference?.realtimeModel,
            ...details[index],
          });
        });
      }),
      connect: authed.voice.connect.handler(async ({ context, input }) => {
        const credential = await persistVoiceCredential(deps, context.actor, {
          provider: input.provider,
          plaintext: input.apiKey,
          modelCredentialId: input.modelCredentialId,
          voiceId: input.voiceId,
          speechModel: input.speechModel,
          baseUrl: input.baseUrl,
          sttBaseUrl: input.sttBaseUrl,
          sttApiKey: input.sttApiKey,
          ttsModel: input.ttsModel,
          sttModel: input.sttModel,
          transcriptionVocabulary: input.transcriptionVocabulary,
          scope: input.scope,
          signal: context.signal,
        });
        await preferencesChanged(context.actor.userId);
        return credential;
      }),
      disconnect: authed.voice.disconnect.handler(async ({ context, input }) => {
        const result = await disconnectVoiceCredential(deps, context.actor, {
          provider: input.provider,
        });
        await preferencesChanged(context.actor.userId);
        return result;
      }),
      setVoice: authed.voice.setVoice.handler(async ({ context, input }) => {
        const status = await selectVoice(deps, context.actor, input);
        await preferencesChanged(context.actor.userId);
        return status;
      }),
      setSpeechModel: authed.voice.setSpeechModel.handler(async ({ context, input }) => {
        const credential = await updateVoiceSpeechModel(deps, context.actor, {
          ...input,
          signal: context.signal,
        });
        voiceCatalogCache.clear();
        await preferencesChanged(context.actor.userId);
        return credential;
      }),
      setRealtimeModel: authed.voice.setRealtimeModel.handler(async ({ context, input }) => {
        const credential = await updateVoiceRealtimeModel(deps, context.actor, {
          ...input,
          signal: context.signal,
        });
        await preferencesChanged(context.actor.userId);
        return credential;
      }),
      voices: authed.voice.voices.handler(async ({ context, input }) => {
        // A named provider lists its voices even before the copy has a default voice.
        const row = input.provider
          ? await loadVoiceCredential(
              deps,
              context.actor,
              input.provider,
              input.scope,
              context.signal,
            )
          : await loadDefaultVoiceCredential(deps, context.actor, input.scope, context.signal);
        if (!row) return [];
        const { provider, speechModel, realtimeModel } = row.cred;
        const language = input.language?.trim().toLowerCase() || undefined;
        return withVoiceConnection(provider, row.linked, () =>
          voiceCatalogCache.get(
            context.actor,
            row.catalogId,
            ["voices", provider, speechModel ?? "", language, realtimeModel ?? ""],
            () =>
              listConnectionVoices(deps, context.actor, row, {
                language: input.language,
                signal: AbortSignal.timeout(20_000),
              }),
          ),
        );
      }),
      lookupVoice: authed.voice.lookupVoice.handler(({ context, input }) =>
        lookupConnectionVoice(deps, context.actor, { ...input, signal: context.signal }),
      ),
      models: authed.voice.models.handler(async ({ context, input }) => {
        const row = await loadVoiceCredential(
          deps,
          context.actor,
          input.provider,
          input.scope,
          context.signal,
        );
        if (!row) return [];
        const provider = await voiceProviderFor(deps, row.cred.provider);
        if (!provider.listModels) return [];
        return withVoiceConnection(row.cred.provider, row.linked, () =>
          voiceCatalogCache.get(context.actor, row.catalogId, ["models", row.cred.provider], () =>
            provider.listModels!(
              row.apiKey,
              voiceContext(context.actor, AbortSignal.timeout(20_000)),
            ),
          ),
        );
      }),
      prepare: authed.voice.prepare.handler(async ({ context, input }) =>
        prepareVoice(deps, context.actor, { ...input, signal: context.signal }),
      ),
    },
  };
}

function requireBilling(deps: RouterDeps): BillingService {
  if (!deps.billing) throw new ORPCError("NOT_FOUND", { message: "Billing is not enabled" });
  return deps.billing;
}

async function requireGrantAdmin(deps: RouterDeps, actor: Actor) {
  await requireAdmin(deps, actor.userId);
  if (!deps.billing?.modelCreditsEnabled)
    throw new ORPCError("NOT_FOUND", { message: "Model credits are not enabled" });
}
