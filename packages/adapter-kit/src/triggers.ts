import type { AdapterDescriptor } from "./types.js";

interface AppTriggerCapabilities {
  /** Whether this provider owns its own OAuth connection flow. */
  oauth: boolean;
  /** Whether upstream subscriptions expire and require periodic renewal. */
  renewable: boolean;
  /** App slugs this provider can deliver push triggers for. */
  apps: readonly string[];
}

export interface AppTriggerDescriptor {
  app: string;
  event: string;
  label: string;
  description?: string;
  fields?: readonly string[];
  configSchema?: Record<string, unknown>;
}

export interface AppTriggerSubscribeInput {
  accountId: string;
  externalAccountId: string;
  app: string;
  event: string;
  config?: Record<string, unknown>;
  credentials: Record<string, unknown>;
  webhookUrl: string;
}

export interface AppTriggerSubscriptionResult {
  externalId: string;
  cursor?: string;
  expiresAt?: Date;
}

export interface AppTriggerUnsubscribeInput {
  externalId: string;
  externalAccountId: string;
  app: string;
  event: string;
  credentials: Record<string, unknown>;
}

export interface AppTriggerRenewInput {
  externalId: string;
  externalAccountId: string;
  app: string;
  event: string;
  credentials: Record<string, unknown>;
  webhookUrl: string;
}

interface AppTriggerStoredAccount {
  accountId: string;
  spaceId: string;
  userId: string;
  externalAccountId: string;
  credentials: Record<string, unknown>;
  cursor: string | null;
  cursorAt?: Date;
  externalTriggerId?: string;
  configHash?: string;
  config?: Record<string, unknown> | null;
}

export interface NormalizedAppTriggerEvent {
  provider: string;
  app: string;
  event: string;
  accountId: string;
  spaceId: string;
  userId: string;
  idempotencyKey: string;
  /** Only configurations matched by the provider may receive this delivery. */
  configHashes?: readonly string[];
  fields: Record<string, string | number | boolean | readonly string[]>;
  payload: Record<string, unknown>;
  summaryText: string;
}

export interface AppTriggerWebhookBatch {
  events: NormalizedAppTriggerEvent[];
  /** Persist only after every event in this batch has been delivered. */
  cursorUpdates?: Array<{ accountId: string; cursor: string; cursorAt?: Date }>;
  review?: { accountId: string; from: Date; until: Date };
}

export type AppTriggerWebhookOutcome =
  | { kind: "unauthorized" }
  | { kind: "ignored" }
  | ({ kind: "events" } & AppTriggerWebhookBatch)
  | { kind: "batches"; batches: AsyncIterable<AppTriggerWebhookBatch> };

export interface AppTriggerOAuthExchangeResult {
  externalAccountId: string;
  label: string;
  credentials: Record<string, unknown>;
}

/**
 * Provider-neutral contract for external push event triggers.
 */
export interface AppTriggerProvider {
  describe(): AdapterDescriptor<AppTriggerCapabilities>;
  listTriggers(): readonly AppTriggerDescriptor[];
  /** Dynamic trigger catalog for providers that span many apps. */
  listTriggerTypes?(input: {
    app?: string;
    userId?: string;
  }): Promise<readonly AppTriggerDescriptor[]>;
  /** Full trigger metadata and config schema for one trigger slug. */
  getTriggerType?(slug: string): Promise<AppTriggerDescriptor | null>;
  subscribe(input: AppTriggerSubscribeInput): Promise<AppTriggerSubscriptionResult>;
  unsubscribe(input: AppTriggerUnsubscribeInput): Promise<void>;
  revokeGrant?(credentials: Record<string, unknown>, signal?: AbortSignal): Promise<void>;
  renew?(input: AppTriggerRenewInput): Promise<AppTriggerSubscriptionResult>;
  verifyAndParseWebhook(input: {
    rawBody: string;
    headers: Headers;
    loadAccounts(externalAccountId: string): Promise<AppTriggerStoredAccount[]>;
    reconnect?(accountId: string): Promise<void>;
    defer?(account: AppTriggerStoredAccount, headers: Record<string, string>): Promise<void>;
    saveCredentials?(accountId: string, credentials: Record<string, unknown>): Promise<void>;
  }): Promise<AppTriggerWebhookOutcome>;
  buildOAuthUrl?(input: { state: string; redirectUri: string }): string;
  exchangeOAuthCode?(input: {
    code: string;
    redirectUri: string;
    installationId?: string;
  }): Promise<AppTriggerOAuthExchangeResult>;
  listConnectedAccounts?(input: { spaceId?: string; userId: string }): Promise<
    Array<{
      app: string;
      externalAccountId: string;
      label: string;
      credentials?: Record<string, unknown>;
    }>
  >;
}
