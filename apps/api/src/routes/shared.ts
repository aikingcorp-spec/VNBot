import { ORPCError } from "@orpc/server";
import type { SavedDeploymentModel } from "@rakazo/adapters";
import {
  adminDeploymentModel,
  deploymentModelRole,
  findConnectedModelCredential,
  hasHostedModelCredits,
  hostCredentialSource,
  mcpStdioAvailable,
  resolveMemberMainModel,
  sandboxKindCapabilities,
  selectConfiguredModel,
} from "@rakazo/adapters";
import type { Actor, Me, SettingsScope } from "@rakazo/contracts";
import {
  AccountChatPreferencesSchema,
  attachmentMaxBytes,
  attachmentMaxCount,
  canonicalPiProviderId,
  LAB_FEATURES,
  modelCreditsUsd,
  resolveBotAvatarSet,
  resolveLabs,
} from "@rakazo/contracts";
import { abortableDelay, HIDDEN_PRODUCT_CHANGELOG_IDS } from "@rakazo/core";
import type { ThreadEvents } from "@rakazo/db";
import {
  chatPreferencesSelect,
  isSpaceOrganizationOwner,
  machineOwnerUserId,
  personalOrganizationSlug,
  runAsSystem,
} from "@rakazo/db";
import { hasChatHistory } from "../account/first-bot.js";
import {
  adminSelect,
  hasServerAdmin,
  isHostedCentralPortal,
  isLocalMcpAdmin,
  isVerifiedAdmin,
  serverAdminSetup,
} from "../auth/admins.js";
import { cloudOperationsMember } from "../auth/enterprise/cloud-operations.js";
import {
  effectiveSandboxProvider,
  teamComputerConfigured,
} from "../computers/computer-provider-config.js";
import { isGuestOnlyUser } from "../local-presence.js";
import { readUnconnectedBotModels } from "../models/unconnected-bot-models.js";
import type { RouterDeps } from "../router.js";

export { createAdapterContext as computerContext } from "@rakazo/adapter-kit";

function hostCredentials(active: boolean, provider: string) {
  return active
    ? { hostCredentialProvider: provider, hostCredentialSource: hostCredentialSource(provider) }
    : { hostCredentialProvider: null, hostCredentialSource: null };
}

export async function meDto(deps: RouterDeps, actor: Actor): Promise<Me> {
  const admins = deps.env.adminEmails ?? [];
  const [
    user,
    setup,
    localMcpAdmin,
    ownerUserId,
    guestOnly,
    meetingsEnabled,
    configured,
    unconnectedBotModels,
  ] = await Promise.all([
    deps.prisma.user.findUniqueOrThrow({
      where: { id: actor.userId },
      select: {
        ...adminSelect,
        createdAt: true,
        dismissedChangelogIds: true,
        shortReplies: true,
        name: true,
        timezone: true,
        locale: true,
        botAvatarSet: true,
        ...chatPreferencesSelect,
        notificationSounds: true,
        openLinksWithoutPrompt: true,
        chatSuggestions: true,
        unifiedInbox: true,
        labs: true,
        guidedOnboarding: true,
        signupSurvey: { select: { userId: true } },
        signupSurface: true,
        billingTrialUsedAt: true,
      },
    }),
    modelSetup(deps, actor),
    isLocalMcpAdmin(deps, actor.userId),
    typeof deps.prisma.member?.findFirst === "function"
      ? machineOwnerUserId(deps.prisma)
      : Promise.resolve(null),
    typeof deps.prisma.member?.findMany === "function"
      ? isGuestOnlyUser(deps.prisma, actor.userId)
      : Promise.resolve(false),
    deps.meetings?.visible(actor),
    hasServerAdmin(deps.prisma, admins),
    readUnconnectedBotModels(deps, actor),
  ]);
  const admin = isVerifiedAdmin(admins, user);
  // Where the deployment runs computers once an admin's choice in Settings applies.
  const sandboxProvider = effectiveSandboxProvider(setup.settings, deps.env.sandboxProvider);
  const choiceOwner =
    Boolean(deps.env.desktopHostChoiceEnabled) &&
    ownerUserId === actor.userId &&
    (await isSpaceOrganizationOwner(deps.prisma, actor));
  const nativeHostBridge =
    sandboxProvider === "none" && deps.env.nativeHostBridge === true && choiceOwner;
  const localHostOwner = !guestOnly && (ownerUserId === null || ownerUserId === actor.userId);
  const hostedCentral = isHostedCentralPortal(deps);
  const isMachineOwner = !hostedCentral ? localHostOwner : admin;
  const canCreateSpace = !guestOnly && (!hostedCentral ? localHostOwner : true);
  const deploymentLabs = deps.env.deploymentLabs ?? [];
  const labs = resolveLabs(user.labs, deploymentLabs);
  return {
    labs,
    labsAvailable: LAB_FEATURES.filter((feature) => !deploymentLabs.includes(feature)),
    ticketBoardEnabled: false,
    meetingsEnabled,
    inboundOrigin: deps.env.publishedInboundOrigin,
    phoneCallsEnabled: deps.env.phoneCallsEnabled === true,
    navLinks: deps.env.navLinks ?? [],
    maxUploadSizeBytes: attachmentMaxBytes(deps.env),
    maxAttachmentsPerMessage: attachmentMaxCount(deps.env),
    userId: actor.userId,
    email: user.email,
    name: user.name,
    spaceId: actor.spaceId,
    isDeploymentOwner: false,
    isAdmin: admin,
    cloudOperationsRole: (await cloudOperationsMember(deps, actor.userId, user))?.role,
    serverAdminSetup: hostedCentral ? undefined : serverAdminSetup(user, admins, configured),
    isMachineOwner,
    isHostedService: hostedCentral,
    canCreateSpace,
    needsModel: setup.needsModel,
    starterCredits: setup.starterCredits,
    defaultProvider: canonicalPiProviderId(setup.model?.provider ?? deps.env.defaultProvider),
    defaultModel: setup.model?.modelId ?? deps.env.defaultModel,
    defaultCredentialId:
      setup.main?.credential?.userId === actor.userId ? setup.main.credential.id : null,
    defaultModelSource: defaultModelSource(setup, actor),
    ...(unconnectedBotModels.length ? { unconnectedBotModels } : {}),
    // Set only while the active default is the deployment's own, running on host credentials.
    ...hostCredentials(
      !setup.main &&
        !adminDeploymentModel(setup.settings) &&
        !setup.settings?.defaultModelProvider &&
        Boolean(deps.env.deploymentModelHostCredentials) &&
        (await isSpaceOrganizationOwner(deps.prisma, actor)),
      deps.env.defaultProvider,
    ),
    ...hostComputerAvailability({
      sandboxProvider,
      nativeHostBridge,
      desktopHostChoiceEnabled: choiceOwner,
      storedHost: choiceOwner ? setup.settings?.computerHost : null,
    }),
    ...(choiceOwner &&
    setup.settings?.computerHost === "this-mac" &&
    setup.settings.computerModeNoticeOwnerId === actor.userId
      ? { computerModeNoticePending: true }
      : {}),
    ...(choiceOwner && setup.settings?.computerHost === "requested"
      ? { computerHostRequested: true }
      : {}),
    ...((await isMemberComputerDisabled(deps, actor, ownerUserId, setup.settings?.computerHost))
      ? { memberComputerDisabled: true, sandboxProvider: "none" }
      : {}),
    ...(sandboxProvider === "none" && (await teamComputerConfigured(deps, actor))
      ? { teamComputerConfigured: true }
      : {}),
    ...(sandboxProvider === "none" && deps.env.sandboxFallbackReason
      ? { sandboxFallbackReason: deps.env.sandboxFallbackReason }
      : {}),
    computerSettingsEnabled: Boolean(deps.env.computerSettingsEnabled),
    // A shared bot waits for an admin, so a server without admins takes none.
    templateSharingEnabled: configured,
    mcpStdioEnabled:
      localMcpAdmin &&
      mcpStdioAvailable({
        stdioEnabled: deps.env.mcpStdioEnabled,
        allowedCommands: deps.env.mcpStdioAllowedCommands,
      }),
    avatarStyle: "organic",
    botAvatarSet: resolveBotAvatarSet(user.botAvatarSet),
    chatPreferences: AccountChatPreferencesSchema.parse(user),
    timezone: user.timezone ?? null,
    locale: user.locale ?? null,
    billingEnabled: Boolean(deps.billing),
    needsGuidedOnboarding: await needsGuidedOnboarding(deps, actor, user),
    // Native clients retain their existing survey eligibility.
    needsSignupSurvey: Boolean(deps.billing) && !user.signupSurvey,
    onboardingWalkthrough:
      Boolean(deps.billing) &&
      deps.experiments?.variant("onboarding-walkthrough", actor.userId) === "walkthrough",
    paymentWalletProvider: deps.paymentWallet
      ? { id: deps.paymentWallet.describe().id, name: deps.paymentWallet.displayName }
      : null,
    accountCreatedAt: user.createdAt ? user.createdAt.toISOString() : undefined,
    dismissedChangelogIds: [
      ...new Set([...(user.dismissedChangelogIds ?? []), ...HIDDEN_PRODUCT_CHANGELOG_IDS]),
    ],
  };
}

export async function isMemberComputerDisabled(
  deps: Pick<RouterDeps, "prisma" | "env">,
  actor: Actor,
  ownerUserId?: string | null,
  computerHost?: string | null,
): Promise<boolean> {
  if (!deps.env.desktopHostChoiceEnabled) return false;
  if (computerHost !== "this-mac") return false;
  const owner =
    ownerUserId !== undefined
      ? ownerUserId
      : ((
          await deps.prisma.space.findUnique({
            where: { id: actor.spaceId },
            select: { createdByUserId: true },
          })
        )?.createdByUserId ?? null);
  const choiceOwner =
    owner === actor.userId && (await isSpaceOrganizationOwner(deps.prisma, actor));
  return !choiceOwner;
}

/** Whether `actor.spaceId` is this person's own default personal Space with no invited memberships. */
export async function isPersonalGuidedSpace(
  deps: Pick<RouterDeps, "prisma">,
  actor: Actor,
): Promise<boolean> {
  const space = await deps.prisma.space.findUnique({
    where: { id: actor.spaceId },
    select: {
      isDefault: true,
      createdByUserId: true,
      organizationId: true,
      organization: { select: { slug: true } },
    },
  });
  if (!space?.isDefault || space.createdByUserId !== actor.userId) return false;
  if (space.organization.slug !== personalOrganizationSlug(actor.userId)) return false;
  const hasOther = await runAsSystem(
    "guided onboarding checks for invited Spaces or organizations",
    async () => {
      const [otherSpace, otherOrg] = await Promise.all([
        deps.prisma.spaceMember.count({
          where: {
            userId: actor.userId,
            OR: [
              { space: { createdByUserId: null } },
              { space: { createdByUserId: { not: actor.userId } } },
            ],
          },
          take: 1,
        }),
        deps.prisma.member.findFirst({
          where: { userId: actor.userId, organizationId: { not: space.organizationId } },
          select: { id: true },
        }),
      ]);
      return Boolean(otherSpace || otherOrg);
    },
  );
  return !hasOther;
}

/**
 * Only a person's own untouched personal Space at first start may show the guided interview.
 * Accounts created before the feature keep the column
 * false; accounts with chat history (including native mobile without billing) or invited into
 * someone else's Space or organization never see it, even after creating another Space or org.
 */
export async function needsGuidedOnboarding(
  deps: Pick<RouterDeps, "prisma">,
  actor: Actor,
  user: { guidedOnboarding?: boolean; signupSurvey?: { userId: string } | null },
): Promise<boolean> {
  if (user.guidedOnboarding !== true || user.signupSurvey) return false;
  const [personal, history] = await Promise.all([
    isPersonalGuidedSpace(deps, actor),
    hasChatHistory(deps.prisma, actor),
  ]);
  return personal && !history;
}

/** What me and bootstrap may say about this computer. The bridge token never leaves the process. */
export function hostComputerAvailability(input: {
  sandboxProvider: string;
  nativeHostBridge: boolean;
  desktopHostChoiceEnabled: boolean;
  storedHost: string | null | undefined;
}): {
  computerHost: "docker" | "this-mac" | null;
  canChooseHostComputer: boolean;
  sandboxProvider: string;
} {
  const nativeLocal = input.nativeHostBridge && input.sandboxProvider === "none";
  const offersHostComputer =
    sandboxKindCapabilities(input.sandboxProvider).offersHostComputer === true || nativeLocal;
  const canChooseHostComputer = input.desktopHostChoiceEnabled && offersHostComputer;
  const computerHost = computerHostFor(input.storedHost, input.sandboxProvider, nativeLocal);
  return {
    computerHost,
    canChooseHostComputer,
    // Granted native access is the existing non-graphical desktop computer, so the shell
    // stops saying computers are off without advertising a virtual Linux screen.
    sandboxProvider: nativeLocal && computerHost === "this-mac" ? "desktop" : input.sandboxProvider,
  };
}

function computerHostFor(
  stored: string | null | undefined,
  sandboxProvider: string,
  nativeLocal = false,
): "docker" | "this-mac" | null {
  if (sandboxProvider === "desktop") return "this-mac";
  if (nativeLocal) return stored === "this-mac" || stored === "docker" ? stored : null;
  if (!sandboxKindCapabilities(sandboxProvider).offersHostComputer) return null;
  if (stored === "this-mac" || stored === "docker") return stored;
  return null;
}

async function readDeploymentBilling(deps: RouterDeps, actor: Actor) {
  if (deps.billing?.modelFundingAccess) {
    const access = await deps.billing.modelFundingAccess(actor);
    return {
      starterCredits: Boolean(access?.starterCredits),
      creditsAvailable: Boolean(access?.creditsAvailable),
      creditPurchasesEnabled: Boolean(access?.creditPurchasesEnabled),
    };
  }
  if (deps.billing) {
    const funding = await deps.billing.status(actor);
    return {
      starterCredits: false,
      creditsAvailable: modelCreditsUsd(funding) !== null,
      creditPurchasesEnabled: Boolean(funding?.creditPurchasesEnabled),
    };
  }
  return { starterCredits: false, creditsAvailable: false, creditPurchasesEnabled: false };
}

function buildDeploymentModelAccess(
  deps: RouterDeps,
  settings: SavedDeploymentModel | null,
  billing: { starterCredits: boolean; creditsAvailable: boolean; creditPurchasesEnabled: boolean },
) {
  return {
    starterCredits: billing.starterCredits,
    creditsAvailable: billing.creditsAvailable,
    hasDeployment:
      (Boolean(deps.env.deploymentModelConfigured) || Boolean(adminDeploymentModel(settings))) &&
      (!billing.creditPurchasesEnabled || billing.creditsAvailable),
  };
}

/** Whether this member can use the deployment's model under the current funding mode. */
export async function deploymentModelAccess(
  deps: RouterDeps,
  actor: Actor,
  settings: SavedDeploymentModel | null,
) {
  return buildDeploymentModelAccess(deps, settings, await readDeploymentBilling(deps, actor));
}

async function modelInputs(deps: RouterDeps, actor: Actor) {
  return Promise.all([
    runnableMemberModel(deps, actor),
    deps.prisma.deploymentSettings.findUnique({ where: { id: "default" } }),
  ]);
}

async function runnableMemberModel(deps: RouterDeps, actor: Actor) {
  const member = await resolveMemberMainModel(
    { prisma: deps.prisma, secretStore: deps.secrets },
    actor,
  );
  return member &&
    (member.credential ||
      member.organizationConnectionId ||
      (deps.billing?.modelCreditsEnabled &&
        (await hasHostedModelCredits(deps.prisma, actor, member.provider))))
    ? member
    : null;
}

/** A text send only needs to know whether any model is available. Image admission
 * also needs the actual deployment funding, even with a connected main model. */
export async function sendModelAccess(deps: RouterDeps, actor: Actor, confirmingImages: boolean) {
  if (confirmingImages) return modelSetup(deps, actor);
  const ready = { needsModel: false, hasDeployment: false, creditsAvailable: false };
  if (deps.env.agentRuntime === "scripted") return ready;
  // Admission only asks whether *any* model is available. Without a billing gate,
  // the configured deployment is sufficient. The worker still resolves the actual
  // model (including personal and organization overrides) for this turn.
  if (deps.env.deploymentModelConfigured && !deps.billing) return { ...ready, hasDeployment: true };
  const [main, settings] = await modelInputs(deps, actor);
  if (main) return ready;
  const access = await deploymentModelAccess(deps, actor, settings);
  return { ...access, needsModel: !access.hasDeployment };
}

/** The main model chat runs: the member's while it can run, else the deployment's. */
export async function modelSetup(deps: RouterDeps, actor: Actor) {
  const [[main, settings], billing] = await Promise.all([
    modelInputs(deps, actor),
    readDeploymentBilling(deps, actor),
  ]);
  const { starterCredits, ...access } = buildDeploymentModelAccess(deps, settings, billing);
  return {
    starterCredits: !main && access.hasDeployment && starterCredits,
    main,
    model:
      main ??
      deploymentModelRole("main", {
        settings,
        deployment: { provider: deps.env.defaultProvider, model: deps.env.defaultModel },
        unspentCreditGrant: starterCredits,
      }).primary,
    settings,
    ...access,
    needsModel: deps.env.agentRuntime !== "scripted" && !main && !access.hasDeployment,
  };
}

function defaultModelSource(
  setup: Awaited<ReturnType<typeof modelSetup>>,
  actor: Actor,
): Me["defaultModelSource"] {
  if (!setup.main) {
    if (!setup.hasDeployment || !setup.model) return undefined;
    return setup.settings?.modelCreditsEnabled && setup.creditsAvailable ? "credits" : "deployment";
  }
  // The organization pays for its own connection, which none of the sources below names.
  if (setup.main.organizationConnectionId) return undefined;
  const owner = setup.main.credential?.userId;
  if (owner) return owner === actor.userId ? "personal" : "space-owner";
  return !setup.main.credentialId && !setup.main.credential ? "credits" : undefined;
}

/** Whether every bot runs its own model on one of the member's connections, as a run selects it. */
export async function botsRunOwnModels(deps: RouterDeps, actor: Actor, botIds: string[]) {
  const bots = await deps.prisma.bot.findMany({
    where: { id: { in: botIds }, spaceId: actor.spaceId },
    select: { modelProvider: true, modelId: true, modelCredentialId: true, thinkingLevel: true },
  });
  const choices = new Map(
    bots.map((bot) => [
      JSON.stringify([bot.modelProvider, bot.modelId, bot.modelCredentialId]),
      bot,
    ]),
  );
  const reads = new Map<string, Promise<unknown>>();
  const credentials = await Promise.all(
    [...choices.values()].map(async (bot) => {
      const overrideCredential = bot.modelProvider
        ? await findConnectedModelCredential(
            deps.prisma,
            deps.secrets,
            actor,
            bot.modelProvider,
            bot.modelId,
            { credentialId: bot.modelCredentialId, reads },
          )
        : null;
      return selectConfiguredModel({ override: bot, overrideCredential, main: null, defaults: {} })
        .credential;
    }),
  );
  return credentials.every(Boolean);
}

export const THREAD_MESSAGE_PAGE_SIZE = 100;
/** Smaller first page so opening a chat ships only the latest turns; scrolling loads 100-row pages. */
export const THREAD_INITIAL_PAGE_SIZE = 40;

/** Silence longer than this on a thread stream is indistinguishable from a dead socket. */
export const HEARTBEAT_MS = 20_000;

/** A thread stream re-checks its session at least this often while it delivers. */
export const SESSION_RECHECK_MS = 10_000;

export const HEARTBEAT = Symbol("heartbeat");

/**
 * Yields each event from `follow`, or HEARTBEAT after HEARTBEAT_MS of silence: a half-open stream
 * looks identical to an idle one, and clients treat any frame as liveness. Auth ran once when the
 * stream opened, so before yielding anything this re-checks the session if SESSION_RECHECK_MS has
 * passed; a signed-out or revoked session ends the stream with UNAUTHORIZED.
 *
 * `forward` returns false for an event the client must not see. That event still re-checks the
 * session, but it is not a frame, so it does not restart the silence window. The window runs from
 * the pull after the previous frame. Time spent in `forward` counts against what is left; past the
 * deadline, this pull yields a heartbeat before another event is read.
 */
export async function* withHeartbeats<T>(
  context: { signal?: AbortSignal; stillAuthorized?: () => Promise<boolean> },
  follow: (signal: AbortSignal) => AsyncGenerator<T>,
  forward?: (item: T) => boolean | Promise<boolean>,
): AsyncGenerator<T | typeof HEARTBEAT> {
  const controller = new AbortController();
  const source = follow(
    context.signal ? AbortSignal.any([context.signal, controller.signal]) : controller.signal,
  );
  let pending: Promise<IteratorResult<T>> | undefined;
  let ready = false;
  let wake: (() => void) | undefined;
  function markReady() {
    ready = true;
    wake?.();
  }
  let authorizedAt = Date.now();
  // Unset once a frame is yielded, so the next wait measures a full HEARTBEAT_MS from that pull.
  let heartbeatDueAt: number | undefined;
  try {
    while (!context.signal?.aborted) {
      heartbeatDueAt ??= Date.now() + HEARTBEAT_MS;
      const waitMs = heartbeatDueAt - Date.now();
      let next: IteratorResult<T> | typeof HEARTBEAT;
      if (waitMs <= 0) {
        next = HEARTBEAT;
      } else {
        // Racing the same pending read on every heartbeat retains a waiter per beat until
        // the source speaks. Observe it once, even if it settles between pulls.
        if (!pending) {
          ready = false;
          pending = source.next();
          void pending.then(markReady, markReady);
        }
        const signal = context.signal;
        if (!ready && !signal?.aborted) {
          let timer: ReturnType<typeof setTimeout> | undefined;
          await new Promise<void>((resolve) => {
            wake = () => resolve();
            timer = setTimeout(resolve, waitMs);
            signal?.addEventListener("abort", wake, { once: true });
          });
          clearTimeout(timer);
          if (wake) signal?.removeEventListener("abort", wake);
          wake = undefined;
        }
        if (signal?.aborted) return;
        next = ready ? await pending : HEARTBEAT;
      }
      if (context.signal?.aborted) return;
      if (context.stillAuthorized && Date.now() - authorizedAt >= SESSION_RECHECK_MS) {
        if (!(await context.stillAuthorized())) throw new ORPCError("UNAUTHORIZED");
        if (context.signal?.aborted) return;
        authorizedAt = Date.now();
      }
      if (next === HEARTBEAT) {
        heartbeatDueAt = undefined;
        yield HEARTBEAT;
        continue;
      }
      pending = undefined;
      if (next.done) return;
      // A dropped event leaves `heartbeatDueAt` in place, including time spent deciding.
      if (forward && !(await forward(next.value))) continue;
      if (context.signal?.aborted) return;
      heartbeatDueAt = undefined;
      yield next.value;
    }
  } finally {
    controller.abort();
    // Not awaited: closing queues behind an in-flight read until the abort lands on it, and the
    // stream (including an UNAUTHORIZED end) must not wait for that.
    void source.return(undefined).catch(() => {});
  }
}

/** Interleaves streams in arrival order; one that fails ends the rest, and stopping ends them all. */
export async function* mergeStreams<T extends unknown[]>(
  ...sources: { [K in keyof T]: AsyncGenerator<T[K]> }
): AsyncGenerator<T[number]> {
  const streams: AsyncGenerator<T[number]>[] = sources;
  type Read =
    | { stream: AsyncGenerator<T[number]>; result: IteratorResult<T[number]> }
    | { error: unknown };
  // Racing the same idle read repeatedly retains every winning frame until that read settles.
  const ready: Read[] = [];
  let wake: (() => void) | undefined;
  let remaining = streams.length;
  function publish(read: Read) {
    if (!remaining) return;
    ready.push(read);
    wake?.();
  }
  function read(stream: AsyncGenerator<T[number]>) {
    void stream.next().then(
      (result) => publish({ stream, result }),
      (error: unknown) => publish({ error }),
    );
  }
  try {
    for (const stream of streams) read(stream);
    while (remaining > 0) {
      if (!ready.length) {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        wake = undefined;
      }
      const next = ready.shift()!;
      if ("error" in next) throw next.error;
      if (next.result.done) {
        remaining--;
        continue;
      }
      read(next.stream);
      yield next.result.value;
    }
  } finally {
    remaining = 0;
    ready.length = 0;
    for (const stream of streams) void stream.return(undefined).catch(() => {});
  }
}

export const SIGNAL_FAILURE_HOLD_MS = 30_000;
export async function* userChanges(
  userId: string,
  follow: ThreadEvents["followRosterChanges"],
  change: "roster" | "organizations",
  signal: AbortSignal,
) {
  if (!follow) return;
  try {
    for await (const source of follow(userId, signal)) yield source ?? change;
  } catch (error) {
    await abortableDelay(SIGNAL_FAILURE_HOLD_MS, signal);
    throw error;
  }
}

export function vaultScope(actor: Actor, vault?: SettingsScope, everySpace?: boolean) {
  return {
    userId: actor.userId,
    spaceId: actor.spaceId,
    vault,
    ...(everySpace ? { everySpace } : {}),
  };
}
