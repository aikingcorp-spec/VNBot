import { createHmac } from "node:crypto";
import type {
  AgentHomeStore,
  ArtifactStore,
  JobPublisher,
  MediaGenerationProvider,
  MemoryStore,
  NotificationProvider,
  PaymentWalletProvider,
  ProductAnalytics,
  RealtimeFanout,
  SandboxProvider,
  SecretStore,
  TransactionalEmailProvider,
} from "@rakazo/adapter-kit";
import type {
  AppTriggerService,
  CloudAgentConnection,
  CodexLiveCatalog,
  ComputerSignInClient,
  ConnectorRegistry,
  createPageRevisions,
  DeploymentMessagingSettings,
  EncryptedSecretStore,
  Experiments,
  FaviconResolver,
  IntegrationProviderSettings,
  McpConnector,
  McpEventClient,
  McpOAuthBroker,
  McpOAuthDefaultClientSettings,
  MeetingCalendarService,
  MeetingService,
  MemoryProviderResolver,
  MessagingConnectionRuntime,
  MessagingDelivery,
  MessagingInstallations,
  PersonalCliHostCheck,
  PersonalCliProber,
  PersonalLinqInstallations,
  PhoneCallService,
  PiOAuthLogins,
  PlanLimitsReader,
  PluginMarketplace,
  PluginRepoFetcher,
  PluginTextReader,
  ProtectedBrowserLauncher,
  ProviderCatalogCache,
  PushTokenStore,
  RemoteConnectorDependencies,
  UserCloudAgents,
  UserDeviceGateway,
  verifyModelServesAgents,
  WorkActivities,
  ZaloChannel,
} from "@rakazo/adapters";
import { computerProviderRegistry, computerSignInClient } from "@rakazo/adapters";
import type { Auth } from "@rakazo/auth";
import type { LabFeature, ModelCredential, NavLink } from "@rakazo/contracts";
import type { RemoteAccessProvider } from "@rakazo/core";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import { cloudOperationsEnabled } from "./auth/enterprise/cloud-operations.js";
import type { BillingService } from "./billing/billing.js";
import type { CreditCode } from "./billing/credit-codes.js";
import { apiKeysRoutes } from "./bot-access/api-key-routes.js";
import type { VoiceDeps } from "./calls/voice.js";
import type { RemoteRegistryResult } from "./enterprise/remote-registry-client.js";
import type { AppEnv } from "./env.js";
import { meetingCalendarRoutes } from "./meetings/calendar/calendar-routes.js";
import type { createMeetingAnswers } from "./meetings/meeting-answers.js";
import { meetingRoutes } from "./meetings/meeting-routes.js";
import { phoneCallRoutes } from "./phone-calls/phone-call-routes.js";
import type { ProductUpdateProbe } from "./product-update.js";
import { accountRoutes } from "./routes/account.js";
import { availabilityRoutes } from "./routes/availability.js";
import { botAvatarRoutes } from "./routes/bot-avatars.js";
import { botsRoutes } from "./routes/bots.js";
import { browserSyncRoutes } from "./routes/browser-sync.js";
import { calendarRoutes } from "./routes/calendar.js";
import { capabilitiesRoutes } from "./routes/capabilities.js";
import { cloudAccountRoutes } from "./routes/cloud-accounts.js";
import { collectionsRoutes } from "./routes/collections.js";
import { computerRoutes } from "./routes/computers/computer.js";
import { computerProviderRoutes } from "./routes/computers/computer-provider.js";
import { remoteHostRoutes } from "./routes/computers/enterprise/remote-hosts.js";
import { connectionsRoutes } from "./routes/connections.js";
import { contentRoutes } from "./routes/content.js";
import { createRouterContext } from "./routes/context.js";
import { credentialProviderRoutes } from "./routes/credential-providers.js";
import { devicesRoutes } from "./routes/devices.js";
import { cloudOperationsRoutes } from "./routes/enterprise/cloud-operations.js";
import { mailRoutes } from "./routes/mail.js";
import { mcpRoutes } from "./routes/mcp.js";
import { memoryRoutes } from "./routes/memory.js";
import { messagingRoutes } from "./routes/messaging.js";
import { modelsRoutes } from "./routes/models.js";
import { onboardingRoutes } from "./routes/onboarding.js";
import { organizationsRoutes } from "./routes/organizations.js";
import { pagesRoutes } from "./routes/pages.js";
import { paymentWalletRoutes } from "./routes/payment-wallet.js";
import { pinsRoutes } from "./routes/pins.js";
import { routinesRoutes } from "./routes/routines.js";
import { spacesRoutes } from "./routes/spaces.js";
import { spendingLimitRoutes } from "./routes/spending-limit.js";
import { threadsRoutes } from "./routes/threads.js";
import type { createChatSuggestions } from "./threads/chat-suggestions.js";

export { botIntroPrompt } from "./bots/hidden-turns.prompt.js";
export { enqueueBotIntroRun } from "./routes/bots.js";
export { HEARTBEAT_MS, SESSION_RECHECK_MS } from "./routes/shared.js";

export interface RouterDeps {
  meetings?: MeetingService;
  /** Calls bots place to phone numbers; absent where telephony is not configured. */
  phoneCalls?: PhoneCallService;
  meetingCalendar?: MeetingCalendarService;
  appTriggers?: AppTriggerService;
  meetingAnswers?: ReturnType<typeof createMeetingAnswers>;
  chatSuggestions?: ReturnType<typeof createChatSuggestions>;
  pushTokens: PushTokenStore;
  /** Absent when the deployment cannot update a phone's live status card. */
  workActivities?: Pick<WorkActivities, "register" | "registerStarts" | "endSession">;
  /** Stops a call's ring on the owner's other devices once it is settled. */
  notifications?: NotificationProvider;
  analytics?: ProductAnalytics;
  experiments?: Experiments;
  cloudAgent?: CloudAgentConnection | null;
  userCloudAgents?: UserCloudAgents;
  /** The deployment's wallet provider; absent hides purchases. */
  paymentWallet?: PaymentWalletProvider | null;
  /** The computers people paired, never this server's own screen; absent when none can be. */
  userDevices?: Pick<UserDeviceGateway, "pairedSince">;
  browserEgressEnabled?: boolean;
  prisma: PrismaClient;
  /** Absent means this server has no remote access provider and will not invent one. */
  remoteAccess?: RemoteAccessProvider;
  /** Set only on the local app. A central server must not invent a computer. */
  localDeviceId?: string;
  /** Remembers which account the local process should keep present. */
  localPresence?: { note(accountId: string): void };
  /** Host calls the central registry. Absent on the registry itself. */
  remoteRegistry?: {
    present: (error?: boolean) => Promise<RemoteRegistryResult>;
    list: () => Promise<RemoteRegistryResult>;
    set: (enabled: boolean, confirmed: boolean) => Promise<RemoteRegistryResult>;
    recordMember?: (memberAccountId: string) => Promise<RemoteRegistryResult>;
    revokeMember?: (memberAccountId: string) => Promise<RemoteRegistryResult>;
  };
  /** Resolves an account's edition on central; absent on local desktop hosts. */
  accountEdition?: (userId: string) => Promise<"free" | "team" | null>;
  /** Starts or stops the host connector. A missing token stops it. */
  adoptConnector?: (token: string | undefined) => void;
  /** Central session asks for a one-time host entrance. Null when the computer is not ready. */
  issueRemoteEnter?: (input: {
    accountId: string;
    email: string;
    deviceId: string;
  }) => Promise<string | null>;
  events: ThreadEvents;
  realtime?: RealtimeFanout;
  auth: Auth;
  jobs: JobPublisher;
  pageRevisions?: Pick<ReturnType<typeof createPageRevisions>, "start" | "recipient">;
  sandbox: SandboxProvider;
  memory: MemoryStore;
  memoryProviders: MemoryProviderResolver;
  home: AgentHomeStore;
  secrets: SecretStore;
  /** Optional overrides for personal local CLI availability and model probing in tests. */
  personalCli?: {
    hostEligible?: PersonalCliHostCheck;
    probe?: PersonalCliProber;
  };
  /** The deployment's image and video provider, when one is configured. */
  mediaGeneration?: MediaGenerationProvider;
  organizationLoginBrowser?: {
    launch: ProtectedBrowserLauncher;
    encryption: EncryptedSecretStore;
  };
  oauthLogins: PiOAuthLogins<ModelCredential>;
  /** Live Codex catalog seam; defaults to the shared per-process cache. */
  codexCatalog?: CodexLiveCatalog;
  providerCatalog?: ProviderCatalogCache;
  /** Subscription allowance readings; defaults to the shared per-process cache. */
  planLimits?: PlanLimitsReader;
  /** HTTP transport for model connection checks and catalog probes. */
  modelConnectionFetch?: typeof fetch;
  /** One real request proving a newly keyed model can serve agents; absent skips it. */
  modelConnectionCheck?: typeof verifyModelServesAgents;
  /** Site icons for links; defaults to the per-process cache that fetches them. */
  favicons?: FaviconResolver;
  /** Detached refresh for an expired bearer, so the live catalog never refreshes inline. */
  refreshExpiredModelCredential?: (
    scope: { userId: string; spaceId: string },
    secretId: string,
    provider: string,
  ) => void;
  integrationSettings?: IntegrationProviderSettings;
  /** True for an origin this install serves. Used to send OAuth back to that host. */
  trustedOrigin?: (origin: string) => boolean;
  mcpOAuth?: McpOAuthBroker;
  /** The default OAuth clients `mcpOAuth` reads, which admins edit. */
  mcpOAuthDefaults?: McpOAuthDefaultClientSettings;
  /** Probes MCP server health; without it servers are never probed from here. */
  mcp?: Pick<McpConnector, "probe">;
  mcpEvents?: Pick<McpEventClient, "servers" | "types" | "validate">;
  connectors: ConnectorRegistry;
  remoteConnectors?: RemoteConnectorDependencies;
  pluginRepoFetcher?: PluginRepoFetcher;
  pluginMarketplace?: PluginMarketplace;
  pluginMarketplaceRead?: PluginTextReader;
  artifacts: ArtifactStore;
  dataDir: string;
  messagingInstallations?: MessagingInstallations;
  zalo?: ZaloChannel;
  deploymentMessagingSettings?: DeploymentMessagingSettings;
  personalLinq?: PersonalLinqInstallations;
  messagingWebhookOrigin?: string;
  /** Sends replies to the chat apps people message from; absent without one. */
  messagingDelivery?: MessagingDelivery;
  messaging?: {
    enabled: boolean;
    providers: string[];
    resolveProviders?: () => Promise<string[]>;
    addresses: Record<string, string>;
    resolveAddresses?: (signal?: AbortSignal) => Promise<Record<string, string>>;
    openSignup: boolean;
    /** The bot this server answers workspace channels as, without a workspace installation. */
    channelBot?: { botId: string; carries: (provider: string) => boolean };
  };
  /** Saved chat-app credentials. Absent when a test injects its own messaging surface. */
  messagingConfiguration?: Pick<MessagingConnectionRuntime, "list" | "set" | "remove">;
  /** Present only when the deployment bills; self-hosted installs leave it unset. */
  billing?: BillingService;
  /**
   * Safe server update service. Unset means status is read-only and apply is refused.
   * Request bodies never choose the repository or branch this probe uses.
   */
  productUpdate?: ProductUpdateProbe | null;
  email?: TransactionalEmailProvider;
  /** Sends mail from bots' own addresses; unset when this server has no bot email delivery. */
  botEmail?: TransactionalEmailProvider;
  onEmailError?: (error: unknown) => void;
  speechSummary?: VoiceDeps["speechSummary"];
  env: {
    botApi?: AppEnv["botApi"];
    /** Other web addresses this install is opened at, which app sign-in may return to. */
    extraAuthOrigins?: AppEnv["extraAuthOrigins"];
    deploymentVoice?: NonNullable<VoiceDeps["env"]>["deploymentVoice"];
    /** Domain of bots' email addresses; unset when this server receives no email. */
    inboundEmailDomain?: string;
    /** The public origin webhooks reach, when an ingress provider publishes one. */
    publishedInboundOrigin?: string;
    navLinks?: NavLink[];
    adminEmails?: string[];
    phoneVerificationDailyLimit?: number;
    creditCodes?: Map<string, CreditCode>;
    /** Labs features this deployment turns on for every account. */
    deploymentLabs?: LabFeature[];
    phoneCallsEnabled?: boolean;
    /** Desktop apps can get notifications while closed. */
    desktopPushEnabled?: boolean;
    phoneCallRingSeconds?: number;
    maxUploadSizeBytes?: number;
    maxAttachmentsPerMessage?: number;
    maxApiKeysPerAccount?: number;
    apiKeyRequestsPerMinute?: number;
    agentRuntime: string;
    teamChatJudgeProvider?: string;
    teamChatJudgeModel?: string;
    defaultProvider: string;
    defaultModel: string;
    deploymentModelConfigured?: boolean;
    deploymentModelHostCredentials?: boolean;
    webOrigin: string;
    remotePortalOrigin?: string;
    apiUrl?: string;
    privacyPolicyUrl?: string;
    screenProxySecret: string;
    /** Keys the hash that names an invited address in the security log, so it can't be guessed. */
    invitationRecipientKey: string;
    sandboxProvider: string;
    /** Why local Docker sandboxes fell back to none on this desktop install, if any. */
    sandboxFallbackReason?: AppEnv["sandboxFallbackReason"];
    /** True when this process holds a valid managed loopback host bridge. */
    nativeHostBridge?: boolean;
    remoteAccountSeats?: 1 | 2;
    remotePilotCap?: number;
    runningInCompose?: boolean;
    gitSha?: string;
    releaseCheckEnabled?: boolean;
    updaterUrl?: string;
    updaterToken?: string;
    integrationsCatalogUrl?: string;
    pluginShareCardsUrl?: string;
    mcpAllowPrivateEndpoint?: boolean;
    desktopHostChoiceEnabled?: boolean;
    computerSettingsEnabled?: boolean;
    browserSyncEnabled?: boolean;
    /** The apps this deployment registered with computer providers, so accounts sign in to them. */
    computerSignInClients?: ComputerSignInClient[];
    /** Derived key for sealing short-lived OAuth device-flow sessions across replicas. */
    deviceFlowKey?: string;
    /** Signs computer sign-in state, so only the person who started one can finish it. */
    computerSignInKey?: string;
    mcpStdioEnabled?: boolean;
    mcpStdioAllowedCommands?: string[];
  };
}

export function createRouter(deps: RouterDeps) {
  const ctx = createRouterContext(deps);
  const { os } = ctx;

  const { cloudOperations, ...router } = os.router({
    cloudOperations: cloudOperationsRoutes(ctx),
    ...accountRoutes(ctx),
    ...apiKeysRoutes(ctx),
    ...remoteHostRoutes(ctx),
    ...meetingRoutes(ctx),
    ...phoneCallRoutes(ctx),
    ...meetingCalendarRoutes(ctx),
    ...spacesRoutes(ctx),
    ...organizationsRoutes(ctx),
    ...modelsRoutes(ctx),
    ...botsRoutes(ctx),
    ...botAvatarRoutes(ctx),
    ...threadsRoutes(ctx),
    ...browserSyncRoutes(ctx),
    chatSuggestions: {
      get: ctx.authed.chatSuggestions.get.handler(
        ({ context, input }) =>
          deps.chatSuggestions?.get(context.actor, input, context.signal) ?? [],
      ),
      feedback: ctx.authed.chatSuggestions.feedback.handler(
        ({ context, input }) =>
          deps.chatSuggestions?.feedback(context.actor, input) ?? { disabled: false },
      ),
    },
    ...computerRoutes(ctx),
    ...computerProviderRoutes(ctx),
    ...cloudAccountRoutes(ctx),
    ...memoryRoutes(ctx),
    ...routinesRoutes(ctx),
    ...capabilitiesRoutes(ctx),
    ...mcpRoutes(ctx),
    ...onboardingRoutes(ctx),
    ...availabilityRoutes(ctx),
    ...devicesRoutes(ctx),
    ...connectionsRoutes(ctx),
    ...messagingRoutes(ctx),
    ...contentRoutes(ctx),
    ...pagesRoutes(ctx),
    ...pinsRoutes(ctx),
    ...collectionsRoutes(ctx),
    ...calendarRoutes(ctx),
    ...mailRoutes(ctx),
    ...paymentWalletRoutes(ctx),
    ...spendingLimitRoutes(ctx),
    ...credentialProviderRoutes(ctx),
  });
  return cloudOperationsEnabled(deps) ? { ...router, cloudOperations } : router;
}

/** What the procedures read from the deployment's settings. */
export function routerEnv(env: AppEnv): RouterDeps["env"] {
  return {
    inboundEmailDomain: env.inboundEmail?.domain,
    publishedInboundOrigin: env.publishedInboundOrigin,
    deploymentLabs: env.deploymentLabs,
    botApi: env.botApi,
    deploymentVoice: env.deploymentVoice,
    phoneCallsEnabled: env.phoneCallsEnabled,
    desktopPushEnabled: Boolean(env.apnsVoip),
    phoneCallRingSeconds: env.phoneCallRingSeconds,
    navLinks: env.navLinks,
    adminEmails: env.adminEmails,
    creditCodes: env.creditCodes,
    maxUploadSizeBytes: env.maxUploadSizeBytes,
    maxAttachmentsPerMessage: env.maxAttachmentsPerMessage,
    maxApiKeysPerAccount: env.maxApiKeysPerAccount,
    apiKeyRequestsPerMinute: env.apiKeyRequestsPerMinute,
    agentRuntime: env.agentRuntime,
    defaultProvider: env.defaultProvider,
    defaultModel: env.defaultModel,
    teamChatJudgeProvider: env.teamChatJudgeProvider,
    teamChatJudgeModel: env.teamChatJudgeModel,
    deploymentModelConfigured: env.deploymentModelConfigured,
    deploymentModelHostCredentials: env.deploymentModelHostCredentials,
    webOrigin: env.webOrigin,
    remotePortalOrigin:
      env.identityExchange?.kind === "local" ? env.identityExchange.centralOrigin : undefined,
    apiUrl: env.apiUrl,
    privacyPolicyUrl: env.privacyPolicyUrl,
    screenProxySecret: env.screenProxySecret,
    phoneVerificationDailyLimit: env.phoneVerificationLimits?.phoneVerificationDailyLimit,
    invitationRecipientKey: createHmac("sha256", env.authSecret)
      .update("organization-invitation-recipient")
      .digest("hex"),
    sandboxProvider: env.sandboxProvider,
    sandboxFallbackReason: env.sandboxFallbackReason,
    runningInCompose: env.runningInCompose,
    gitSha: env.gitSha,
    releaseCheckEnabled: env.releaseCheckEnabled,
    updaterUrl: env.updaterUrl,
    updaterToken: env.updaterToken,
    integrationsCatalogUrl: env.integrationsCatalogUrl,
    pluginShareCardsUrl: env.pluginShareCardsUrl,
    mcpAllowPrivateEndpoint: env.mcpAllowPrivateEndpoint,
    desktopHostChoiceEnabled: Boolean(env.desktopStackToken),
    computerSettingsEnabled: env.computerSettingsEnabled,
    browserSyncEnabled: env.browserSyncEnabled,
    computerSignInClients: computerProviderRegistry.flatMap(
      (provider) => computerSignInClient(provider.id, env.sandboxOptions) ?? [],
    ),
    computerSignInKey: createHmac("sha256", env.authSecret)
      .update("computer-sign-in-state")
      .digest("hex"),
    deviceFlowKey: createHmac("sha256", env.authSecret).update("mcp-device-flow").digest("hex"),
    mcpStdioEnabled: env.mcpStdioEnabled,
    mcpStdioAllowedCommands: env.mcpStdioAllowedCommands,
  };
}
