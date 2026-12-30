import { ORPCError } from "@orpc/server";
import {
  accountVaultSpaces,
  archiveBot,
  backUpArtifactRemoval,
  carriedBotModelPin,
  forgetBotSecret,
  forgetPageShareSecrets,
  groupsRemovedByDeletingBot,
  listVaultItems,
  listVaultItemUses,
  refreshProviderLogins,
  releaseCalendarAutoJoin,
  removeStoredArtifacts,
  resumeQuotaWait,
  revealBotSecret,
  stopCancelledGroupRuns,
  storeBotWebhookKey,
  switchBotComputer,
} from "@rakazo/adapters";
import type { Actor, UpdateBotInput } from "@rakazo/contracts";
import {
  BotAvatarSetSchema,
  botInboundPath,
  botInboundUrl,
  disabledBuiltinToolSet,
  mergeDisabledBuiltinTools,
  resolveBotAvatarSet,
} from "@rakazo/contracts";
import { ClientError, displayName } from "@rakazo/core";
import type { Prisma } from "@rakazo/db";
import {
  assertCanChangeBot,
  assertCanRestoreLockedBot,
  botAsSeenBy,
  botProfileLabelsChanged,
  commitBotUpdate,
  conversationModeOf,
  deploymentModelChangesScope,
  distributeBot,
  effectiveBillingStatus,
  getBotAccess,
  IsolationError,
  isRecordNotFound,
  recordAuditEvent,
  recordSecurityEvent,
  runAsSystem,
  setBotAccess,
  setBotNotifyFor,
  settingsTarget,
} from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { requireIdentityConfirmation } from "../auth/identity-confirmation.js";
import type { AgentImportServices } from "../bots/agent-import.js";
import {
  agentImportSetupState,
  createImportedBot,
  createImportedBots,
  previewAgentImport,
} from "../bots/agent-import.js";
import { createImportedGroups } from "../bots/agent-import-groups.js";
import { deleteAgentSecret, listAgentSecrets, putAgentSecret } from "../bots/agent-secrets.js";
import { enqueueBotIntroRun } from "../bots/bot-intro.js";
import { validateBotModelUpdate } from "../bots/bot-model-update.js";
import { loadBotForRemoval, memberComputersOnModeSwitch } from "../bots/bot-removal.js";
import { anySharedAsTemplate } from "../bots/bot-template-shares.js";
import { botUpdateAccess } from "../bots/bot-update-access.js";
import { botUpdateData, expectedModelFor, ownMuteWrite } from "../bots/bot-update-data.js";
import {
  createBotShare,
  importBotFile,
  importBotShare,
  listBotShares,
  portableBotSnapshot,
  previewBotShare,
  previewSharedBotFile,
  revokeBotShare,
} from "../bots/enterprise/bot-shares.js";
import { botEmailRoutes } from "../email/bot-email-address.js";
import { restoreBotAndRoutines, resumeRoutinesAfterRestore } from "../routines/routine-resume.js";
import { resolveShareWebOrigin } from "../share-web-origin.js";
import { changedBotSettings, proactiveSettingsChange } from "../telemetry/bot-setting-analytics.js";
import { purgeClearedThreadMemory } from "../threads/thread-memory.js";
import { loadMessagePage } from "../threads/thread-message-pages.js";
import { botDetailsRoutes } from "./bot-details.js";
import { botTemplateRoutes } from "./bot-templates.js";
import type { RouterContext } from "./context.js";
import { computerContext, THREAD_MESSAGE_PAGE_SIZE, vaultScope } from "./shared.js";
import {
  botSecretMetadataDto,
  importVaultLogins,
  saveVaultCredential,
} from "./vault-credentials.js";

export { enqueueBotIntroRun } from "../bots/bot-intro.js";

export function botsRoutes(ctx: RouterContext) {
  const { deps, repos, botModelValidation, removeBot, agentImportServices, groupRepos, authed } =
    ctx;
  // Archiving, restoring or deleting a shared bot hides, brings back or removes its listing in
  // Bot templates for everyone on this server, so open lists read again.
  const templateListingChanged = async (shared: boolean) => {
    if (shared) await deps.events.publishSpaceChange?.(deploymentModelChangesScope, "botTemplates");
  };
  async function cloudPlan(actor: Actor) {
    const row = await deps.prisma.space.findUniqueOrThrow({
      where: { id: actor.spaceId },
      select: {
        organization: {
          select: {
            billing: {
              select: { status: true, prepaid: true, trialEndsAt: true, currentPeriodEndsAt: true },
            },
          },
        },
      },
    });
    return effectiveBillingStatus(row.organization.billing);
  }
  async function canCreateShare(actor: Actor) {
    if (deps.billing) return (await cloudPlan(actor)) === "active";
    return Boolean(
      deps.localDeviceId && (await deps.remoteRegistry?.list())?.portal.edition === "team",
    );
  }
  async function requiresSharePlan(actor: Actor) {
    if (!deps.billing) return false;
    const status = await cloudPlan(actor);
    return status !== "active" && status !== "trialing";
  }

  return {
    bots: {
      list: authed.bots.list.handler(async ({ context }) => repos.listBots(context.actor)),
      listArchived: authed.bots.listArchived.handler(async ({ context }) =>
        repos.listBots(context.actor, { archived: true }),
      ),
      ...botDetailsRoutes(ctx),
      create: authed.bots.create.handler(async ({ context, input }) => {
        const bot = await repos.createBot(context.actor, input);
        deps.analytics?.capture(context.actor.userId, { name: "bot_created", origin: "custom" });
        await enqueueBotIntroRun(deps, context.actor, bot).catch((error) => {
          getLogger().error("bot intro run enqueue", error);
        });
        return bot;
      }),
      importPreview: authed.bots.importPreview.handler(async ({ context, input }) =>
        previewAgentImport(agentImportServices as AgentImportServices, context.actor, input),
      ),
      // An imported bot starts inert: no intro run, paused routines, unapproved servers.
      importCreate: authed.bots.importCreate.handler(async ({ context, input }) => {
        const result = await createImportedBot(
          agentImportServices,
          context.actor,
          input,
          context.signal,
        );
        deps.analytics?.capture(context.actor.userId, { name: "bot_created", origin: "import" });
        return result;
      }),
      importMany: authed.bots.importMany.handler(async ({ context, input }) => {
        const result = await createImportedBots(
          agentImportServices,
          context.actor,
          input,
          context.signal,
        );
        for (const item of result) {
          if ("bot" in item) {
            deps.analytics?.capture(context.actor.userId, {
              name: "bot_created",
              origin: "import",
            });
          }
        }
        return result;
      }),
      importGroups: authed.bots.importGroups.handler(async ({ context, input }) =>
        createImportedGroups(
          agentImportServices as AgentImportServices,
          context.actor,
          input,
          context.signal,
        ),
      ),
      importSetupState: authed.bots.importSetupState.handler(async ({ context, input }) =>
        agentImportSetupState(agentImportServices as AgentImportServices, context.actor, input),
      ),
      ...botTemplateRoutes(ctx),
      duplicate: authed.bots.duplicate.handler(async ({ context, input }) => {
        const source = await repos.getBot(context.actor, input.botId);
        const sourceDefault = await deps.prisma.bot.findUnique({
          where: { id: source.id },
          select: { notifyOnFinish: true },
        });
        const duplicate = await repos.createBot(context.actor, {
          name: duplicateBotName(source.name),
          description: source.description,
          instructions: source.instructions,
          notifyOnFinish: sourceDefault?.notifyOnFinish ?? true,
          dailyCheckIns: source.dailyCheckIns,
          color: source.color,
          avatarSet: resolveBotAvatarSet(source.avatarSet),
          avatarSetPinned: source.avatarSetPinned,
          computerMode: source.computer?.scope === "dedicated" ? "dedicated" : "team",
          ...carriedBotModelPin(source),
          disabledBuiltinTools: source.disabledBuiltinTools,
          replyMode: source.replyMode,
          conversationMode: conversationModeOf(source),
        });
        const assignments = await deps.prisma.botMcpServer.findMany({
          where: {
            botId: source.id,
            spaceId: context.actor.spaceId,
            userId: context.actor.userId,
          },
        });
        if (assignments.length) {
          await deps.prisma.botMcpServer.createMany({
            data: assignments.map((assignment) => ({
              spaceId: context.actor.spaceId,
              userId: context.actor.userId,
              botId: duplicate.id,
              serverId: assignment.serverId,
              allowAllTools: assignment.allowAllTools,
              allowedTools: assignment.allowedTools as Prisma.InputJsonValue,
            })),
          });
        }
        deps.analytics?.capture(context.actor.userId, { name: "bot_created", origin: "duplicate" });
        return duplicate;
      }),
      reorder: authed.bots.reorder.handler(async ({ context, input }) => {
        await repos.reorderBots(context.actor, input.botIds, input.expectedBotIds);
        return { ok: true as const };
      }),
      update: authed.bots.update.handler(async ({ context, input }) => {
        const existing = await repos.getBot(context.actor, input.botId);
        const modeChange = await botUpdateAccess(deps.prisma, context.actor, existing, input);
        const expectedTools = input.expectedDisabledBuiltinTools;
        if (expectedTools) {
          const current = disabledBuiltinToolSet(existing.disabledBuiltinTools);
          const expected = disabledBuiltinToolSet(expectedTools);
          if (expected.size !== current.size || [...expected].some((tool) => !current.has(tool))) {
            throw new ClientError("CONFLICT", "Tool settings changed. Try again.");
          }
        }
        if (input.sectionId) {
          const section = await deps.prisma.botSection.findFirst({
            where: {
              id: input.sectionId,
              spaceId: context.actor.spaceId,
            },
            select: { id: true },
          });
          if (!section) throw new IsolationError();
        }
        const expectedPin = input.expectedSettings?.modelCredentialId;
        if (
          expectedPin &&
          !(await deps.prisma.userModelCredential.findFirst({
            where: { id: expectedPin, userId: context.actor.userId },
            select: { id: true },
          }))
        ) {
          throw new ClientError("CONFLICT", "Settings changed; review the current settings first.");
        }
        const { modelPatch, thinkingLevel } = await validateBotModelUpdate(
          deps.prisma,
          botModelValidation(context.actor),
          context.actor,
          existing,
          input,
        );
        if (!existing.thread) throw new IsolationError();
        const owner =
          input.avatarSet || input.followDefaultAvatarSet
            ? await deps.prisma.user.findUniqueOrThrow({
                where: { id: existing.userId },
                select: { botAvatarSet: true },
              })
            : undefined;
        const avatarSet = input.followDefaultAvatarSet
          ? resolveBotAvatarSet(owner?.botAvatarSet)
          : input.avatarSet;
        const compareAvatar =
          input.expectedColor !== undefined || input.expectedAvatarSet !== undefined;
        // Notifications are each member's own, so compare with the caller's own mute.
        const before =
          input.notifyOnFinish === undefined
            ? existing
            : await botAsSeenBy(
                deps.prisma,
                { botId: input.botId, userId: context.actor.userId },
                existing,
              );
        const data = botUpdateData(input, {
          avatarSet,
          avatarSetPinned: owner && avatarSet !== resolveBotAvatarSet(owner.botAvatarSet),
          modelPatch,
          // The change was validated above against the allowed levels.
          thinkingLevel: thinkingLevel as UpdateBotInput["thinkingLevel"],
          conversationMode: modeChange ? input.conversationMode : undefined,
        });
        if (data.disabledBuiltinTools !== undefined) {
          data.disabledBuiltinTools = mergeDisabledBuiltinTools(
            data.disabledBuiltinTools,
            existing.disabledBuiltinTools,
            expectedTools,
          );
        }
        const expectedModel = expectedModelFor(
          existing,
          Boolean(modelPatch) || thinkingLevel !== undefined,
        );
        // A mute alone is the member's own: the shared bot and its updatedAt stay as they are.
        const ownMute = await ownMuteWrite(
          deps.prisma,
          { botId: input.botId, userId: context.actor.userId },
          existing,
          input.notifyOnFinish,
        );
        const writesShared =
          input.isPrimary !== undefined ||
          input.proactiveEnabled !== undefined ||
          Object.values(data).some((value) => value !== undefined) ||
          input.expectedInstructions !== undefined ||
          input.expectedSettings !== undefined ||
          compareAvatar ||
          expectedTools ||
          expectedModel !== undefined;
        if (writesShared) {
          const updated = await commitBotUpdate({
            onModeSwitch: memberComputersOnModeSwitch(deps, context.actor, input),
            actor: context.actor,
            prisma: deps.prisma,
            notify: (threadId, seq) => deps.events.notify(threadId, seq),
            spaceId: context.actor.spaceId,
            threadId: existing.thread.id,
            botId: input.botId,
            isPrimary: input.isPrimary,
            proactiveEnabled: input.proactiveEnabled,
            emitBotUpdated:
              input.isPrimary !== undefined ||
              input.proactiveEnabled !== undefined ||
              botProfileLabelsChanged({ ...input, avatarSet }) ||
              input.expectedSettings !== undefined ||
              input.dailyCheckIns !== undefined ||
              input.speakInInternalMeetings !== undefined ||
              input.speakInExternalMeetings !== undefined ||
              input.replyMode !== undefined ||
              modeChange,
            expectedInstructions: input.expectedInstructions,
            expectedModel,
            expectedSettings: {
              ...input.expectedSettings,
              color: input.expectedColor,
              avatarSet: input.expectedAvatarSet,
            },
            expectedUserAvatarSet: owner
              ? { userId: existing.userId, botAvatarSet: owner.botAvatarSet }
              : undefined,
            expectedDisabledBuiltinTools: expectedTools ? existing.disabledBuiltinTools : undefined,
            // The caller's mute lands with the profile, so a failed save changes neither.
            ownNotify: ownMute,
            data,
          }).catch((error) => {
            if (expectedTools && isRecordNotFound(error))
              throw new ClientError("CONFLICT", "Tool settings changed. Try again.");
            if (compareAvatar && isRecordNotFound(error))
              throw new ClientError("CONFLICT", "Avatar changed. Open the editor again.");
            if (input.expectedSettings && isRecordNotFound(error))
              throw new ClientError(
                "CONFLICT",
                "Settings changed; review the current settings first.",
              );
            if (expectedModel && isRecordNotFound(error))
              throw new ClientError("CONFLICT", "Model settings changed. Try again.");
            throw error;
          });
          if (!updated) throw new ClientError("CONFLICT", "Avatar changed. Open the editor again.");
          if (modelPatch) await resumeQuotaWait(deps, context.actor, input.botId);
        }
        if (ownMute && !writesShared)
          await setBotNotifyFor(
            deps.prisma,
            { botId: input.botId, spaceId: context.actor.spaceId, userId: context.actor.userId },
            ownMute.notify,
          );
        const view = await repos.getBotView(context.actor, input.botId);
        const change = proactiveSettingsChange(existing, view, context.actor.userId, input);
        if (change) deps.analytics?.capture(context.actor.userId, change);
        for (const setting of changedBotSettings(before, input)) {
          deps.analytics?.capture(context.actor.userId, { name: "bot_setting_changed", setting });
        }
        return view;
      }),
      getAccess: authed.bots.getAccess.handler(({ context, input }) =>
        getBotAccess(deps.prisma, context.actor, input.botId),
      ),
      distribute: authed.bots.distribute.handler(async ({ context, input }) => {
        const access = await distributeBot(deps.prisma, context.actor, input);
        await recordAuditEvent({
          action: "space.member.added",
          actor: { type: "user", id: context.actor.userId },
          spaceId: context.actor.spaceId,
          target: { type: "user", id: input.userId },
        });
        return access;
      }),
      setAccess: authed.bots.setAccess.handler(({ context, input }) =>
        setBotAccess(deps.prisma, context.actor, input, (tx, retained) =>
          releaseCalendarAutoJoin(tx, input.botId, deps, retained),
        ),
      ),
      restoreInstructions: authed.bots.restoreInstructions.handler(async ({ context, input }) => {
        const bot = await repos.getBot(context.actor, input.botId);
        await assertCanChangeBot(deps.prisma, context.actor, bot);
        if (!bot.thread) throw new IsolationError();
        await commitBotUpdate({
          actor: context.actor,
          prisma: deps.prisma,
          notify: (threadId, seq) => deps.events.notify(threadId, seq),
          spaceId: context.actor.spaceId,
          threadId: bot.thread.id,
          botId: bot.id,
          data: {},
          emitBotUpdated: true,
          expectedInstructions: input.expectedInstructions,
          instructionRestore: { versionId: input.versionId, undo: input.undo },
        });
        return repos.getBotView(context.actor, input.botId);
      }),
      setComputer: authed.bots.setComputer.handler(async ({ context, input }) => {
        const { bot, switched } = await switchBotComputer(
          { ...deps, repos },
          context.actor,
          input.botId,
          input.mode,
        );
        if (switched) {
          await deps.events.publishSpaceChange?.(context.actor.spaceId, "browserRouting");
          deps.analytics?.capture(context.actor.userId, {
            name: "bot_setting_changed",
            setting: "computer",
          });
        }
        return bot;
      }),
      archive: authed.bots.archive.handler(async ({ context, input }) => {
        const bot = await repos.getBot(context.actor, input.botId, { includeArchived: true });
        await assertCanChangeBot(deps.prisma, context.actor, bot, { manageAccess: true });
        await archiveBot(
          {
            meetingCalendar: deps.meetingCalendar,
            prisma: deps.prisma,
            sandbox: deps.sandbox,
            home: deps.home,
            jobs: deps.jobs,
            events: deps.events,
            artifacts: deps.artifacts,
            dataDir: deps.dataDir,
          },
          bot,
          computerContext(context.actor, bot.id, "archive"),
          { actor: context.actor },
        );
        await templateListingChanged(await anySharedAsTemplate(deps.prisma, [bot.id]));
        deps.analytics?.capture(context.actor.userId, { name: "bot_archived" });
        return { ok: true as const };
      }),
      restore: authed.bots.restore.handler(async ({ context, input }) => {
        const bot = await repos.getBot(context.actor, input.botId, { includeArchived: true });
        await assertCanChangeBot(deps.prisma, context.actor, bot, { manageAccess: true });
        await restoreBotAndRoutines(deps, context.actor, bot);
        await templateListingChanged(await anySharedAsTemplate(deps.prisma, [bot.id]));
        return { ok: true as const };
      }),
      remove: authed.bots.remove.handler(async ({ context, input }) => {
        // Read first: the bot's requests are deleted with it.
        const shared = await anySharedAsTemplate(deps.prisma, [input.botId]);
        const result = await removeBot(context.actor, input.botId, {
          deleteMemories: input.deleteMemories,
        });
        await templateListingChanged(shared);
        deps.analytics?.capture(context.actor.userId, { name: "bot_deleted" });
        return { ok: true as const, ...result };
      }),
      removePreview: authed.bots.removePreview.handler(async ({ context, input }) => {
        const bot = await loadBotForRemoval(deps.prisma, repos, context.actor, input.botId);
        return groupsRemovedByDeletingBot(deps.prisma, bot.id);
      }),
      ...botEmailRoutes(ctx),
      rotateWebhookSecret: authed.bots.rotateWebhookSecret.handler(async ({ context, input }) => {
        const bot = await repos.getBot(context.actor, input.botId);
        // Webhook runs act as the bot's creator, so only the creator can issue its secret.
        if (bot.userId !== context.actor.userId) throw new ORPCError("FORBIDDEN");
        const plaintext = await storeBotWebhookKey(
          { prisma: deps.prisma, secretStore: deps.secrets },
          bot,
          {
            operationId: "bots.rotateWebhookSecret",
            traceId: "bots.rotateWebhookSecret",
            spaceId: context.actor.spaceId,
            userId: context.actor.userId,
            signal: context.signal ?? new AbortController().signal,
          },
          { replace: true },
        );
        if (!plaintext) throw new ClientError("NOT_FOUND", "Not Found");
        return {
          secret: plaintext,
          path: botInboundPath(bot.id, "webhook"),
          webhookConfigured: true as const,
        };
      }),
      ensureWebhookSecret: authed.bots.ensureWebhookSecret.handler(async ({ context, input }) => {
        const bot = await repos.getBot(context.actor, input.botId);
        const existing = {
          path: botInboundPath(bot.id, "webhook"),
          webhookConfigured: true as const,
        };
        if (bot.userId !== context.actor.userId) {
          // Any member can add a webhook to their routine on a bot that has a key; only making one
          // is the creator's.
          const current = await deps.prisma.bot.findUnique({
            where: { id: bot.id },
            select: { webhookSecretId: true },
          });
          if (current?.webhookSecretId) return existing;
          throw new ClientError("FORBIDDEN", "Only the bot's creator can set its webhook key.");
        }
        // Without `replace`, a key the bot already has is kept, and of two calls at once only one
        // saves its key, so a device that asks again never revokes one in use.
        const created = await storeBotWebhookKey(
          { prisma: deps.prisma, secretStore: deps.secrets },
          bot,
          {
            operationId: "bots.ensureWebhookSecret",
            traceId: "bots.ensureWebhookSecret",
            spaceId: context.actor.spaceId,
            userId: context.actor.userId,
            signal: context.signal ?? new AbortController().signal,
          },
          { replace: false },
        );
        if (created) {
          // Audited here rather than in the table, so a call that keeps the key records nothing.
          await recordSecurityEvent({
            type: "credential.created",
            userId: context.actor.userId,
            spaceId: context.actor.spaceId,
            metadata: { procedure: "bots.ensureWebhookSecret", kind: "webhook", botId: bot.id },
          });
        } else {
          // Nothing saved: the bot kept its key, or was deleted while the new one was sealed.
          const current = await deps.prisma.bot.findUnique({
            where: { id: bot.id },
            select: { webhookSecretId: true },
          });
          if (!current?.webhookSecretId) throw new ClientError("NOT_FOUND", "Not Found");
        }
        return {
          ...(created ? { secret: created } : {}),
          path: botInboundPath(bot.id, "webhook"),
          webhookConfigured: true as const,
        };
      }),
      revealWebhookSecret: authed.bots.revealWebhookSecret.handler(async ({ context, input }) => {
        const bot = await repos.getBot(context.actor, input.botId);
        // Only the creator can issue the secret, so only the creator can read it back. Checked
        // first, so another member is never asked to confirm their identity for nothing.
        if (bot.userId !== context.actor.userId) throw new ORPCError("FORBIDDEN");
        await requireIdentityConfirmation(deps.auth, context);
        const stored = bot.webhookSecretId
          ? await deps.prisma.secret.findFirst({
              where: {
                id: bot.webhookSecretId,
                userId: context.actor.userId,
                spaceId: context.actor.spaceId,
                kind: "webhook",
              },
              select: { id: true, ciphertext: true },
            })
          : null;
        if (!stored) throw new ORPCError("NOT_FOUND", { message: "Webhook key not found" });
        const secret = await deps.secrets.load(stored.ciphertext, stored.id);
        // A rotation can commit while this decrypts; never hand back a key it has revoked.
        const current = await deps.prisma.bot.findUnique({
          where: { id: bot.id },
          select: { webhookSecretId: true },
        });
        if (current?.webhookSecretId !== stored.id) {
          throw new ORPCError("CONFLICT", { message: "The webhook key just changed" });
        }
        await recordSecurityEvent({
          type: "credential.revealed",
          userId: context.actor.userId,
          spaceId: context.actor.spaceId,
          metadata: { procedure: "bots.revealWebhookSecret", kind: "webhook", botId: bot.id },
        });
        const origin = deps.env.publishedInboundOrigin;
        if (!origin) return { secret };
        const inbound = (kind: "webhook" | "github") => botInboundUrl(origin, bot.id, kind);
        return { secret, url: inbound("webhook"), githubUrl: inbound("github") };
      }),
    },
    botShares: {
      exportFile: authed.botShares.exportFile.handler(async ({ context, input }) => ({
        format: "vnbot.bot" as const,
        snapshot: await portableBotSnapshot(deps.prisma, context.actor, input),
      })),
      previewFile: authed.botShares.previewFile.handler(({ context, input }) =>
        previewSharedBotFile(
          deps.prisma,
          context.actor,
          input.file.snapshot,
          Boolean(deps.billing),
        ),
      ),
      importFile: authed.botShares.importFile.handler(({ context, input }) =>
        importBotFile(
          agentImportServices,
          context.actor,
          input.file.snapshot,
          input.importKey,
          context.signal,
          Boolean(deps.billing),
        ),
      ),
      canCreate: authed.botShares.canCreate.handler(({ context }) => canCreateShare(context.actor)),
      list: authed.botShares.list.handler(({ context, input }) =>
        listBotShares(deps.prisma, context.actor, input.botId),
      ),
      create: authed.botShares.create.handler(async ({ context, input }) => {
        if (!(await canCreateShare(context.actor)))
          throw new ClientError(
            "FORBIDDEN",
            "Cần gói Standard, gói Pro hoặc máy Team để tạo link chia sẻ.",
          );
        return createBotShare(
          { prisma: deps.prisma, events: deps.events },
          context.actor,
          input,
          await resolveShareWebOrigin(deps),
        );
      }),
      revoke: authed.botShares.revoke.handler(({ context, input }) =>
        revokeBotShare({ prisma: deps.prisma, events: deps.events }, context.actor, input.shareId),
      ),
      preview: authed.botShares.preview.handler(async ({ context, input }) => ({
        ...(await previewBotShare(deps.prisma, context.actor, input.token, Boolean(deps.billing))),
        requiresPlan: await requiresSharePlan(context.actor),
      })),
      import: authed.botShares.import.handler(async ({ context, input }) => {
        if (await requiresSharePlan(context.actor))
          throw new ClientError("FORBIDDEN", "Chọn gói Standard hoặc gói Pro để nhận bot.");
        return importBotShare(
          { prisma: deps.prisma, events: deps.events },
          agentImportServices,
          context.actor,
          input.token,
          context.signal,
          Boolean(deps.billing),
        );
      }),
    },
    groups: {
      create: authed.groups.create.handler(async ({ context, input }) =>
        groupRepos.createGroup(context.actor, input),
      ),
      list: authed.groups.list.handler(async ({ context }) => groupRepos.listGroups(context.actor)),
      listArchived: authed.groups.listArchived.handler(async ({ context }) =>
        groupRepos.listGroups(context.actor, { archived: true }),
      ),
      exists: authed.groups.exists.handler(async ({ context, input }) =>
        groupRepos.groupExists(context.actor, input.groupId),
      ),
      get: authed.groups.get.handler(async ({ context, input }) => {
        const group = await groupRepos.getGroup(context.actor, input.groupId);
        return {
          ...groupRepos.mapGroup(group),
          messages: (
            await loadMessagePage(
              deps.prisma,
              group.thread!.id,
              undefined,
              THREAD_MESSAGE_PAGE_SIZE,
            )
          ).messages,
        };
      }),
      duplicate: authed.groups.duplicate.handler(async ({ context, input }) => {
        const source = await groupRepos.getGroup(context.actor, input.groupId);
        return groupRepos.createGroup(context.actor, {
          name: duplicateBotName(source.name),
          botIds: source.members.flatMap((member) => (member.bot ? [member.bot.id] : [])),
        });
      }),
      update: authed.groups.update.handler(async ({ context, input }) => {
        if (input.sectionId) {
          const section = await deps.prisma.botSection.findFirst({
            where: {
              id: input.sectionId,
              spaceId: context.actor.spaceId,
            },
            select: { id: true },
          });
          if (!section) throw new IsolationError();
        }
        const updated = await groupRepos.updateGroup(context.actor, input);
        await stopCancelledGroupRuns(deps, context.actor, updated);
        return updated.group;
      }),
      archive: authed.groups.archive.handler(async ({ context, input }) => {
        const archived = await groupRepos.archiveGroup(context.actor, input.groupId);
        await stopCancelledGroupRuns(deps, context.actor, archived);
        return { ok: true as const };
      }),
      restore: authed.groups.restore.handler(async ({ context, input }) => {
        const botIds = await groupRepos.restoreGroup(
          context.actor,
          input.groupId,
          assertCanRestoreLockedBot,
        );
        // Its archived bots came back with it, and so do the routines archiving them turned off.
        await resumeRoutinesAfterRestore(deps, context.actor.userId, botIds);
        await templateListingChanged(await anySharedAsTemplate(deps.prisma, botIds));
        return { ok: true as const };
      }),
      remove: authed.groups.remove.handler(async ({ context, input }) => {
        const cleanupContext = (botId: string) =>
          computerContext(context.actor, botId, `group-remove:${input.groupId}`);
        const removed = await groupRepos.removeGroup(
          context.actor,
          input.groupId,
          (tx, botId, keys) => backUpArtifactRemoval(tx, deps.jobs, cleanupContext(botId), keys),
        );
        try {
          await stopCancelledGroupRuns(deps, context.actor, removed);
        } finally {
          if (removed.memory) {
            await purgeClearedThreadMemory(
              deps,
              context.actor,
              {
                kind: "group",
                threadId: removed.memory.threadId,
                memberBotIds: removed.memory.botIds,
              },
              removed.memory.generation,
            ).catch((error) => getLogger().error("group memory cleanup", error));
          }
          await removeStoredArtifacts(
            deps.artifacts,
            deps.jobs,
            removed.artifactStorageKeys,
            cleanupContext(removed.contextBotId),
          );
          await forgetPageShareSecrets(deps.secrets, removed.pageShareSecrets);
        }
        return { ok: true as const };
      }),
    },
    botSections: {
      list: authed.botSections.list.handler(async ({ context }) =>
        repos.listBotSections(context.actor),
      ),
      create: authed.botSections.create.handler(async ({ context, input }) =>
        repos.createBotSection(context.actor, input),
      ),
      update: authed.botSections.update.handler(async ({ context, input }) =>
        repos.updateBotSection(context.actor, input),
      ),
      remove: authed.botSections.remove.handler(async ({ context, input }) =>
        repos.deleteBotSection(context.actor, input),
      ),
    },
    agentSecrets: {
      list: authed.agentSecrets.list.handler(async ({ context }) =>
        listAgentSecrets({ prisma: deps.prisma, secrets: deps.secrets }, context.actor),
      ),
      put: authed.agentSecrets.put.handler(async ({ context, input }) =>
        putAgentSecret({ prisma: deps.prisma, secrets: deps.secrets }, context.actor, input),
      ),
      remove: authed.agentSecrets.remove.handler(async ({ context, input }) =>
        deleteAgentSecret({ prisma: deps.prisma, secrets: deps.secrets }, context.actor, input.id),
      ),
    },
    vault: {
      list: authed.vault.list.handler(async ({ context, input }) => {
        const scope = vaultScope(context.actor, input?.scope, input?.everySpace);
        // The providers' items are mirrored as logins before the vault is shown.
        await bestEffort(
          "refresh provider logins",
          refreshProviderLogins(
            { prisma: deps.prisma, secretStore: deps.secrets, events: deps.events },
            scope,
          ),
        );
        const rows = await listVaultItems(deps.prisma, deps.secrets, scope);
        return rows.map(botSecretMetadataDto);
      }),
      bots: authed.vault.bots.handler(async ({ context }) => {
        // Limited to the Spaces the caller belongs to that use their account vault.
        const spaces = await runAsSystem("the bots an account vault item can be limited to", () =>
          accountVaultSpaces(deps.prisma, context.actor.userId),
        );
        return spaces.flatMap((space) =>
          space.bots.map((bot) => ({
            ...bot,
            avatarSet: BotAvatarSetSchema.safeParse(bot.avatarSet).data,
            spaceName: space.name,
          })),
        );
      }),
      put: authed.vault.put.handler(({ context, input }) =>
        saveVaultCredential(deps, vaultScope(context.actor, input.scope, input.everySpace), input),
      ),
      reveal: authed.vault.reveal.handler(async ({ context, input }) => {
        await requireIdentityConfirmation(deps.auth, context);
        // Resolved here, so the event names the vault that was read even when scope is omitted.
        const scope = await settingsTarget(deps.prisma, context.actor, "credentials", input.scope);
        const revealed = await revealBotSecret({
          prisma: deps.prisma,
          secretStore: deps.secrets,
          scope: vaultScope(context.actor, scope),
          name: input.name,
        });
        if (!revealed) throw new ORPCError("NOT_FOUND", { message: "Credential not found" });
        await recordSecurityEvent({
          type: "credential.revealed",
          userId: context.actor.userId,
          spaceId: context.actor.spaceId,
          metadata: {
            procedure: "vault.reveal",
            kind: "vault_credential",
            scope,
            name: input.name,
          },
        });
        return revealed;
      }),
      import: authed.vault.import.handler(({ context, input }) =>
        importVaultLogins(deps, context.actor, input),
      ),
      activity: authed.vault.activity.handler(async ({ context, input }) => {
        const uses = await listVaultItemUses(
          deps.prisma,
          vaultScope(context.actor, input.scope),
          input.name,
        );
        if (!uses) throw new ORPCError("NOT_FOUND", { message: "Credential not found" });
        return uses;
      }),
      remove: authed.vault.remove.handler(async ({ context, input }) => {
        const { removed } = await forgetBotSecret(
          deps.prisma,
          vaultScope(context.actor, input.scope),
          input.name,
        );
        return { ok: true as const, removed };
      }),
    },
    botSecrets: {
      list: authed.botSecrets.list.handler(async ({ context, input }) => {
        await repos.getBot(context.actor, input.botId);
        const rows = await listVaultItems(deps.prisma, deps.secrets, vaultScope(context.actor));
        return rows.map(botSecretMetadataDto);
      }),
      put: authed.botSecrets.put.handler(async ({ context, input }) => {
        const bot = await repos.getBot(context.actor, input.botId);
        await assertCanChangeBot(deps.prisma, context.actor, bot);
        return saveVaultCredential(deps, vaultScope(context.actor), input);
      }),
      remove: authed.botSecrets.remove.handler(async ({ context, input }) => {
        const bot = await repos.getBot(context.actor, input.botId);
        await assertCanChangeBot(deps.prisma, context.actor, bot);
        const { removed } = await forgetBotSecret(
          deps.prisma,
          vaultScope(context.actor),
          input.name,
        );
        return { ok: true as const, removed };
      }),
    },
  };
}

function duplicateBotName(name: string) {
  const label = displayName(name, "");
  return label ? `${label.slice(0, 75)} copy` : "";
}
