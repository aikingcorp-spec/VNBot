import type {
  AgentRuntime,
  JobPublisher,
  MessagingSurface,
  NotificationProvider,
  SandboxProvider,
  TransactionalEmailProvider,
} from "@rakazo/adapter-kit";
import type { ComposioProvider, ConnectorRegistry, createRunExecutor } from "@rakazo/adapters";
import { closeServerFoundation } from "@rakazo/adapters";
import { isBlockedAuthPath } from "@rakazo/auth";
import { LOCAL_SETTINGS_TOKEN_HEADER, WEB_APP_NOT_INCLUDED } from "@rakazo/contracts";
import { withPortalFrameAncestor } from "@rakazo/contracts/content-security-policy";
import { ACTIVE_RUN_STATUSES, remoteSeatPolicy, settleWithTimeout } from "@rakazo/core";
import { deriveKey } from "@rakazo/core/node/signed-token";
import type { PrismaClient } from "@rakazo/db";
import { accountPreferencesChangesScope, remoteDeviceKeyFor, runAsSystem } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { logRouteMiss, requestLogging } from "@rakazo/logging/hono";
import { Hono } from "hono";
import { mountAccountImportRoute } from "./account/account-import-route.js";
import { mountExportRoutes } from "./account/export-routes.js";
import type { CreateAppOverrides } from "./app-services.js";
import { startApiServices } from "./app-services.js";
import { mountAuthCapabilities } from "./auth/auth-capabilities.js";
import { emptyAuthBodyAsJson, withAuthLibraryFailures } from "./auth/auth-library-failures.js";
import { preventSessionResponseCaching, requestSessions } from "./auth/request-session.js";
import { createAuthResponseAudit } from "./auth/security-audit.js";
import { createApiCors, isTrustedOrigin } from "./auth/trusted-origins.js";
import { mountUserDeviceRoutes } from "./auth/user-devices.js";
import { mountWatchCallRoute, watchCallAccess } from "./auth/watch-call-access.js";
import { mountBillingRoutes } from "./billing/billing-webhook.js";
import { startSeatWorker } from "./billing/seat-count.js";
import { mountBotAccess } from "./bot-access/public-api-routes.js";
import { mountBotAvatarFiles } from "./bots/bot-avatar-file.js";
import { mountVoiceHttpRoutes } from "./calls/voice.js";
import { mountBrowserSync } from "./computers/browser-sync-http.js";
import { mountLocalComputerHost, validLocalSettingsToken } from "./computers/local-settings.js";
import { mountScreenTarget } from "./computers/screen-proxy.js";
import { mountArtifactHttpRoutes } from "./content/artifact-routes.js";
import { storeInboundAttachment } from "./content/artifacts.js";
import { mountPageAppRoutes } from "./content/page-app-routes.js";
import { mountSharedPages } from "./content/shared-pages.js";
import { desktopDownloads } from "./desktop-downloads.js";
import { mountEmailInboundRoute } from "./email/email-inbound.js";
import { marketingEmailRoutes } from "./email/marketing-email.js";
import { handleRemoteHostRequest } from "./enterprise/remote-host-channel.js";
import { actSignedRemoteHost } from "./enterprise/remote-registry-server.js";
import { mountAppAssociation } from "./http/app-association.js";
import type { AppLifecycle } from "./http/app-lifecycle.js";
import { clientSurfaceLogging } from "./http/client-build.js";
import { clientIpMiddleware, requestClientIp, withClientIp } from "./http/client-ip.js";
import { databaseProbe, healthRoutes } from "./http/health.js";
import { trackInFlightRequests } from "./http/in-flight-requests.js";
import { mountApiRequestBodyLimits } from "./http/request-body-limit.js";
import { mountRpcRoute } from "./http/rpc-route.js";
import { mountScriptAssets } from "./http/script-assets.js";
import { SYSTEM_CONTEXT_PATHS } from "./http/system-context-routes.js";
import { pluginSubmissionRoutes } from "./integrations/plugin-submissions.js";
import { mountMeetingCalendarHttp } from "./meetings/calendar/calendar-routes.js";
import { mountMeetingWebhook } from "./meetings/meeting-routes.js";
import { startMessagingRuntime } from "./messaging/messaging-runtime.js";
import { mountSlackInstallCallback } from "./messaging/messaging-webhook.js";
import { createRouter } from "./router.js";
import { handleHttpError } from "./rpc-errors.js";
import { afterSpaceDeparture } from "./spaces/space-departure.js";
import { cspReportRoutes } from "./telemetry/csp-report.js";
import { desktopSsoRoutes } from "./telemetry/desktop-sso.js";
import { monitoringRoutes } from "./telemetry/monitoring.js";
import { mountWebhookHttpRoutes } from "./webhooks/webhook.js";

// A stop that hands runs back is allowed 30 seconds before the process is killed.
const REQUEST_DRAIN_MS = 20_000;
// Leave a margin before trackConnections' hard socket destroy so 1001 close frames land.
const DEVICE_DRAIN_MS = 15_000;

export interface AppHandles extends AppLifecycle {
  app: Hono;
  prisma: PrismaClient;
  jobs: JobPublisher;
  sandbox: SandboxProvider;
  composio?: ComposioProvider;
  connectors: ConnectorRegistry;
  messaging?: MessagingSurface;
  email?: TransactionalEmailProvider;
  notifications: NotificationProvider;
  executor: ReturnType<typeof createRunExecutor>;
  runtime: AgentRuntime;
  warmPluginMarketplace: () => Promise<void>;
}

// Startup and everything it schedules (pollers, team chat, the in-memory job
// queue, retries) runs across tenants. Requests start without a context and get
// one per route: tenant for signed-in procedures, system for auth and webhooks.
export function createApp(overrides: CreateAppOverrides = {}): Promise<AppHandles> {
  return runAsSystem("api startup and background work", () => buildApp(overrides));
}

async function buildApp(overrides: CreateAppOverrides): Promise<AppHandles> {
  const {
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
  } = await startApiServices(overrides);
  const {
    prisma,
    auth,
    analytics,
    email,
    onEmailError,
    events,
    sandbox,
    artifacts,
    home,
    jobs,
    meetings,
    pushTokens,
    meetingCalendar,
    appTriggers,
    billing,
    browserEgressEnabled,
    messagingInstallations,
    secrets,
    messagingDelivery,
    notifications,
    pluginMarketplace,
    oauthLogins,
    botEmail,
  } = routerDeps;
  const {
    localIdentity,
    issuerIdentity,
    seenRemoteNonces,
    deployedRemote,
    connectorTokens,
    accountEdition,
    localDeviceId,
    remoteConnector,
    localPresence,
  } = remote;
  const router = createRouter(routerDeps);
  const app = new Hono();
  app.onError(handleHttpError);
  if (localIdentity)
    app.use("*", async (c, next) => {
      await next();
      const policy = c.res.headers.get("content-security-policy");
      if (policy)
        c.header(
          "content-security-policy",
          withPortalFrameAncestor(policy, localIdentity.centralOrigin),
        );
    });
  if (localIdentity) {
    app.get("/api/remote-entry", (c) => {
      c.header("cache-control", "no-store");
      return c.json({
        kind: "computer",
        deviceId: localIdentity.deviceId,
        portalOrigin: localIdentity.centralOrigin,
      });
    });
  }
  const downloads = desktopDownloads();
  app.get("/api/desktop-downloads", async (c) => {
    const value = await downloads().catch(() => null);
    c.header("cache-control", value ? "public, max-age=300" : "no-store");
    return value ? c.json(value) : c.json({ error: "unavailable" }, 503);
  });
  phoneTrial.trialDevice?.mount(app);
  if (issuerIdentity) {
    app.get("/api/remote-entry", (c) => {
      c.header("cache-control", "no-store");
      return c.json({
        kind: "portal",
        portalOrigin: env.webOrigin,
        frameSrc: env.remoteAccess ? [`https://*.${env.remoteAccess.nameSuffix}`] : [],
      });
    });
    app.post("/api/remote-host", async (c) =>
      handleRemoteHostRequest(c.req.raw, {
        lookup: async (deviceId) => {
          const key = await remoteDeviceKeyFor(prisma, deviceId);
          if (!key || key.revokedAt) return undefined;
          return { accountId: key.accountId, publicKey: key.publicKey };
        },
        seenNonce: (nonce) => {
          const at = seenRemoteNonces.get(nonce);
          if (at === undefined) return false;
          if (Date.now() - at > 120_000) {
            seenRemoteNonces.delete(nonce);
            return false;
          }
          return true;
        },
        rememberNonce: (nonce) => {
          const now = Date.now();
          if (seenRemoteNonces.size > 10_000) {
            for (const [key, at] of seenRemoteNonces) {
              if (now - at > 120_000) seenRemoteNonces.delete(key);
            }
          }
          seenRemoteNonces.set(nonce, now);
        },
        act: (signed) =>
          actSignedRemoteHost({
            prisma,
            provider: deployedRemote,
            policy: remoteSeatPolicy(),
            tokens: connectorTokens,
            signed,
            included: async (accountId) => (await accountEdition(accountId)) === "team",
            editionFor: accountEdition,
          }),
      }),
    );
  }
  const inFlight = trackInFlightRequests();
  app.use("*", inFlight.middleware, requestLogging(logger), clientSurfaceLogging());
  app.use("*", clientIpMiddleware(clientIp, env.clientIpHeader));
  app.use("*", createApiCors(env));
  const sessions = requestSessions({ auth, prisma });
  const { readSession, sendRenewedCookies, requestSession, sessionActor } = sessions;
  app.use("*", sendRenewedCookies);
  preventSessionResponseCaching(app);
  mountAppAssociation(app, env);
  if (localEmailEmulator && env.nodeEnv === "development") {
    app.get(
      "/api/dev/emails",
      () =>
        new Response(JSON.stringify(localEmailEmulator.sent), {
          headers: { "cache-control": "no-store", "content-type": "application/json" },
        }),
    );
  }
  app.route(
    "/",
    monitoringRoutes(
      env.browserMonitoring,
      fetch,
      async (request) => (await readSession(request))?.user.id,
    ),
  );
  app.route("/", cspReportRoutes(requestClientIp)).route("/", desktopSsoRoutes(analytics));
  app.route(
    "/",
    pluginSubmissionRoutes({
      prisma,
      email,
      env,
      clientIp: requestClientIp,
      onEmailError,
    }),
  );
  app.route("/", marketingEmailRoutes(prisma, env.authSecret));
  mountApiRequestBodyLimits(app);
  const browserSyncDeps = {
    enabled: env.browserSyncEnabled,
    prisma,
    encryptionKey: env.encryptionKey,
    events,
    sandbox,
  };
  mountBrowserSync(app, browserSyncDeps);
  mountScreenTarget(app, prisma, env.screenProxySecret);
  mountScriptAssets(app);
  mountBotAvatarFiles(app, prisma, async (request) => (await readSession(request, true))?.user.id);
  mountSharedPages(app, { prisma, artifacts }, requestClientIp);
  mountPageAppRoutes(app, { ...routerDeps, sessionActor }, requestClientIp);
  const auditAuthResponse = createAuthResponseAudit();
  for (const [path, reason] of SYSTEM_CONTEXT_PATHS) {
    app.use(path, (_c, next) => runAsSystem(reason, next));
  }
  const departureDeps = { prisma, sandbox, home, dataDir: env.dataDir, jobs, events, meetings };
  directory?.mount(app, {
    ...departureDeps,
    pushTokens,
    devices: deviceSessions,
    meetingCalendar,
    afterDeparture: (actor, departure) =>
      afterSpaceDeparture({ ...departureDeps, meetingCalendar, appTriggers }, actor, departure),
  });
  mountAuthCapabilities(app, { env, auth, email, billing, prisma });
  app.on(["GET", "POST"], "/api/auth/*", async (c) => {
    const path = new URL(c.req.url).pathname.replace("/api/auth", "");
    if (isBlockedAuthPath(path)) {
      return c.json({ error: "Not available in version 1" }, 404);
    }
    const ip = requestClientIp(c);
    const response = await withAuthLibraryFailures(() =>
      auth.handler(withClientIp(emptyAuthBodyAsJson(c.req.raw), ip)),
    );
    await auditAuthResponse(path, ip, response);
    return response;
  });
  app.get("/internal/desktop-active-runs", async (c) => {
    if (
      !validLocalSettingsToken(env.desktopStackToken, c.req.header(LOCAL_SETTINGS_TOKEN_HEADER))
    ) {
      return c.notFound();
    }
    const run = await runAsSystem("check for active work before a desktop update", () =>
      prisma.run.findFirst({
        where: { status: { in: [...ACTIVE_RUN_STATUSES] } },
        select: { id: true },
      }),
    );
    c.header("Cache-Control", "no-store");
    return c.json({ active: run !== null });
  });
  mountLocalComputerHost(app, {
    token: env.desktopStackToken,
    sandboxProvider: env.sandboxProvider,
    nativeHostBridge,
    prisma,
    onChanged: async () => {
      const accounts = await runAsSystem("notify signed-in accounts of the computer mode", () =>
        prisma.session.findMany({
          where: { expiresAt: { gt: new Date() } },
          distinct: ["userId"],
          select: { userId: true },
        }),
      );
      await Promise.all(
        accounts.map(({ userId }) =>
          events.publishSpaceChange?.(accountPreferencesChangesScope(userId), "preferences"),
        ),
      );
    },
  });
  if (userDeviceHub && userDevices) {
    mountUserDeviceRoutes(app, {
      prisma,
      hub: userDeviceHub,
      devices: userDevices,
      forwardSecret: userDeviceSecret,
      browserEgressEnabled,
      publishSpaceChange: events.publishSpaceChange,
      pairingSecret: deriveKey(env.encryptionKey, "rakazo:user-device-pair:v1").toString("hex"),
      session: async (request) => {
        const found = await readSession(request);
        return found ? { userId: found.user.id, sessionId: found.session.id } : null;
      },
      trustedOrigin: (origin) => isTrustedOrigin(origin, env),
    });
  }
  if (messagingInstallations) mountSlackInstallCallback(app, env.webOrigin);
  mountRpcRoute(app, router, requestSession, env, {
    beforeHandle: async (c, actor) => {
      const portalRpcAllowedForFree =
        c.req.path === "/rpc/bootstrap" ||
        c.req.path.startsWith("/rpc/remoteHosts/") ||
        c.req.path.startsWith("/rpc/analytics/") ||
        c.req.path.startsWith("/rpc/organizations/") ||
        c.req.path.startsWith("/rpc/account/") ||
        c.req.path.startsWith("/rpc/trustedLinkSites/");
      if (portalRpcAllowedForFree) return undefined;
      // On an identity portal, a hosted workspace is a separate service. Its own
      // billing routes and plan checks govern it when the deployment offers Cloud.
      const portalOnly = Boolean(issuerIdentity && env.emailAllowlist === "team" && !billing);
      const privateDesktopOnly =
        !issuerIdentity &&
        env.emailAllowlist &&
        !localDeviceId &&
        (await accountEdition(actor.userId)) !== "team";
      if (portalOnly || privateDesktopOnly) {
        // The oRPC error shape, so the web app reads it like any other RPC failure.
        return c.json(
          {
            json: {
              defined: false,
              code: WEB_APP_NOT_INCLUDED,
              status: 403,
              message: "This account uses the desktop app",
            },
          },
          403,
          { "cache-control": "no-store" },
        );
      }
      return undefined;
    },
  });
  if (env.botApi)
    await mountBotAccess(
      app,
      { ...routerDeps, router, env: env.botApi, encryptionKey: env.encryptionKey },
      mcpAuth,
    );
  mountExportRoutes(app, { prisma, auth, artifacts, home, sessionActor, env });
  mountArtifactHttpRoutes(app, routerDeps, sessionActor, env);
  mountVoiceHttpRoutes(app, { prisma, secrets, env }, (c) => sessionActor(c.req.raw), env);
  const watch = watchCallAccess({ prisma, authSecret: env.authSecret, sessions });
  if (env.phoneCallsEnabled) mountWatchCallRoute(app, watch, env);
  mountAccountImportRoute(
    app,
    {
      ...spaceDeletionDeps,
      // An export holds what people uploaded and what bots made, so either may come back in.
      maxArtifactBytes: Math.max(env.maxUploadSizeBytes, env.maxBotOutputBytes),
      realtime,
    },
    sessionActor,
  );
  if (meetingProvider) mountMeetingWebhook(app, meetings);
  meetingMedia?.mount(app);
  if (meetingCalendar) mountMeetingCalendarHttp(app, meetingCalendar, sessionActor);
  mountWebhookHttpRoutes(app, { prisma, secrets, events, jobs, appTriggers }, sessionActor);
  if (env.inboundEmail) {
    mountEmailInboundRoute(app, {
      prisma,
      events,
      jobs,
      ...env.inboundEmail,
      storeAttachment: ({ spaceId, userId, ...input }) =>
        storeInboundAttachment(
          { prisma, artifacts, maxUploadSizeBytes: env.maxUploadSizeBytes },
          { spaceId, userId },
          input,
        ),
    });
  }
  if (billing && billingProvider) {
    mountBillingRoutes(app, {
      billing,
      provider: billingProvider,
      ...(store && { store: { provider: store, sync: billing.syncStorePurchase } }),
      webOrigin: env.webOrigin,
      authenticate: sessionActor,
    });
  }
  const messagingRuntime =
    messaging && messagingDelivery && teamChat
      ? await startMessagingRuntime({
          app,
          prisma,
          events,
          jobs,
          sandbox,
          secrets,
          artifacts,
          env,
          messaging,
          messagingInstallations,
          channel: routerDeps.zalo,
          localWorker: Boolean(inMemoryJobs),
          delivery: messagingDelivery,
          teamChat,
        })
      : undefined;
  const seatWorker = await startSeatWorker(seatPool, billing, REQUEST_DRAIN_MS, seatUrl);
  app.route(
    "/",
    healthRoutes(
      () => ({
        runtime: env.agentRuntime,
        sandbox: env.sandboxProvider,
        integrations: connectors.configuredIntegrationIds,
        messaging: Boolean(messaging),
        email: email?.describe().id ?? null,
        billing: billingProvider?.describe().id ?? null,
        jobs: env.wakeupDriver,
        realtime: realtime.describe().id,
        secrets: secrets.describe(),
        seatQueueDown: seatWorker?.down(),
        degraded: secrets.describe().capabilities.degraded === true,
        revision: env.gitSha ?? null,
      }),
      databaseProbe(prisma),
    ),
  );
  const phoneHandlers = phoneCalls.serve(app, deviceUpgrade, watch.callActor, botUserDevices, {
    controlScreen,
    planScreen,
  });
  app.use("*", logRouteMiss);
  let stopped: Promise<void> | undefined;
  return {
    app,
    prisma,
    jobs,
    sandbox,
    composio: stack.composio,
    connectors: stack.connector,
    messaging,
    email,
    notifications,
    executor,
    runtime,
    warmPluginMarketplace: () => pluginMarketplace.warm(),
    awaitIdle: inMemoryJobs ? () => inMemoryJobs.awaitIdle() : undefined,
    backgroundFailures: inMemoryJobs ? () => inMemoryJobs.failureCounts() : undefined,
    ...phoneHandlers,
    stop: (options = {}) => {
      if (!options.letRunsFinish) runDrain.end();
      stopped ??= (async () => {
        // Abort boot waits before draining jobs, so stop() never waits out waitForComputerReady,
        // and end run claims at once while ordinary requests still finish.
        shutdown.abort();
        const stoppingHomeCleanup = stopHomeCleanup();
        const stoppingSeats = bestEffort("stop seat worker", seatWorker?.stop());
        // Aborted runs and live phone calls hand themselves back while realtime is still open.
        const runsStopped = Promise.all([runs?.stop(), phoneCalls.drain()]);
        const devicesClosed = userDeviceHub?.close(
          options.letRunsFinish
            ? { graceMs: DEVICE_DRAIN_MS, signal: runDrain.signals.shutdownSignal }
            : undefined,
        );
        // The next release polls for chat messages now; replies from turns still running send.
        await messagingRuntime?.stopReceiving();
        await options.connectionsClosed;
        // Handlers still running would otherwise query the pool after it ends.
        const requestsSettled = settleWithTimeout(inFlight.settled(), REQUEST_DRAIN_MS);
        auth.disposeOidcDiscovery();
        await devicesClosed;
        await oauthLogins.abortAll();
        await stopStorageWarnings?.();
        await stopBillingSweeps();
        const cacheCleanup = await stoppingHomeCleanup;
        await Promise.all([
          stopOrganizationDeletions(),
          stopExpiringSignInNotices(),
          stopExpiredUploadPartCleanup(),
        ]);
        remoteConnector?.stop();
        await localPresence?.stop();
        await reconciler?.stop();
        await oauthTokenUpgrade;
        await mcpArgsMove;
        await runsStopped;
        await messagingRuntime?.stop();
        await requestsSettled;
        await stoppingSeats;
        await settleWithTimeout(billing?.drainSeatUpdates(), REQUEST_DRAIN_MS);
        await botEmail?.drain?.();
        await email?.drain?.();
        await closeServerFoundation(foundation, { jobs, connectors });
        // A stalled cache rename or seat listener can still hold a connection.
        const pool = bestEffort("close database pool", created.pool?.end());
        const jobPoolClose = bestEffort("close job database pool", ownedJobPool?.end());
        const closing = cacheCleanup === "done" ? Promise.all([pool, jobPoolClose]) : jobPoolClose;
        await settleWithTimeout(closing, REQUEST_DRAIN_MS);
        await analytics?.flush();
        await logger.flush({ timeoutMs: 2_000 });
      })();
      return stopped;
    },
  };
}
