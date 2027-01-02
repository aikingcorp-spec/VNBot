import type { PhoneVerificationSender, SandboxProvider } from "@rakazo/adapter-kit";
import type { ConnectorRuntimeOverrides, RunRuntimeEnv } from "@rakazo/adapters";
import {
  CodexCatalogCache,
  configuredMessaging,
  contentKeyProviderFromEnv,
  createAccountingNotices,
  createAgentHomeStore,
  createArtifactStore,
  createCloudAgentConnection,
  createConnectorRuntime,
  createDeadJobPruner,
  createLifecycleEmailSender,
  createMediaGenerationProvider,
  createMeetingServices,
  createModelOAuthLogin,
  createPaymentWalletProvider,
  createPluginMarketplace,
  createPushDelivery,
  createRunReconciler,
  createRunRuntime,
  createRunSandbox,
  deliverStorageWarning,
  drainRunAttempts,
  fetchGitHubRepo,
  GraphileJobPublisher,
  InMemoryJobQueue,
  InMemoryRealtimeFanout,
  isMessagingSurfaceEnabled,
  MessagingConnectionRuntime,
  machineCleanupRecords,
  managedLoopbackHost,
  notifyExpiringModelSignIns,
  PiAgentRuntime,
  PiOAuthLogins,
  PostgresRealtimeFanout,
  partnerProgramFromEnv,
  piSessionsRoot,
  RemoteDiskAgentHomeStore,
  RunJobPublisher,
  RunStarter,
  remoteConnectorHostname,
  resolveDeploymentModel,
  resumeCreditPausedRoutines,
  runHostingMode,
  ScriptedAgentRuntime,
  SpaceMemoryProviderResolver,
  startServerFoundation,
  UserDevices,
  verifyModelServesAgents,
} from "@rakazo/adapters";
import type { AuthEnv } from "@rakazo/auth";
import {
  createAuth,
  emailCopyAvailable,
  issueRemoteEnterTicket,
  planExpiryEmail,
} from "@rakazo/auth";
import type { ModelCredential } from "@rakazo/contracts";
import { encryptionKeyWarning } from "@rakazo/core/node/secrets-guard";
import type { Pool } from "@rakazo/db";
import {
  accountPreferencesChangesScope,
  configureProviderTransactionPool,
  createDb,
  createPool,
  databaseOutage,
  enrollRemoteDeviceKey,
  LeaseHeldError,
  parsePositiveInteger,
  remoteDeviceKeyFor,
  remoteHostEntrance,
  runAsSystem,
} from "@rakazo/db";
import {
  bestEffort,
  createServiceLogger,
  getLogger,
  installLogger,
  SERVICE_NAMES,
} from "@rakazo/logging";
import { MarkdownMemoryStore } from "@rakazo/memory";
import { finishStalledOrganizationDeletions } from "./account/account-deletion.js";
import { authLibraryLogger } from "./auth/auth-library-failures.js";
import { organizationEnrollment, scimDirectory } from "./auth/directory-route.js";
import { accountLifecycleHooks } from "./auth/session-hooks.js";
import { resolveSocialSignIn } from "./auth/social-sign-in.js";
import { isTrustedOrigin, mobileAuthOrigins } from "./auth/trusted-origins.js";
import { createBillingService } from "./billing/billing.js";
import { startBillingSweeps } from "./billing/enterprise/billing-sweeps.js";
import { configurePhoneTrial } from "./billing/enterprise/phone-trial.js";
import { billingStorageLimits } from "./billing/enterprise/prepaid-pricing.js";
import { billingProviders } from "./billing/provider.js";
import { migratedSeatPool } from "./billing/seat-count.js";
import { prepareMcpAuthorization } from "./bot-access/public-api-routes.js";
import { createScreenControl, createScreenPlanner, ownVoiceKey } from "./calls/screen-control.js";
import { createSpeechSummarizer } from "./calls/speech-summary.js";
import { startHomeCleanup } from "./computers/home-cleanup.js";
import { localSignupAdmitter } from "./computers/local-settings.js";
import { sweepExpiredArtifactUploadParts } from "./content/artifact-chunked-uploads.js";
import { appUserDevices, botUserDevicesFor } from "./devices/app-user-devices.js";
import { apiEmail, emailErrorLogger, verifiedEmailRequired } from "./email/email.js";
import { lifecycleEmailScheduler } from "./email/lifecycle-email.js";
import { sendWelcomeEmail } from "./email/marketing-email.js";
import { startRemoteAccess } from "./enterprise/app-remote.js";
import { admitRemoteVisitor } from "./enterprise/remote-visitor.js";
import type { AppEnv } from "./env.js";
import { loadEnv, pluginEnvironment, withEnvOverrides } from "./env.js";
import type { AppTestOverrides } from "./http/app-lifecycle.js";
import { createClientIpResolver, defaultTrustedProxies } from "./http/client-ip.js";
import { startPeriodicSweep } from "./http/periodic-sweep.js";
import { moveMcpArgsIntoSecrets } from "./integrations/mcp-args-migration.js";
import { withListedServers } from "./integrations/plugin-submissions.js";
import { createMeetingAnswers } from "./meetings/meeting-answers.js";
import { messagingRouterStatus } from "./messaging/messaging-runtime.js";
import { recordSignInEnded } from "./models/model-connect-analytics.js";
import { apiPhoneCalls } from "./phone-calls/app-phone-calls.js";
import { serverUpdateProbeFromConfiguration } from "./product-update.js";
import type { RouterDeps } from "./router.js";
import { routerEnv } from "./router.js";
import { organizationJoined } from "./spaces/organization-joined.js";
import { organizationLoginBrowser } from "./spaces/organization-login-browser.js";
import type { SpaceDeletionDeps } from "./spaces/space-deletion.js";
import { createChatSuggestions } from "./threads/chat-suggestions.js";
import { createAppTriggerService } from "./webhooks/webhook.js";
export type CreateAppOverrides = Partial<AppEnv> &
  AppTestOverrides &
  Omit<ConnectorRuntimeOverrides, "network" | "connectors" | "personalIntegrationKey"> & {
    passwordHasher?: AuthEnv["passwordHasher"];
    phoneVerification?: PhoneVerificationSender;
  };

export async function startApiServices(overrides: CreateAppOverrides) {
  const {
    prisma: prismaOverride,
    realtime: realtimeOverride,
    sandbox: sandboxOverride,
    messaging: messagingOverride,
    email: emailOverride,
    notifications: notificationsOverride,
    billing: billingOverride,
    phoneVerification: phoneVerificationOverride,
    remoteConnectors,
    modelConnectionFetch,
    passwordHasher,
    modelOAuthFetch,
    pluginRepoFetcher,
    pluginMarketplaceRead,
    logger: loggerOverride,
    runtime: runtimeOverride,
    contextStrategy,
    userDevices: userDevicesOverride,
    web,
    browser,
    cloudAgent: cloudAgentOverride,
    now,
    ...envOverrides
  } = overrides;
  const env = withEnvOverrides(loadEnv(process.env), envOverrides);
  const runtimeEnv: RunRuntimeEnv = { ...env, inboundEmailDomain: env.inboundEmail?.domain };
  const logger = loggerOverride ?? createServiceLogger({ service: SERVICE_NAMES.api });
  installLogger(logger);
  const { store, billingProvider } = billingProviders(env, billingOverride);
  // Graphile holds one LISTEN connection for the lifetime of the billing worker.
  const seatUrl = env.realtimeDatabaseUrl === env.databaseUrl ? undefined : env.realtimeDatabaseUrl;
  const seatListener = billingProvider && !seatUrl ? 1 : 0;
  const poolMax = parsePositiveInteger(process.env.DB_POOL_MAX, 8);
  configureProviderTransactionPool(poolMax);
  const created = prismaOverride
    ? { prisma: prismaOverride, pool: undefined }
    : createDb(env.databaseUrl, {
        poolMax: poolMax + seatListener,
        idleTimeoutMillis: parsePositiveInteger(process.env.DB_POOL_IDLE_MS, 0),
        applicationName: "rakazo-api",
        keyProvider: contentKeyProviderFromEnv(),
        encryptContent: env.contentEncryption,
        onQuerySuccess: () => databaseOutage.querySucceeded(),
      });
  const clientIp = createClientIpResolver({
    // Unset trusts the proxies a stack is built with: on loopback or on the API's own networks.
    // Trusting none would make the web proxy every client, one sign-in rate-limit bucket for all.
    trustedProxies: env.trustedProxies.length > 0 ? env.trustedProxies : defaultTrustedProxies(),
    header: env.clientIpHeader,
  });
  const weakEncryptionKey = encryptionKeyWarning(process.env);
  if (weakEncryptionKey) logger.warn(weakEncryptionKey);
  const foundation = await startServerFoundation({
    prisma: created.prisma,
    realtime:
      realtimeOverride ??
      (created.pool
        ? new PostgresRealtimeFanout({
            connectionString: env.realtimeDatabaseUrl,
            publisher: created.pool,
          })
        : new InMemoryRealtimeFanout()),
    encryptionKey: env.encryptionKey,
    runningExperiments: env.experiments,
  });
  const { prisma, realtime, secrets, analytics, experiments, events } = foundation;
  const partnerProgram = partnerProgramFromEnv(env);
  const inMemoryJobs = env.wakeupDriver === "memory" ? new InMemoryJobQueue() : undefined;
  // prismaOverride skips createDb, so there is no shared pool; keep a bounded one for jobs.
  let ownedJobPool: Pool | undefined;
  if (!inMemoryJobs && !created.pool) {
    ownedJobPool = createPool(env.databaseUrl, {
      poolMax: parsePositiveInteger(process.env.DB_POOL_MAX, 4) + seatListener,
      idleTimeoutMillis: parsePositiveInteger(process.env.DB_POOL_IDLE_MS, 0),
      applicationName: "rakazo-api-jobs",
    });
  }
  const jobPool = inMemoryJobs ? undefined : (created.pool ?? ownedJobPool);
  if (!inMemoryJobs && !jobPool)
    throw new Error("Graphile job publisher requires a PostgreSQL pool");
  const seatPool = jobPool ?? (billingProvider && (await migratedSeatPool(created.pool)));
  const shutdown = new AbortController();
  const runDrain = drainRunAttempts(shutdown.signal);
  // Chat starts in the process that receives it; the worker only takes what this one can't.
  const runs = inMemoryJobs ? undefined : new RunStarter(realtime, { signal: shutdown.signal });
  const jobs =
    inMemoryJobs ?? new RunJobPublisher(prisma, new GraphileJobPublisher(jobPool!, prisma), runs!);
  foundation.useJobs(jobs);
  const home = createAgentHomeStore(env.dataDir, prisma, process.env, {
    saveLimits: env.workspaceSaveLimits,
    pool: created.pool,
  });
  void home.removeStaleStaging().catch((error) => getLogger().error("home staging cleanup", error));
  const nativeHostBridge =
    managedLoopbackHost({
      url: env.sandboxOptions.hostComputerUrl,
      token: env.sandboxOptions.hostComputerToken,
    }) !== undefined;
  const sandbox: SandboxProvider =
    sandboxOverride ??
    (await createRunSandbox(env.sandboxProvider, {
      allowAccountWithoutDefault: env.allowAccountWithoutDefault && !billingOverride,
      unavailableReason: env.sandboxFallbackReason,
      onChoiceRequested: !env.desktopStackToken
        ? undefined
        : async (userId) => {
            await events.publishSpaceChange?.(
              accountPreferencesChangesScope(userId),
              "preferences",
            );
          },
      ...env.sandboxOptions,
      supervisorUrl: env.sandboxSupervisorUrl,
      supervisorToken: env.sandboxSupervisorToken,
      dataDir: env.dataDir,
      prisma,
      secrets,
      unreferencedMachines: machineCleanupRecords(jobs),
      remoteDiskHome: home instanceof RemoteDiskAgentHomeStore ? home : undefined,
    }));
  const memoryProviders = new SpaceMemoryProviderResolver(
    prisma,
    secrets,
    env.mcpAllowPrivateEndpoint,
    events,
  );
  const oauthLogins = new PiOAuthLogins<ModelCredential>(
    modelOAuthFetch ? createModelOAuthLogin({ fetch: modelOAuthFetch }) : undefined,
    { prisma, secrets },
    (ended) => recordSignInEnded(analytics, ended),
  );
  const artifacts = createArtifactStore(env.dataDir, prisma);
  const memory = new MarkdownMemoryStore(prisma);
  // This process registers the inbound sink, so it is the one that may hold getUpdates.
  // A saved credential is read here; the worker only sends with the same record.
  const messagingConnections = messagingOverride
    ? undefined
    : new MessagingConnectionRuntime({
        prisma,
        secrets,
        baseEnv: env,
        role: "receive",
        pool: jobPool,
        selectPlatforms: (platforms) =>
          platforms.filter((platform) => platform.provider !== "slack" || !env.slackClientId),
        inboundAllowed: (platforms) =>
          isMessagingSurfaceEnabled(platforms, {
            deploymentModelConfigured: env.deploymentModelConfigured,
            openSignup: env.messagingOpenSignup,
          }),
      });
  if (messagingConnections) await messagingConnections.start();
  const remote = startRemoteAccess(env, prisma);
  const messagingSetup: Partial<ReturnType<typeof configuredMessaging>> = messagingOverride
    ? { messaging: messagingOverride }
    : configuredMessaging({
        events,
        channel: {
          realtime,
          encryptionKey: env.encryptionKey,
          origin: env.inboundOrigin ?? env.apiUrl ?? env.webOrigin,
          remoteOrigin: () =>
            remote.remoteConnector?.running() ? env.localRemoteOrigin : undefined,
        },
        prisma,
        secrets,
        jobs,
        env,
        deploymentModelConfigured: env.deploymentModelConfigured,
        openSignup: env.messagingOpenSignup,
        pollInboundMessages: true,
        legacy: messagingConnections?.surface,
      });
  const { messaging, installations: messagingInstallations } = messagingSetup;
  const { email, localEmailEmulator, lifecycleEmailKinds, botEmail } = apiEmail(env, {
    override: emailOverride,
    singleProcess: Boolean(inMemoryJobs),
  });
  const onEmailError = emailErrorLogger("transactional email delivery failed");
  const phoneTrial = await configurePhoneTrial(env, prisma, billingProvider, {
    override: phoneVerificationOverride,
    email,
    realtime,
  });
  // One instance: chat runs submit videos and, in single-process mode, background polls finish them.
  const mediaGeneration = createMediaGenerationProvider();
  const outbox = { prisma, jobs, email: email === localEmailEmulator ? undefined : email };
  const scheduleLifecycleEmail =
    lifecycleEmailKinds.length > 0
      ? lifecycleEmailScheduler({
          kinds: lifecycleEmailKinds,
          prisma,
          jobs,
          webOrigin: env.webOrigin,
          origin: env.authUrl,
          secret: env.authSecret,
        })
      : undefined;
  const accountingNotices = createAccountingNotices(outbox, env.billingAccountingEmail);
  const billing = billingProvider
    ? createBillingService({
        prisma,
        provider: billingProvider,
        ...phoneTrial,
        ...(store && { store }),
        seatBackups: Boolean(seatPool),
        sandbox,
        mediaGeneration,
        realtime,
        webOrigin: env.webOrigin,
        managedModelsAvailable: resolveDeploymentModel().configured,
        analytics,
        partnerProgram,
        jobs,
        accountingNotices,
        scheduleLifecycleEmail,
        onCreditsAdded: (organizationId) =>
          resumeCreditPausedRoutines({ prisma, events, jobs }, organizationId).then(
            () => undefined,
          ),
      })
    : undefined;
  const modelCreditsEnabled = billing?.modelCreditsEnabled ?? false;
  const prepaidPlansEnabled = billingProvider?.describe().capabilities.prepaid === true;
  const storageLimits = billingStorageLimits(prepaidPlansEnabled, Boolean(billing));
  await prisma.deploymentSettings.upsert({
    where: { id: "default" },
    create: {
      id: "default",
      modelCreditsEnabled,
      prepaidPlansEnabled,
      storageLimits,
    },
    update: { modelCreditsEnabled, prepaidPlansEnabled, storageLimits },
  });
  const hostedCentralPortal = Boolean(
    billingProvider || env.identityExchange?.kind === "issuer" || env.remoteAccess,
  );
  const connectors = createConnectorRuntime(
    runtimeEnv,
    { prisma, secrets, events, jobs },
    {
      ...overrides,
      network: remoteConnectors,
      personalIntegrationKey: !hostedCentralPortal,
    },
  );
  const { mcpOAuth, mcp, integrationSettings, stack, userCloudAgents } = connectors;
  foundation.useIntegrationSettings(integrationSettings);
  const baseRuntime =
    runtimeOverride ??
    (env.agentRuntime === "scripted"
      ? new ScriptedAgentRuntime()
      : new PiAgentRuntime({
          sessionRoot: env.piSessionRecording ? piSessionsRoot(env.dataDir) : undefined,
        }));
  const { pushTokens, notifications, workActivities } = await createPushDelivery({
    prisma,
    jobs,
    encryptionKey: env.encryptionKey,
    expoAccessToken: env.expoAccessToken,
    pushPreviewsEnabled: env.pushPreviewsEnabled,
    apnsVoip: env.apnsVoip,
    notifications: notificationsOverride,
  });
  foundation.useWorkActivities(workActivities);
  const {
    provider: meetingProvider,
    media: meetingMediaConfig,
    meetings,
    calendar: meetingCalendar,
  } = await createMeetingServices({ prisma, jobs, events, env });
  const appTriggers = createAppTriggerService(prisma, env, events);
  const spaceDeletionDeps: SpaceDeletionDeps = {
    prisma,
    sandbox,
    home,
    jobs,
    memoryProviders,
    artifacts,
    dataDir: env.dataDir,
    messagingInstallations: messagingInstallations ?? messagingSetup.channel,
    secrets,
    meetings,
    meetingCalendar,
    appTriggers,
  };
  const { userDeviceSecret, userDeviceHub, userDevices, deviceUpgrade } = await appUserDevices(
    prisma,
    env,
    events,
    shutdown.signal,
  );
  const browserEgressEnabled =
    Boolean(userDevices) && URL.parse(env.webOrigin)?.protocol === "https:";
  const deviceSessions = {
    prisma,
    devices: userDevices ?? new UserDevices({ prisma, forwardSecret: userDeviceSecret }),
    publishSpaceChange: events.publishSpaceChange,
  };
  const directory = await scimDirectory(prisma, env);
  let releaseAccountRemote: (accountId: string) => Promise<void> = async () => {};
  let recordRemoteHostMember: ((subject: string) => Promise<void>) | undefined;
  let revokeRemoteHostMemberOnCentral: ((subject: string) => Promise<unknown>) | undefined;
  const mcpAuth = env.botApi
    ? await prepareMcpAuthorization(
        { ...env, apiKeyRequestsPerMinute: env.botApi.apiKeyRequestsPerMinute },
        prisma,
      )
    : undefined;
  const { social, socialSignInOwnerId } = await resolveSocialSignIn(env, prisma);
  env.social = social;
  const auth = createAuth(prisma, {
    afterNameChange: async (userId) => {
      await bestEffort(
        "tell open screens about a new account name",
        events.publishSpaceChange?.(accountPreferencesChangesScope(userId), "preferences"),
      );
    },
    enrollMember: organizationEnrollment(env.enrollmentOrganizationId, { prisma, events, billing }),
    mcpOAuthPlugins: mcpAuth?.plugins,
    directoryProvisioning: Boolean(directory),
    apiKeyRequestsPerMinute: env.botApi?.apiKeyRequestsPerMinute,
    analytics,
    partnerProgram,
    passwordAuth: env.passwordAuth,
    passwordHasher,
    emailCodeOnly: env.emailCodeOnly,
    breachedPasswordCheck: env.breachedPasswordCheck,
    oidc: env.oidc,
    social,
    socialSignInOwnerId,
    identityExchange: env.identityExchange,
    enrollRemoteDevice: (input) => enrollRemoteDeviceKey(prisma, input),
    resolveRemoteEnter:
      env.identityExchange?.kind === "local"
        ? (input) =>
            admitRemoteVisitor(prisma, {
              ...input,
              onAdmit: recordRemoteHostMember,
              onJoin: (joined) => organizationJoined({ billing, events }, joined),
            })
        : undefined,
    legacyAccountsClaimable:
      env.identityExchange?.kind === "local" && env.legacyAccountsClaimable === true,
    secret: env.authSecret,
    baseURL: env.authUrl,
    webOrigin: env.webOrigin,
    signupsEnabled: env.signupsEnabled,
    signupAllowlist: env.signupAllowlist,
    emailAllowlist: env.emailAllowlist,
    requireVerifiedEmail: verifiedEmailRequired(email),
    blockDisposableEmails: env.blockDisposableEmails,
    admitsSignup: env.desktopStackToken ? localSignupAdmitter(env.desktopStackToken) : undefined,
    phonePairingEnabled: env.desktopPhonePairing === true,
    email,
    logger: authLibraryLogger("auth.request.failed"),
    onEmailError,
    afterSignIn:
      email && emailCopyAvailable("welcome")
        ? (userId, headers) =>
            sendWelcomeEmail(
              {
                prisma,
                email,
                origin: env.authUrl,
                secret: env.authSecret,
                schedule: scheduleLifecycleEmail,
                onError: emailErrorLogger("welcome email delivery failed"),
              },
              userId,
              headers,
            )
        : undefined,
    extraOrigins: [...mobileAuthOrigins(env.nodeEnv), ...env.extraAuthOrigins],
    androidAppCertFingerprints: env.passkeyAndroidCertFingerprints,
    ...accountLifecycleHooks({
      spaceDeletion: spaceDeletionDeps,
      events,
      billing,
      pushTokens,
      workActivities,
      deviceSessions,
      beforeDelete: (userId) => releaseAccountRemote(userId),
      remoteRegistry: () =>
        revokeRemoteHostMemberOnCentral
          ? { revokeMember: revokeRemoteHostMemberOnCentral }
          : undefined,
    }),
  });

  const oauthTokenUpgrade = auth
    .encryptStoredOAuthTokens()
    .catch((error) => getLogger().error("oauth token encryption upgrade failed", error));
  const mcpArgsMove = moveMcpArgsIntoSecrets(prisma, secrets, { signal: shutdown.signal })
    .then(({ moved }) => {
      if (moved) getLogger().info("mcp server arguments encrypted", { count: moved });
    })
    .catch((error) => {
      if (!shutdown.signal.aborted) getLogger().error("mcp server arguments move failed", error);
    });
  // One provider instance so emulator launches and polls share the same Map.
  const cloudAgent =
    cloudAgentOverride !== undefined
      ? cloudAgentOverride
      : createCloudAgentConnection({
          CLOUD_AGENT_PROVIDER: env.cloudAgentProvider,
          CURSOR_API_KEY: env.cursorApiKey,
          CLOUD_AGENT_SPACE_ID: env.cloudAgentSpaceId,
        });
  const paymentWallet = await createPaymentWalletProvider({
    PAYMENT_WALLET_PROVIDER: env.paymentWalletProvider,
    PAYMENT_WALLET_CLIENT_ID: env.paymentWalletClientId,
  });
  // One cache serves models.list, selection checks and run model resolution: a list warms runs.
  const codexCatalog = new CodexCatalogCache();
  // The computers bots may reach: paired desktops, and this server's own screen when it has one.
  const botUserDevices = botUserDevicesFor(userDevicesOverride, userDevices, env, prisma);
  const phoneCalls = await apiPhoneCalls({ ...foundation, jobs, notifications, env });
  const { runtime, executor, jobHandlers, messagingDelivery, teamChat, pageRevisions } =
    createRunRuntime(runtimeEnv, connectors, {
      hostingMode: runHostingMode(
        env.identityExchange?.kind === "issuer" || Boolean(env.remoteAccess),
      ),
      billingEnabled: modelCreditsEnabled,
      phoneCalls: phoneCalls.service,
      analytics,
      appTriggers,
      experiments,
      mediaGeneration,
      storageWarning: (id) => deliverStorageWarning({ prisma, email, events }, id),
      meetingWork: meetings.work.bind(meetings),
      meetingCalendar,
      contextStrategy,
      prisma,
      runtime: baseRuntime,
      pageRevisionRuntime: runtimeOverride ?? new PiAgentRuntime(),
      codexCatalog,
      sandbox,
      memory,
      memoryProviders,
      home,
      artifacts,
      secretStore: secrets,
      secretHttp: remoteConnectors,
      notifications,
      jobs,
      events,
      email: botEmail,
      // Single-process mode answers the job here; otherwise the worker does.
      accountingNotice: accountingNotices?.deliver,
      lifecycleEmail:
        email && lifecycleEmailKinds.length > 0
          ? createLifecycleEmailSender({
              renderExpiry: (user, activity) =>
                planExpiryEmail(user, { webOrigin: env.webOrigin }, "vi", { activity }),
              kinds: lifecycleEmailKinds,
              prisma,
              email,
              jobs,
              analytics,
            })
          : undefined,
      messaging,
      isMessagingInstallationActive: messagingSetup.isActive,
      cloudAgent,
      userDevices: botUserDevices,
      paymentWallet,
      realtime,
      web,
      browser,
      ...runDrain.signals,
      now,
    });

  if (inMemoryJobs) {
    await inMemoryJobs.start(jobHandlers);
  }
  runs?.attach(jobHandlers);
  const reconciler = inMemoryJobs
    ? createRunReconciler(
        {
          prisma,
          secretStore: secrets,
          phoneCalls: phoneCalls.service,
          jobs,
          events,
          notifications,
          cloudAgent,
          userCloudAgents,
          paymentWallet,
          mediaGeneration,
          billingEnabled: modelCreditsEnabled || prepaidPlansEnabled,
        },
        {
          reconcileAccountingNotices: accountingNotices?.reconcile,
          reconcileDeadJobs: seatPool ? createDeadJobPruner(seatPool) : undefined,
        },
        { messagingDelivery, teamChat },
      )
    : undefined;
  reconciler?.start();
  const sendStorageWarning = async (id: string) => {
    try {
      await deliverStorageWarning({ prisma, email, events }, id);
      await jobs.cancel(`storage.warning:${id}`);
    } catch (error) {
      if (error instanceof LeaseHeldError) return;
      await jobs.enqueue({
        name: "storage.warning",
        payload: { id },
        replaceKey: `storage.warning:${id}`,
      });
      throw error;
    }
  };
  const stopStorageWarnings = billing
    ? await realtime.subscribe("storage.warning", (id) => {
        if (id) void bestEffort("deliver storage warning", sendStorageWarning(id));
        else
          void bestEffort(
            "recover pending storage warnings",
            runAsSystem("read pending storage warnings", async () => {
              const pending = await prisma.storageWarning.findMany({ select: { id: true } });
              await Promise.all(
                pending.map((row) =>
                  bestEffort("recover storage warning", sendStorageWarning(row.id)),
                ),
              );
            }),
          );
      })
    : undefined;
  const stopBillingSweeps = startBillingSweeps(prisma, {
    phoneTrials: Boolean(phoneTrial.phoneVerification && billing),
    referralEmails:
      email && billing?.referralsEnabled && emailCopyAvailable("referral")
        ? {
            email,
            appUrl: new URL("/app", env.webOrigin).href,
            origin: env.authUrl,
            secret: env.authSecret,
            onError: onEmailError,
          }
        : undefined,
  });

  const stopHomeCleanup = startHomeCleanup(
    home,
    { pool: created.pool, sandbox },
    email && billing
      ? {
          prisma,
          email,
          appUrl: new URL("/app", env.webOrigin).href,
          syncBilling: (customerId) => billing.sync(customerId),
        }
      : undefined,
  );

  const stopOrganizationDeletions = startPeriodicSweep(
    finishStalledOrganizationDeletions({
      ...spaceDeletionDeps,
      billing,
      connectors: stack.connector,
    }),
    (error) => getLogger().error("stalled organization deletion failed", error),
  );
  const {
    localDeviceId,
    localPresence,
    remoteProvider,
    remoteRegistry,
    accountEdition,
    adoptConnector,
    issuerIdentity,
  } = remote;
  releaseAccountRemote = remote.releaseAccountRemote;
  if (remoteRegistry) {
    recordRemoteHostMember = async (subject) => {
      await remoteRegistry.recordMember(subject);
    };
    revokeRemoteHostMemberOnCentral = async (subject) => {
      await remoteRegistry.revokeMember(subject);
    };
  }
  const stopExpiredUploadPartCleanup = startPeriodicSweep(
    async (signal) => {
      await sweepExpiredArtifactUploadParts({ prisma, artifacts })(signal);
    },
    (error) => getLogger().error("expired artifact upload part sweep failed", error),
  );
  const stopExpiringSignInNotices = startPeriodicSweep(
    notifyExpiringModelSignIns({ prisma, secretStore: secrets, events, notifications }),
    (error) => getLogger().error("expiring model sign-in notice sweep failed", error),
  );
  const meetingRuntime = new PiAgentRuntime();
  const meetingMedia =
    meetingMediaConfig &&
    meetingProvider &&
    (await import("./meetings/media/app-meeting-media.js")).appMeetingMedia({
      prisma,
      secrets,
      env,
      runtime: meetingRuntime,
      resolveModel: executor.resolveModel,
      config: meetingMediaConfig,
      billingEnabled: modelCreditsEnabled || prepaidPlansEnabled,
      providerId: meetingProvider.describe().id,
      enabled: (spaceId) => meetings.enabled(spaceId),
    });
  const pluginMarketplace = createPluginMarketplace(
    pluginMarketplaceRead,
    env.pluginRegistriesEnabled === false ? [] : pluginEnvironment().registryUrl,
  );
  // Short model calls beside the bot runs: they keep no session of their own.
  const sideRuntime =
    runtimeOverride ?? (env.agentRuntime === "scripted" ? baseRuntime : new PiAgentRuntime());
  const controlScreen = createScreenControl({
    prisma,
    runtime: sideRuntime,
    resolveModel: executor.resolveLiveControlModel,
  });
  const planScreen = createScreenPlanner({
    prisma,
    runtime: sideRuntime,
    resolveModel: async (actor, credentialId) => {
      if (credentialId) {
        const model = await executor.resolveLiveControlModel(actor, credentialId, "gpt-6.1-terra");
        return { model, account: credentialId };
      }
      const own = await ownVoiceKey({ prisma, secrets, env }, actor);
      const model =
        own && (await executor.resolveLiveControlKeyModel(actor, own.provider, own.apiKey));
      return model && { model, account: own.id };
    },
  });
  const routerDeps = {
    phoneCalls: phoneCalls.service,
    organizationLoginBrowser: await organizationLoginBrowser(env.encryptionKey),
    // The server's own screen is independent of a routine's paired-computer approval.
    userDevices: userDevicesOverride ?? userDevices,
    browserEgressEnabled,
    mediaGeneration,
    pageRevisions,
    chatSuggestions: createChatSuggestions({
      prisma,
      events,
      runtime: sideRuntime,
      resolveModel: executor.resolveChatSuggestionModel,
    }),
    meetings,
    meetingCalendar,
    appTriggers,
    meetingAnswers: createMeetingAnswers({
      prisma,
      runtime: meetingRuntime,
      resolveModel: executor.resolveModel,
      offline: meetingProvider?.describe().capabilities.offline === true,
      billingEnabled: modelCreditsEnabled || prepaidPlansEnabled,
    }),
    speechSummary:
      env.voiceSummaryMinChars === undefined
        ? undefined
        : {
            minChars: env.voiceSummaryMinChars,
            summarize: createSpeechSummarizer({
              prisma,
              runtime,
              resolveModel: executor.resolveModel,
            }),
          },
    analytics,
    experiments,
    pluginRepoFetcher: withListedServers(prisma, pluginRepoFetcher ?? fetchGitHubRepo),
    pluginMarketplace,
    pluginMarketplaceRead,
    cloudAgent,
    userCloudAgents,
    paymentWallet,
    codexCatalog,
    prisma,
    localDeviceId,
    localPresence,
    remoteAccess: remoteProvider,
    remoteRegistry,
    accountEdition,
    adoptConnector,
    issueRemoteEnter: issuerIdentity
      ? async ({ accountId, email, deviceId }) => {
          const entrance = await remoteHostEntrance(prisma, deviceId, new Date());
          if (entrance?.state !== "ready" || !env.remoteAccess) return null;
          const key = await remoteDeviceKeyFor(prisma, entrance.deviceId);
          if (!key || key.revokedAt || (await accountEdition(key.accountId)) !== "team")
            return null;
          const ticket = await issueRemoteEnterTicket(issuerIdentity, {
            subject: accountId,
            device: entrance.deviceId,
            email,
          });
          return `https://${remoteConnectorHostname(entrance.logicalHost, env.remoteAccess.nameSuffix)}/remote-enter#${ticket}`;
        }
      : undefined,
    notifications,
    pushTokens,
    workActivities,
    events,
    realtime,
    auth,
    jobs,
    sandbox,
    memory,
    memoryProviders,
    home,
    secrets,
    oauthLogins,
    integrationSettings,
    trustedOrigin: (origin) => isTrustedOrigin(origin, env),
    mcpOAuth,
    mcpOAuthDefaults: connectors.mcpOAuthDefaults,
    mcp,
    mcpEvents: connectors.mcpEvents,
    connectors: stack.connector,
    remoteConnectors,
    modelConnectionFetch,
    // The scripted runtime never calls a provider, so neither does its connect.
    modelConnectionCheck: env.agentRuntime === "pi" ? verifyModelServesAgents : undefined,
    artifacts,
    email,
    botEmail,
    onEmailError,
    dataDir: env.dataDir,
    billing,
    productUpdate: serverUpdateProbeFromConfiguration(),
    messagingInstallations,
    zalo: messagingSetup.channel,
    messagingConfiguration: messagingConnections,
    deploymentMessagingSettings: messagingSetup.deploymentSettings,
    personalLinq: messagingSetup.personalLinq,
    messagingWebhookOrigin: env.inboundOrigin ?? env.apiUrl ?? env.webOrigin,
    messagingDelivery,
    messaging: messagingRouterStatus(messaging, env.messagingOpenSignup, env.teamChatBotId),
    env: { ...routerEnv(env), nativeHostBridge },
  } satisfies RouterDeps;
  return {
    routerDeps,
    remote,
    env,
    logger,
    clientIp,
    phoneTrial,
    localEmailEmulator,
    directory,
    deviceSessions,
    nativeHostBridge,
    userDeviceHub,
    userDevices,
    userDeviceSecret,
    mcpAuth,
    spaceDeletionDeps,
    realtime,
    meetingProvider,
    meetingMedia,
    billingProvider,
    store,
    messaging,
    teamChat,
    seatPool,
    seatUrl,
    stack,
    connectors,
    phoneCalls,
    controlScreen,
    planScreen,
    deviceUpgrade,
    botUserDevices,
    executor,
    runtime,
    inMemoryJobs,
    runDrain,
    shutdown,
    stopHomeCleanup,
    runs,
    stopStorageWarnings,
    stopBillingSweeps,
    stopOrganizationDeletions,
    stopExpiringSignInNotices,
    stopExpiredUploadPartCleanup,
    reconciler,
    oauthTokenUpgrade,
    mcpArgsMove,
    foundation,
    created,
    ownedJobPool,
  };
}
