import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type {
  AdapterContext,
  AppTriggerDescriptor,
  AppTriggerProvider,
  BackgroundJobPayloads,
  JobPublisher,
  NormalizedAppTriggerEvent,
} from "@rakazo/adapter-kit";
import type { AppTriggerRoutineSubscription } from "@rakazo/contracts";
import {
  AppTriggerConfigSchema,
  appTriggerConfigHash,
  appTriggerKey,
  RoutineSubscriptionsSchema,
} from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { Prisma, PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  assertLeaseHeld,
  assertSpaceNotPaused,
  LeaseHeldError,
  readJsonColumn,
  runAsSystem,
  runAsTenant,
  triggerAccountAccess,
  withLease,
} from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { z } from "zod";
import type { AppTriggerRegistry } from "../providers/triggers/configured.js";
import { EncryptedSecretStore } from "../secrets/secrets.js";

const OAUTH_STATE_TTL_MS = 15 * 60 * 1000;
const RENEW_BEFORE_MS = 24 * 60 * 60 * 1000;

type ExternalAccount = { provider: string; app: string; externalAccountId: string };

function grantLeaseKey({ provider, app, externalAccountId }: ExternalAccount) {
  const digest = createHash("sha256")
    .update(JSON.stringify([provider, app, externalAccountId]))
    .digest("hex");
  return `app-trigger-grant:${digest}`;
}

function secretContext(spaceId: string, userId: string): AdapterContext {
  return {
    operationId: `app-trigger:${spaceId}:${userId}`,
    traceId: `app-trigger:${spaceId}:${userId}`,
    spaceId,
    userId,
    signal: new AbortController().signal,
  };
}

function isGreaterCursor(next: string, current: string | null): boolean {
  if (!current) return true;
  if (/^\d+$/.test(next) && /^\d+$/.test(current)) {
    return BigInt(next) > BigInt(current);
  }
  return next !== current;
}

export class AppTriggerService {
  private readonly encryption: EncryptedSecretStore;
  private readonly oauthStateKey: Buffer;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly registry: AppTriggerRegistry,
    private readonly options: {
      encryptionKey: string;
      apiOrigin: string;
      events?: Pick<ThreadEvents, "publishSpaceChange">;
      now?: () => number;
    },
  ) {
    this.encryption = new EncryptedSecretStore(options.encryptionKey);
    this.oauthStateKey = createHmac("sha256", options.encryptionKey)
      .update("rakazo:app-trigger-oauth-state:v1")
      .digest();
  }

  private async changed(spaceId: string) {
    await bestEffort(
      "notify routine owners",
      this.options.events?.publishSpaceChange?.(spaceId, "routines"),
    );
  }

  private now(): number {
    return this.options.now ? this.options.now() : Date.now();
  }

  webhookUrl(providerId: string): string {
    return new URL(
      `/api/v1/triggers/webhook/${encodeURIComponent(providerId)}`,
      this.options.apiOrigin,
    ).toString();
  }

  oauthCallbackUrl(providerId: string): string {
    return new URL(
      `/api/v1/triggers/oauth/${encodeURIComponent(providerId)}/callback`,
      this.options.apiOrigin,
    ).toString();
  }

  listProviders() {
    return this.registry.list().map((provider) => ({
      ...provider.describe(),
      triggers: provider.listTriggers(),
    }));
  }

  getProvider(providerId: string): AppTriggerProvider | undefined {
    return this.registry.get(providerId);
  }

  /**
   * Discover static and dynamic trigger definitions for one provider/app or a single trigger slug.
   * Works identically across fixed-schema providers (Gmail, GitHub) and catalog providers
   * (Composio, Pipedream).
   */
  async discoverTriggers(
    actor: { spaceId: string; userId: string },
    input: { provider?: string; app?: string; event?: string },
  ): Promise<Array<AppTriggerDescriptor & { provider: string }>> {
    const appFilter = input.app?.trim().toLowerCase() || undefined;
    const eventFilter = input.event?.trim() || undefined;
    const providers = input.provider?.trim()
      ? [this.registry.get(input.provider.trim())].filter((p): p is AppTriggerProvider =>
          Boolean(p),
        )
      : this.registry.list();

    const results: Array<AppTriggerDescriptor & { provider: string }> = [];
    for (const provider of providers) {
      const providerId = provider.describe().id;
      if (eventFilter) {
        const staticMatch = provider
          .listTriggers()
          .find(
            (t) =>
              t.event.toLowerCase() === eventFilter.toLowerCase() &&
              (!appFilter || t.app.toLowerCase() === appFilter),
          );
        if (staticMatch) {
          results.push({ ...staticMatch, provider: providerId });
          continue;
        }
        if (provider.getTriggerType) {
          const dynamicMatch = await provider.getTriggerType(eventFilter);
          if (dynamicMatch && (!appFilter || dynamicMatch.app.toLowerCase() === appFilter)) {
            results.push({ ...dynamicMatch, provider: providerId });
          }
        }
        continue;
      }

      const seen = new Set<string>();
      for (const t of provider.listTriggers()) {
        if (appFilter && t.app.toLowerCase() !== appFilter) continue;
        seen.add(t.event);
        results.push({ ...t, provider: providerId });
      }
      if (provider.listTriggerTypes) {
        const dynamicList = await provider.listTriggerTypes({
          app: appFilter,
          userId: actor.userId,
        });
        for (const t of dynamicList ?? []) {
          if (appFilter && t.app.toLowerCase() !== appFilter) continue;
          if (seen.has(t.event)) continue;
          seen.add(t.event);
          results.push({ ...t, provider: providerId });
        }
      }
    }
    return results;
  }

  async listAccounts(
    actor: { spaceId: string; userId: string; botId?: string },
    onIncomplete?: () => void,
  ) {
    for (const provider of this.registry.list()) {
      if (!provider.listConnectedAccounts) continue;
      const providerId = provider.describe().id;
      const discovered = await bestEffort(
        `sync connected trigger accounts (${providerId})`,
        provider.listConnectedAccounts({ spaceId: actor.spaceId, userId: actor.userId }),
      );
      if (!discovered) {
        onIncomplete?.();
        continue;
      }
      for (const account of discovered) {
        await this.storeAccount(actor, { ...account, provider: providerId }, provider);
      }
    }
    const accounts = await this.prisma.externalTriggerAccount.findMany({
      where: { spaceId: actor.spaceId, userId: actor.userId },
      orderBy: [{ createdAt: "asc" }],
      select: {
        id: true,
        provider: true,
        app: true,
        externalAccountId: true,
        label: true,
        createdAt: true,
      },
    });
    const { botId } = actor;
    if (!botId || !accounts.length) return accounts;
    const allowed = await triggerAccountAccess(this.prisma, actor);
    return accounts.filter((account) => allowed(account, botId));
  }

  private signOAuthState(payload: {
    spaceId: string;
    userId: string;
    provider: string;
    exp: number;
  }): string {
    const encoded = Buffer.from(
      JSON.stringify({ ...payload, nonce: randomBytes(12).toString("base64url") }),
      "utf8",
    ).toString("base64url");
    const sig = createHmac("sha256", this.oauthStateKey).update(encoded).digest("base64url");
    return `${encoded}.${sig}`;
  }

  private verifyOAuthState(
    state: string,
  ): { spaceId: string; userId: string; provider: string; exp: number } | null {
    const parts = state.split(".");
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const [encoded, sig] = parts;
    const expected = createHmac("sha256", this.oauthStateKey).update(encoded).digest("base64url");
    const sigBuf = Buffer.from(sig, "utf8");
    const expBuf = Buffer.from(expected, "utf8");
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Record<
        string,
        unknown
      >;
      if (
        typeof parsed.spaceId !== "string" ||
        !parsed.spaceId ||
        typeof parsed.userId !== "string" ||
        !parsed.userId ||
        typeof parsed.provider !== "string" ||
        !parsed.provider ||
        typeof parsed.exp !== "number" ||
        parsed.exp < this.now()
      ) {
        return null;
      }
      return {
        spaceId: parsed.spaceId,
        userId: parsed.userId,
        provider: parsed.provider,
        exp: parsed.exp,
      };
    } catch {
      return null;
    }
  }

  async beginOAuth(
    actor: { spaceId: string; userId: string },
    input: { provider: string; redirectUri: string },
  ): Promise<{ authorizationUrl: string; state: string }> {
    const provider = this.registry.get(input.provider);
    if (!provider?.buildOAuthUrl) {
      throw new ClientError("NOT_FOUND", `Trigger provider "${input.provider}" is not available.`);
    }
    const state = this.signOAuthState({
      spaceId: actor.spaceId,
      userId: actor.userId,
      provider: input.provider,
      exp: this.now() + OAUTH_STATE_TTL_MS,
    });
    return {
      authorizationUrl: provider.buildOAuthUrl({ state, redirectUri: input.redirectUri }),
      state,
    };
  }

  async completeOAuth(
    actor: { spaceId: string; userId: string },
    input: {
      provider: string;
      state: string;
      code: string;
      redirectUri: string;
      installationId?: string;
    },
  ) {
    const provider = this.registry.get(input.provider);
    if (!provider?.exchangeOAuthCode) {
      throw new ClientError("NOT_FOUND", `Trigger provider "${input.provider}" is not available.`);
    }
    const verified = this.verifyOAuthState(input.state);
    if (
      !verified ||
      verified.spaceId !== actor.spaceId ||
      verified.userId !== actor.userId ||
      verified.provider !== input.provider
    ) {
      throw new ClientError("BAD_REQUEST", "Invalid or expired authorization state.");
    }
    const exchanged = await provider.exchangeOAuthCode({
      code: input.code,
      redirectUri: input.redirectUri,
      ...(input.installationId ? { installationId: input.installationId } : {}),
    });
    const app = provider.describe().capabilities.apps[0] ?? input.provider;
    const account = await this.storeAccount(
      actor,
      { ...exchanged, provider: input.provider, app },
      provider,
    );
    await this.prisma.externalTrigger.updateMany({
      where: { accountId: account.id, lastError: "reconnect" },
      data: { lastError: null },
    });
    await bestEffort(
      "restore app triggers after connection",
      this.reconcileForOwner(actor.spaceId, actor.userId),
    );
    await this.changed(actor.spaceId);
    return account;
  }

  private async storeAccount(
    actor: { spaceId: string; userId: string },
    account: ExternalAccount & { label: string; credentials?: Record<string, unknown> },
    provider: AppTriggerProvider,
  ) {
    const { label, credentials, ...externalAccount } = account;
    const identity = { spaceId: actor.spaceId, userId: actor.userId, ...externalAccount };
    const credentialsCiphertext = await this.sealCredentials(
      actor.spaceId,
      actor.userId,
      credentials ?? {},
    );
    const write = (client: Pick<PrismaClient, "externalTriggerAccount">) =>
      client.externalTriggerAccount.upsert({
        where: { spaceId_userId_provider_app_externalAccountId: identity },
        create: { ...identity, label, credentialsCiphertext },
        update: { label, credentialsCiphertext },
        select: {
          id: true,
          provider: true,
          app: true,
          externalAccountId: true,
          label: true,
        },
      });
    if (!provider.revokeGrant) return write(this.prisma);
    try {
      return await withLease(
        this.prisma,
        grantLeaseKey(externalAccount),
        { ttlMs: 30_000 },
        (lease) =>
          this.prisma.$transaction(async (tx) => {
            await assertLeaseHeld(tx, lease);
            return write(tx);
          }),
      );
    } catch (error) {
      if (error instanceof LeaseHeldError) {
        throw new ClientError("CONFLICT", "This trigger account is being updated. Try again.");
      }
      throw error;
    }
  }

  /**
   * Complete an OAuth callback initiated from a browser redirect where the chosen Space header is
   * absent. Resolves the initiating Space from the signed state and verifies Space membership.
   */
  async completeOAuthFromBrowser(
    userId: string,
    input: {
      provider: string;
      state: string;
      code: string;
      redirectUri: string;
      installationId?: string;
    },
  ) {
    const verified = this.verifyOAuthState(input.state);
    if (!verified || verified.userId !== userId || verified.provider !== input.provider) {
      throw new ClientError("BAD_REQUEST", "Invalid or expired authorization state.");
    }
    const membership = await runAsSystem("app trigger browser oauth membership", () =>
      this.prisma.spaceMember.findFirst({
        where: { spaceId: verified.spaceId, userId },
        select: { id: true },
      }),
    );
    if (!membership) {
      throw new ClientError("FORBIDDEN", "You no longer have access to this Space.");
    }
    const actor = { spaceId: verified.spaceId, userId };
    return runAsTenant(actor, async () => {
      // The request was admitted in the caller's default Space, not the one the state names.
      await assertSpaceNotPaused(this.prisma, actor.spaceId);
      return this.completeOAuth(actor, input);
    });
  }

  async disconnectAccount(actor: { spaceId: string; userId: string }, accountId: string) {
    const account = await this.prisma.externalTriggerAccount.findFirst({
      where: { id: accountId, spaceId: actor.spaceId, userId: actor.userId },
      include: { triggers: true },
    });
    if (!account) throw new ClientError("NOT_FOUND", "Connected trigger account not found.");
    for (const trigger of account.triggers) {
      await bestEffort(
        "stop watch for disconnected app trigger account",
        this.unsubscribeIfLastGlobal({ ...trigger, account }, account.credentialsCiphertext),
      );
    }
    const deleted = await this.prisma.externalTriggerAccount.delete({ where: { id: account.id } });
    await this.changed(actor.spaceId);
    await this.revokeUnusedGrants([deleted]);
  }

  /** The owner checked the app for messages missed up to `until`. A later gap still shows. */
  async markReviewed(
    actor: { spaceId: string; userId: string },
    { accountId, until }: { accountId: string; until: Date },
  ) {
    await this.prisma.externalTrigger.updateMany({
      where: {
        accountId,
        spaceId: actor.spaceId,
        userId: actor.userId,
        reviewUntil: { lte: until },
      },
      data: { reviewFrom: null, reviewUntil: null },
    });
    await this.changed(actor.spaceId);
  }

  /**
   * Reconcile upstream push subscriptions for one owner in a Space against their active routines.
   * Must be called outside any Prisma transaction (performs provider HTTP calls).
   */
  async reconcileForOwner(spaceId: string, userId: string): Promise<void> {
    const [routines, existingTriggers, accounts] = await Promise.all([
      this.prisma.routine.findMany({
        where: { spaceId, userId, active: true, bot: { archivedAt: null } },
        select: { botId: true, subscriptions: true },
      }),
      this.prisma.externalTrigger.findMany({
        where: { spaceId, userId },
        include: { account: true },
      }),
      this.prisma.externalTriggerAccount.findMany({
        where: { spaceId, userId },
      }),
    ]);

    const accountById = new Map(accounts.map((a) => [a.id, a]));
    const allowed =
      accounts.length && routines.length
        ? await triggerAccountAccess(this.prisma, { spaceId, userId })
        : undefined;
    const wanted = new Map<string, { sub: AppTriggerRoutineSubscription; configHash: string }>();
    for (const routine of routines) {
      const parsed = RoutineSubscriptionsSchema.safeParse(routine.subscriptions);
      if (!parsed.success) continue;
      for (const sub of parsed.data) {
        if (sub.kind !== "app") continue;
        const account = accountById.get(sub.accountId);
        if (!account || !allowed?.(account, routine.botId)) continue;
        const configHash = appTriggerConfigHash(sub.config);
        const key = appTriggerKey(sub);
        if (!wanted.has(key)) wanted.set(key, { sub, configHash });
      }
    }

    const existingByKey = new Map(existingTriggers.map((t) => [appTriggerKey(t), t]));
    let changed = false;
    // Subscribe newly needed triggers
    for (const [key, { sub, configHash }] of wanted) {
      const existing = existingByKey.get(key);
      if (existing?.status === "active" && existing.lastError !== "renewal") continue;
      const provider = this.registry.get(sub.provider);
      const account = accountById.get(sub.accountId);
      if (!provider || !account || account.provider !== sub.provider || account.app !== sub.app)
        continue;
      const identity = {
        spaceId,
        userId,
        provider: sub.provider,
        app: sub.app,
        event: sub.event,
        accountId: account.id,
        configHash,
      };
      const where = { spaceId_userId_provider_app_event_accountId_configHash: identity };
      const config = sub.config ? { config: sub.config as Prisma.InputJsonValue } : {};
      try {
        const credentials = await this.unsealCredentials(
          spaceId,
          userId,
          account.credentialsCiphertext,
        );
        const created = await provider.subscribe({
          accountId: account.id,
          externalAccountId: account.externalAccountId,
          app: sub.app,
          event: sub.event,
          config: sub.config,
          credentials,
          webhookUrl: this.webhookUrl(sub.provider),
        });
        const active = {
          ...config,
          externalId: created.externalId,
          expiresAt: created.expiresAt ?? null,
          status: "active",
          lastError: null,
        };
        await this.prisma.externalTrigger.upsert({
          where,
          create: { ...identity, ...active, cursor: created.cursor ?? null },
          // A renewed watch must not skip mail still waiting for delivery.
          update: {
            ...active,
            ...(!existing?.cursor && created.cursor ? { cursor: created.cursor } : {}),
          },
        });
        changed = true;
      } catch {
        getLogger().warn("app trigger subscription failed", { provider: sub.provider });
        if (!existing) {
          await bestEffort(
            "record unavailable app trigger",
            this.prisma.externalTrigger.upsert({
              where,
              create: {
                ...identity,
                ...config,
                externalId: "",
                status: "failed",
                lastError: "subscription",
              },
              update: {},
            }),
          );
          changed = true;
        }
      }
    }
    if (changed) await this.changed(spaceId);

    // Unsubscribe triggers no longer referenced by any active routine
    for (const [key, trigger] of existingByKey) {
      if (wanted.has(key)) continue;
      try {
        await this.unsubscribeIfLastGlobal(trigger, trigger.account.credentialsCiphertext);
        await this.prisma.externalTrigger.delete({ where: { id: trigger.id } });
      } catch {
        // Keep the row for the next cleanup pass if the upstream watch could not be stopped.
        getLogger().warn("app trigger cleanup failed", { provider: trigger.provider });
      }
    }
  }

  /**
   * Renew expiring upstream subscriptions (e.g. Gmail's 7-day watch). Run from the worker's
   * reconciliation leadership loop.
   */
  async renewExpiringTriggers(): Promise<number> {
    const cutoff = new Date(this.now() + RENEW_BEFORE_MS);
    let renewed = 0;
    let after = "";
    for (;;) {
      const expiring = await runAsSystem("app trigger renewal", () =>
        this.prisma.externalTrigger.findMany({
          where: { status: "active", id: { gt: after }, expiresAt: { not: null, lte: cutoff } },
          orderBy: { id: "asc" },
          include: { account: true },
          take: 100,
        }),
      );
      for (const trigger of expiring) {
        after = trigger.id;
        const provider = this.registry.get(trigger.provider);
        if (!provider?.renew) continue;
        try {
          const credentials = await this.unsealCredentials(
            trigger.spaceId,
            trigger.userId,
            trigger.account.credentialsCiphertext,
          );
          const result = await provider.renew({
            externalId: trigger.externalId,
            externalAccountId: trigger.account.externalAccountId,
            app: trigger.app,
            event: trigger.event,
            credentials,
            webhookUrl: this.webhookUrl(trigger.provider),
          });
          // Never overwrite `cursor` during renewal — a delayed push for a message that arrived
          // before renewal still needs to read history from the last delivered cursor.
          await runAsSystem("app trigger renewal update", () =>
            this.prisma.externalTrigger.update({
              where: { id: trigger.id },
              data: {
                expiresAt: result.expiresAt ?? trigger.expiresAt,
                lastError: null,
              },
            }),
          );
          if (trigger.lastError) await this.changed(trigger.spaceId);
          renewed += 1;
        } catch {
          getLogger().warn("app trigger renewal failed", { provider: trigger.provider });
          await bestEffort(
            "record app trigger renewal failure",
            runAsSystem("app trigger renewal failed", async () => {
              const result = await this.prisma.externalTrigger.updateMany({
                where: { id: trigger.id, expiresAt: trigger.expiresAt, lastError: null },
                data: { lastError: "renewal" },
              });
              if (result.count) await this.changed(trigger.spaceId);
            }),
          );
        }
      }
      if (expiring.length < 100) break;
    }
    return renewed;
  }

  async retryWebhook(
    { accountId, sealed }: BackgroundJobPayloads["routine.app-delivery"],
    deliver: (event: NormalizedAppTriggerEvent) => Promise<void>,
  ) {
    const account = await this.prisma.externalTriggerAccount.findUnique({
      where: { id: accountId },
      select: { provider: true },
    });
    if (!account) return;
    const raw = await this.encryption.load(sealed, { recordId: `app-delivery:${accountId}` });
    const request = z
      .object({ rawBody: z.string(), headers: z.record(z.string(), z.string()) })
      .parse(JSON.parse(raw));
    const result = await this.handleWebhook(
      account.provider,
      request.rawBody,
      new Headers(request.headers),
      deliver,
      { accountId },
    );
    if (result === "not_found" || result === "unauthorized")
      throw new Error("Could not verify app delivery");
  }

  /**
   * Verify and process an inbound provider webhook, invoking `deliver` for each normalized event
   * and advancing trigger cursors monotonically only after delivery completes.
   */
  async handleWebhook(
    providerId: string,
    rawBody: string,
    headers: Headers,
    deliver: (event: NormalizedAppTriggerEvent) => Promise<void>,
    options: { jobs?: Pick<JobPublisher, "enqueue">; accountId?: string } = {},
  ): Promise<"not_found" | "unauthorized" | "ignored" | "ok"> {
    const provider = this.registry.get(providerId);
    if (!provider) return "not_found";

    const outcome = await runAsSystem("app trigger webhook", () =>
      provider.verifyAndParseWebhook({
        rawBody,
        headers,
        loadAccounts: async (externalAccountId) => {
          const triggers = await this.prisma.externalTrigger.findMany({
            where: {
              provider: providerId,
              status: "active",
              account: { externalAccountId },
              ...(options.accountId ? { accountId: options.accountId } : {}),
            },
            include: { account: true },
          });
          return Promise.all(
            triggers.map(async (t) => ({
              accountId: t.accountId,
              spaceId: t.spaceId,
              userId: t.userId,
              externalAccountId: t.account.externalAccountId,
              credentials: await this.unsealCredentials(
                t.spaceId,
                t.userId,
                t.account.credentialsCiphertext,
              ),
              cursor: t.cursor,
              cursorAt: t.cursorAt ?? t.createdAt,
              externalTriggerId: t.externalId,
              configHash: t.configHash,
              config: readJsonColumn(
                AppTriggerConfigSchema.nullable(),
                t.config ?? null,
                { table: "external_triggers", column: "config", id: t.id },
                { fallback: null },
              ),
            })),
          );
        },
        reconnect: async (accountId) => {
          const rows = await this.prisma.externalTrigger.updateManyAndReturn({
            where: { accountId, provider: providerId, status: "active" },
            data: { lastError: "reconnect" },
            select: { spaceId: true },
          });
          if (rows[0]) await this.changed(rows[0].spaceId);
        },
        defer: options.jobs
          ? async (account, deliveryHeaders) => {
              const { accountId, spaceId, userId } = account;
              const recordId = `app-delivery:${accountId}`;
              const request = JSON.stringify({ rawBody, headers: deliveryHeaders });
              const sealed = await this.encryption.put(request, secretContext(spaceId, userId), {
                recordId,
              });
              await options.jobs?.enqueue({
                name: "routine.app-delivery",
                payload: { accountId, sealed: sealed.ciphertext },
                replaceKey: `${recordId}:${createHash("sha256").update(request).digest("hex")}`,
                keepExisting: true,
              });
            }
          : undefined,
        saveCredentials: async (accountId, credentials) => {
          const existing = await this.prisma.externalTriggerAccount.findUnique({
            where: { id: accountId },
            select: { spaceId: true, userId: true },
          });
          if (!existing) return;
          const ciphertext = await this.sealCredentials(
            existing.spaceId,
            existing.userId,
            credentials,
          );
          await this.prisma.externalTriggerAccount.update({
            where: { id: accountId },
            data: { credentialsCiphertext: ciphertext },
          });
        },
      }),
    );

    if (outcome.kind === "unauthorized") return "unauthorized";
    if (outcome.kind === "ignored") return "ignored";

    const batches = outcome.kind === "batches" ? outcome.batches : [outcome];
    for await (const batch of batches) {
      for (const event of batch.events) await deliver(event);
      if (batch.review) {
        const { accountId, from, until } = batch.review;
        await runAsSystem("record app history gap", async () => {
          const where = { provider: providerId, accountId, status: "active" };
          // Gaps nobody has checked yet join: overlapping notifications arrive in any order.
          await this.prisma.externalTrigger.updateMany({
            where: { ...where, OR: [{ reviewFrom: null }, { reviewFrom: { gt: from } }] },
            data: { reviewFrom: from },
          });
          const rows = await this.prisma.externalTrigger.updateManyAndReturn({
            where: { ...where, OR: [{ reviewUntil: null }, { reviewUntil: { lt: until } }] },
            data: { reviewUntil: until },
            select: { spaceId: true },
          });
          for (const row of rows) await this.changed(row.spaceId);
        });
      }
      if (!batch.cursorUpdates?.length) continue;
      await runAsSystem("app trigger cursor update", async () => {
        for (const update of batch.cursorUpdates ?? []) {
          const where = { provider: providerId, accountId: update.accountId, status: "active" };
          const rows = await this.prisma.externalTrigger.findMany({
            where,
            select: { id: true, cursor: true },
          });
          for (const row of rows) {
            let previous = row.cursor;
            while (isGreaterCursor(update.cursor, previous)) {
              const saved = await this.prisma.externalTrigger.updateMany({
                where: { ...where, id: row.id, cursor: previous },
                data: { cursor: update.cursor, cursorAt: update.cursorAt },
              });
              if (saved.count) break;
              const current = await this.prisma.externalTrigger.findFirst({
                where: { ...where, id: row.id },
                select: { cursor: true },
              });
              if (!current) break;
              previous = current.cursor;
            }
          }
        }
      });
    }
    return "ok";
  }

  /**
   * Recover any active app-triggered routines whose initial upstream subscribe failed transiently,
   * and stop watches whose last routine went with its bot.
   */
  async reconcileMissingTriggers(): Promise<void> {
    let space = "";
    let user = "";
    for (;;) {
      const owners = await runAsSystem(
        "app trigger missing scan",
        () =>
          this.prisma.$queryRaw<{ spaceId: string; userId: string }[]>`
          SELECT r."spaceId", r."userId" FROM routines r JOIN bots b ON b.id = r."botId"
          WHERE r.active AND b."archivedAt" IS NULL AND r.subscriptions @> '[{"kind":"app"}]'::jsonb
            AND (r."spaceId", r."userId") > (${space}, ${user})
          UNION
          SELECT "spaceId", "userId" FROM external_triggers
          WHERE ("spaceId", "userId") > (${space}, ${user})
          ORDER BY 1, 2 LIMIT 100`,
      );
      for (const owner of owners) {
        await bestEffort(
          "reconcile app triggers for owner",
          runAsSystem("app trigger reconcile", () =>
            this.reconcileForOwner(owner.spaceId, owner.userId),
          ),
        );
        space = owner.spaceId;
        user = owner.userId;
      }
      if (owners.length < 100) break;
    }
  }

  /**
   * Unsubscribe upstream triggers before deleting a user account, Space, or Space membership so
   * ON DELETE CASCADE does not leave orphaned upstream watches.
   */
  async disconnectTriggersForScope(scope: { spaceId?: string; userId?: string }): Promise<void> {
    if (!scope.spaceId && !scope.userId) return;
    await runAsSystem("app trigger teardown", async () => {
      const where = {
        ...(scope.spaceId ? { spaceId: scope.spaceId } : {}),
        ...(scope.userId ? { userId: scope.userId } : {}),
      };
      const [triggers, accounts] = await Promise.all([
        this.prisma.externalTrigger.findMany({ where, include: { account: true } }),
        this.prisma.externalTriggerAccount.findMany({ where, orderBy: { updatedAt: "desc" } }),
      ]);
      const excludeIds = triggers.map((t) => t.id);
      const stoppedExternalIds = new Set<string>();
      for (const trigger of triggers) {
        const key = `${trigger.provider}:${trigger.app}:${trigger.event}:${trigger.externalId}`;
        if (!stoppedExternalIds.has(key)) {
          await bestEffort(
            "stop watch for removed app trigger account",
            this.unsubscribeIfLastGlobal(
              trigger,
              trigger.account.credentialsCiphertext,
              excludeIds,
            ),
          );
          stoppedExternalIds.add(key);
        }
      }
      await this.prisma.externalTriggerAccount.deleteMany({
        where: { id: { in: accounts.map(({ id }) => id) } },
      });
      await this.revokeUnusedGrants(accounts);
    });
  }

  private async revokeUnusedGrants(
    accounts: ReadonlyArray<{
      spaceId: string;
      userId: string;
      provider: string;
      app: string;
      externalAccountId: string;
      credentialsCiphertext: string;
    }>,
  ): Promise<void> {
    const checked = new Set<string>();
    for (const account of accounts) {
      const provider = this.registry.get(account.provider);
      if (!provider?.revokeGrant) continue;
      const where = {
        provider: account.provider,
        app: account.app,
        externalAccountId: account.externalAccountId,
      };
      const key = grantLeaseKey(where);
      if (checked.has(key)) continue;
      checked.add(key);
      await bestEffort(
        "revoke unused app trigger grant",
        runAsSystem("app trigger grant refcount", async () => {
          const credentials = await this.unsealCredentials(
            account.spaceId,
            account.userId,
            account.credentialsCiphertext,
          );
          await withLease(this.prisma, key, { ttlMs: 30_000 }, async ({ signal }) => {
            if (await this.prisma.externalTriggerAccount.count({ where })) return;
            signal.throwIfAborted();
            await provider.revokeGrant?.(credentials, signal);
          });
        }),
      );
    }
  }

  private async unsubscribeIfLastGlobal(
    trigger: {
      id: string;
      spaceId: string;
      userId: string;
      provider: string;
      app: string;
      event: string;
      externalId: string;
      account: { externalAccountId: string };
    },
    credentialsCiphertext: string,
    excludeIds: readonly string[] = [trigger.id],
  ): Promise<void> {
    if (!trigger.externalId) return;
    const provider = this.registry.get(trigger.provider);
    if (!provider) return;
    // Only stop the upstream watch (e.g. Gmail's mailbox-global watch) when no other Space/user
    // outside the current teardown scope still holds an active trigger for the same externalId.
    const otherActive = await runAsSystem("app trigger refcount", () =>
      this.prisma.externalTrigger.count({
        where: {
          provider: trigger.provider,
          app: trigger.app,
          event: trigger.event,
          externalId: trigger.externalId,
          status: "active",
          id: { notIn: [...excludeIds] },
        },
      }),
    );
    if (otherActive > 0) return;
    const credentials = await this.unsealCredentials(
      trigger.spaceId,
      trigger.userId,
      credentialsCiphertext,
    );
    await provider.unsubscribe({
      externalId: trigger.externalId,
      externalAccountId: trigger.account.externalAccountId,
      app: trigger.app,
      event: trigger.event,
      credentials,
    });
  }

  private async sealCredentials(
    spaceId: string,
    userId: string,
    credentials: Record<string, unknown>,
  ): Promise<string> {
    const sealed = await this.encryption.put(
      JSON.stringify(credentials),
      secretContext(spaceId, userId),
      { recordId: `app-trigger:${spaceId}:${userId}` },
    );
    return sealed.ciphertext;
  }

  private async unsealCredentials(
    spaceId: string,
    userId: string,
    ciphertext: string,
  ): Promise<Record<string, unknown>> {
    const raw = await this.encryption.load(ciphertext, {
      recordId: `app-trigger:${spaceId}:${userId}`,
      signal: secretContext(spaceId, userId).signal,
    });
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Stored trigger credentials are invalid.");
    }
    return parsed as Record<string, unknown>;
  }
}
