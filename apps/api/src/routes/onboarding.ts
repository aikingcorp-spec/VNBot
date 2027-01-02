import { ORPCError } from "@orpc/server";
import type { Actor, Bot } from "@rakazo/contracts";
import {
  FIRST_BOT_SPAWN_KEY,
  signupSurveyAnalyticsText,
  signupSurveyAsksTeamSize,
  signupSurveyPersonProperties,
  validateFirstDayUrl,
} from "@rakazo/contracts";
import { buildFirstDayPrompt, ClientError, FIRST_DAY_PROPOSALS_EVENT_TYPE } from "@rakazo/core";
import { accountPreferencesChangesScope, assertThreadVisible } from "@rakazo/db";
import { ensureFirstBot } from "../account/first-bot.js";
import { firstDayUrlErrorMessage, startFirstDay } from "../account/first-day.js";
import { guidedWelcome } from "../account/guided-welcome.js";
import {
  chooseFocus,
  dismissFocus,
  markAppConnected,
  promptFocus,
  startOnboarding,
} from "../account/onboarding.js";
import { getOnboardingChecklist } from "../account/onboarding-checklist.js";
import { sendAsUser } from "../threads/thread-send.js";
import { enqueueBotIntroRun } from "./bots.js";
import type { RouterContext } from "./context.js";
import { isMemberComputerDisabled, isPersonalGuidedSpace, modelSetup } from "./shared.js";

/** The first walk belongs to the first day; later it would stand in the way of a chat in use. */
const FIRST_WALK_MS = 24 * 60 * 60 * 1000;

export function onboardingRoutes(ctx: RouterContext) {
  const { deps, onboardingDeps, repos, authed } = ctx;
  const firstBotDeps = {
    analytics: deps.analytics,
    prisma: deps.prisma,
    createBot: repos.createBot,
    introduce: (actor: Actor, bot: Bot) => enqueueBotIntroRun(deps, actor, bot),
    promptFocus: (actor: Actor, botId: string) => promptFocus(onboardingDeps, actor, botId),
    welcome: async (actor: Actor, botId: string) => {
      const space = await deps.prisma.space.findUnique({
        where: { id: actor.spaceId },
        select: { isDefault: true, createdByUserId: true },
      });
      if (!space?.isDefault || space.createdByUserId !== actor.userId) return false;
      const user = await deps.prisma.user.findUnique({
        where: { id: actor.userId },
        select: {
          locale: true,
          guidedOnboarding: true,
          signupSurvey: { select: { role: true, teamSize: true, reason: true } },
        },
      });
      if (!user?.guidedOnboarding || !user.signupSurvey) return false;
      const welcome = guidedWelcome(user.signupSurvey, user.locale);
      if (!welcome) return false;
      await promptFocus(onboardingDeps, actor, botId, welcome);
      return true;
    },
  };
  return {
    onboarding: {
      signupSurvey: authed.onboarding.signupSurvey.handler(async ({ context, input }) => {
        let businessUrl: string | null = null;
        if (input.businessUrl) {
          const checked = validateFirstDayUrl(input.businessUrl);
          if (!checked.ok) {
            throw new ClientError("BAD_REQUEST", firstDayUrlErrorMessage(checked.code));
          }
          businessUrl = checked.url;
        }
        const businessNote = input.businessNote?.trim() || null;
        const answers = {
          reason: input.reason || null,
          use: input.use ?? null,
          teamSize:
            input.role || signupSurveyAsksTeamSize(input.use) ? (input.teamSize ?? null) : null,
          source: input.source || null,
        };
        const firstDayFields = {
          ...(input.businessUrl !== undefined ? { businessUrl } : {}),
          ...(input.businessNote !== undefined ? { businessNote } : {}),
        };
        const role = input.role ? { role: input.role } : {};
        const saved = await deps.prisma.signupSurvey.upsert({
          where: { userId: context.actor.userId },
          create: { userId: context.actor.userId, ...answers, ...role, ...firstDayFields },
          update: { ...answers, ...role, ...firstDayFields },
        });
        if (deps.billing) {
          const text = input.role ? {} : signupSurveyAnalyticsText(answers);
          deps.analytics?.capture(
            context.actor.userId,
            {
              name: "signup_survey_answered",
              skipped:
                (!input.role || input.role === "unspecified") &&
                Object.values(answers).every((answer) => answer === null),
              ...(answers.use ? { use: answers.use } : {}),
              ...(!input.role && answers.teamSize ? { teamSize: answers.teamSize } : {}),
              ...text,
            },
            // The first save's time keeps a resubmission a duplicate of the same event.
            { id: context.actor.userId, at: saved.createdAt },
          );
          const personProperties = input.role ? undefined : signupSurveyPersonProperties(answers);
          if (personProperties) {
            deps.analytics?.setPersonProperties(context.actor.userId, personProperties);
          }
        }
        return { ok: true as const };
      }),
      guideStatus: authed.onboarding.guideStatus.handler(async ({ context }) => {
        const { userId, spaceId } = context.actor;
        const user = await deps.prisma.user.findUnique({
          where: { id: userId },
          select: {
            guidedOnboarding: true,
            buttonGuideDismissed: true,
            signupSurvey: { select: { firstDayStartedAt: true, walkEndedAt: true } },
          },
        });
        if (!user?.guidedOnboarding || user.buttonGuideDismissed !== false || !user.signupSurvey) {
          return null;
        }
        const bot = await deps.prisma.bot.findFirst({
          where: {
            spaceId,
            spawnKey: FIRST_BOT_SPAWN_KEY,
            archivedAt: null,
            space: { isDefault: true, createdByUserId: userId },
          },
          select: { id: true },
        });
        if (!bot) return null;
        // An idle chat may also mean the person stopped the bot after a progress message.
        const asked = {
          spaceId,
          userId,
          botId: bot.id,
          thread: { OR: [{ botId: bot.id }, { memberBotId: bot.id, memberUserId: userId }] },
          trigger: "user" as const,
        };
        const latest = await deps.prisma.run.findFirst({
          where: asked,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true, status: true },
        });
        // Walks that ended before this was kept are known only to the device they ended on.
        const walkOver =
          Boolean(user.signupSurvey.walkEndedAt) ||
          (await deps.prisma.run.findFirst({
            where: { ...asked, createdAt: { lt: new Date(Date.now() - FIRST_WALK_MS) } },
            select: { id: true },
          })) !== null;
        const guide = {
          botId: bot.id,
          ...(walkOver ? { walkOver } : {}),
          ...(latest?.status === "completed" ? { completedRunId: latest.id } : {}),
        };
        if (!user.signupSurvey.firstDayStartedAt) return { ...guide, firstDay: null };
        const run = await deps.prisma.run.findFirst({
          where: { spaceId, userId, botId: bot.id, firstDay: true },
          orderBy: { createdAt: "desc" },
          select: { id: true, status: true, sourceMessage: { select: { seq: true } } },
        });
        const proposalEvent =
          run?.status === "completed"
            ? await deps.prisma.event.findFirst({
                where: {
                  spaceId,
                  botId: bot.id,
                  runId: run.id,
                  type: FIRST_DAY_PROPOSALS_EVENT_TYPE,
                },
                orderBy: { seq: "desc" },
                select: { payload: true },
              })
            : null;
        const proposalsRaw =
          proposalEvent?.payload && typeof proposalEvent.payload === "object"
            ? (proposalEvent.payload as { proposals?: unknown }).proposals
            : undefined;
        const hasProposals = Array.isArray(proposalsRaw) && proposalsRaw.length > 0;
        return {
          ...guide,
          firstDay: {
            report: run?.status === "completed",
            sourceSeq: run?.sourceMessage?.seq ?? null,
            ...(run?.status === "completed" ? { hasProposals } : {}),
          },
        };
      }),
      dismissGuide: authed.onboarding.dismissGuide.handler(async ({ context }) => {
        const { userId } = context.actor;
        await deps.prisma.user.updateMany({
          where: { id: userId, buttonGuideDismissed: false },
          data: { buttonGuideDismissed: true },
        });
        await deps.events.publishSpaceChange?.(
          accountPreferencesChangesScope(userId),
          "preferences",
        );
        return { ok: true as const };
      }),
      endWalk: authed.onboarding.endWalk.handler(async ({ context }) => {
        const { userId } = context.actor;
        await deps.prisma.signupSurvey.updateMany({
          where: { userId, walkEndedAt: null },
          data: { walkEndedAt: new Date() },
        });
        return { ok: true as const };
      }),
      checklist: authed.onboarding.checklist.handler(({ context, input }) =>
        getOnboardingChecklist(
          {
            prisma: deps.prisma,
            // The reward is model credit, so it only means something where credits can be spent.
            billingEnabled: Boolean(deps.billing?.modelCreditsEnabled),
            analytics: deps.analytics,
          },
          context.actor,
          undefined,
          input?.includeProgress,
        ),
      ),
      firstBot: authed.onboarding.firstBot.handler(async ({ context, input }) =>
        ensureFirstBot(firstBotDeps, context.actor, input),
      ),
      startFirstDay: authed.onboarding.startFirstDay.handler(async ({ context, input }) =>
        startFirstDay(
          {
            prisma: deps.prisma,
            isPersonalGuidedSpace: (actor) => isPersonalGuidedSpace(deps, actor),
            hasUsableAi: async (actor) => !(await modelSetup(deps, actor)).needsModel,
            canStartComputer: async (actor) => {
              const setup = await modelSetup(deps, actor);
              return !(await isMemberComputerDisabled(
                deps,
                actor,
                undefined,
                setup.settings?.computerHost,
              ));
            },
            buildPrompt: buildFirstDayPrompt,
            sendMessage: (actor, message) => sendAsUser(deps, actor, message),
          },
          context.actor,
          input,
        ),
      ),
      start: authed.onboarding.start.handler(async ({ context, input }) => ({
        ok: true as const,
        ...(await startOnboarding(onboardingDeps, context.actor, input.botId)),
      })),
      promptFocus: authed.onboarding.promptFocus.handler(async ({ context, input }) => {
        await promptFocus(onboardingDeps, context.actor, input.botId);
        return { ok: true as const };
      }),
      choose: authed.onboarding.choose.handler(async ({ context, input }) => {
        const claimed = await chooseFocus(
          onboardingDeps,
          context.actor,
          input.botId,
          input.optionId,
        );
        if (claimed) {
          deps.analytics?.capture(context.actor.userId, {
            name: "onboarding_opener_answered",
            opener: "focus_choice",
            method: "option",
            optionId: input.optionId,
          });
        }
        return { ok: true as const };
      }),
      dismissFocus: authed.onboarding.dismissFocus.handler(async ({ context, input }) => {
        const claimed = await dismissFocus(onboardingDeps, context.actor, input.botId);
        if (claimed) {
          deps.analytics?.capture(context.actor.userId, {
            name: "onboarding_opener_answered",
            opener: "focus_choice",
            method: "dismissed",
          });
        }
        return { ok: true as const };
      }),
      appConnected: authed.onboarding.appConnected.handler(async ({ context, input }) => {
        if (input.threadId) await assertThreadVisible(deps.prisma, context.actor, input.threadId);
        await markAppConnected(
          onboardingDeps,
          context.actor,
          input.botId,
          input.provider,
          input.connectorId,
          input.threadId,
          input.messageId,
          input.organizationConnectionId,
        );
        return { ok: true as const };
      }),
    },
    // VNBot: one Composio key per install, pasted in Marketplace by the install owner; every
    // account here uses it and connects its own app accounts.
    integrationSetup: {
      get: authed.integrationSetup.get.handler(async ({ context }) => {
        const settings = deps.integrationSettings;
        const webUrl = new URL("/integrations/setup", deps.env.webOrigin).toString();
        if (!settings || typeof settings.canManageKey !== "function")
          return { canConfigure: false, needsSetup: false, webUrl, providers: [] };
        const personalMode =
          typeof settings.hasPersonalKeyMode !== "function" || settings.hasPersonalKeyMode();
        const owner = personalMode ? await settings.canManageKey(context.actor.userId) : false;
        const configured = personalMode
          ? !(await settings.needsPersonalKey(context.actor.userId))
          : await settings.isDeploymentConfigured();
        return {
          canConfigure: owner,
          needsSetup: owner && !configured,
          webUrl,
          providers: personalMode || configured ? [{ id: "composio" as const, configured }] : [],
        };
      }),
      save: authed.integrationSetup.save.handler(async ({ context, input }) => {
        const settings = deps.integrationSettings;
        if (
          input.provider !== "composio" ||
          !settings ||
          typeof settings.canManageKey !== "function" ||
          !(await settings.canManageKey(context.actor.userId))
        )
          throw new ORPCError("FORBIDDEN");
        const apiKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
        if (!apiKey) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Could not save your Composio key. Check the key and try again.",
          });
        }
        await settings.savePersonalKey(apiKey, {
          userId: context.actor.userId,
          spaceId: context.actor.spaceId,
          operationId: "integrationSetup.save",
          traceId: "integrationSetup.save",
          signal: AbortSignal.any([
            context.signal ?? new AbortController().signal,
            AbortSignal.timeout(15_000),
          ]),
        });
        return { ok: true as const };
      }),
      remove: authed.integrationSetup.remove.handler(async ({ context }) => {
        const settings = deps.integrationSettings;
        if (
          !settings ||
          typeof settings.canManageKey !== "function" ||
          !(await settings.canManageKey(context.actor.userId))
        )
          throw new ORPCError("FORBIDDEN");
        await settings.revokePersonal(context.actor.userId);
        return { ok: true as const };
      }),
    },
  };
}
