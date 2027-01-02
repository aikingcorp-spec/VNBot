import type { JobPublisher, SecretStore } from "@rakazo/adapter-kit";
import { SecretStoreUnavailableError } from "@rakazo/adapter-kit";
import type { InboundTarget, WebhookEvents } from "@rakazo/adapters";
import {
  deliverWebhookEvent,
  isPermanentDecryptFailure,
  matchesSecretRef,
  ownerChatThreadId,
  storedRoutineEvents,
} from "@rakazo/adapters";
import type { RoutineEmailSenders } from "@rakazo/contracts";
import type { RoutineEvent } from "@rakazo/core";
import { jsonEventField } from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import {
  accountDeactivated,
  isPrivateBot,
  JsonColumnMismatchError,
  reportJsonColumnOnce,
  SpaceDeletionInProgressError,
  spacePaused,
} from "@rakazo/db";
import type { Context } from "hono";
import { readBoundedBytes } from "../http/http-body.js";

export const WEBHOOK_MAX_BODY_BYTES = 64 * 1024;
export const WEBHOOK_SECRET_KIND = "webhook";

export { deliverWebhookEvent };

export type WebhookDeps = {
  prisma: PrismaClient;
  secrets: SecretStore;
  events: WebhookEvents;
  jobs: Pick<JobPublisher, "enqueue">;
};

type WebhookTarget = {
  bot: {
    id: string;
    spaceId: string;
    userId: string;
    webhookSecretId: string;
  };
  threadId: string;
  memberUserId: string | null;
  expected: string;
};

export function parseWebhookPayload(
  raw: string,
  contentType: string | undefined,
): Record<string, unknown> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  const looksJson =
    contentType?.includes("application/json") || trimmed.startsWith("{") || trimmed.startsWith("[");
  if (looksJson) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return { data: parsed };
    } catch {
      return { text: trimmed };
    }
  }
  return { text: trimmed };
}

/**
 * What a routine's words are looked for in: the delivery as sent and as read, so a phrase matches
 * however the sender escaped, spaced or form-encoded it.
 */
export function webhookMatchText(
  raw: string,
  payload: Record<string, unknown>,
  form?: URLSearchParams,
): string {
  const read = form
    ? [...form].map(([key, value]) => `${key}=${value}`).join("\n")
    : JSON.stringify(payload);
  return `${raw}\n${read}`;
}

/** A form-encoded body's fields; none for one `parseWebhookPayload` reads as JSON whatever its label. */
function formBody(raw: string, contentType: string | undefined): URLSearchParams | undefined {
  const trimmed = raw.trim();
  return contentType?.split(";")[0]?.trim().toLowerCase() === "application/x-www-form-urlencoded" &&
    !trimmed.startsWith("{") &&
    !trimmed.startsWith("[")
    ? new URLSearchParams(raw)
    : undefined;
}

/**
 * A webhook delivery as a routine's condition reads it: its text as `webhookMatchText` gives it,
 * and its fields as dotted paths into the body or as form keys.
 */
export function webhookRoutineEvent(
  raw: string,
  contentType: string | undefined,
  payload: Record<string, unknown>,
): RoutineEvent {
  const form = formBody(raw, contentType);
  return {
    get text() {
      return webhookMatchText(raw, payload, form);
    },
    field: (name) => {
      if (form) return form.has(name) ? form.getAll(name) : undefined;
      return jsonEventField(payload, name);
    },
  };
}

const WEBHOOK_SECRET_CACHE_MAX = 1_000;

type WebhookSecretCacheEntry = {
  secretId: string;
  ciphertext: string;
  plaintext: Promise<string | null>;
  expires: number;
};

/** Webhook secrets by bot id; the decrypt promise is shared so concurrent misses decrypt once. */
export type WebhookSecretCache = Map<string, WebhookSecretCacheEntry>;

const subscribedWebhookCaches = new WeakMap<SecretStore, WeakSet<WebhookSecretCache>>();
function subscribeWebhookCache(secrets: SecretStore, cache: WebhookSecretCache): void {
  let caches = subscribedWebhookCaches.get(secrets);
  if (!caches) {
    caches = new WeakSet();
    subscribedWebhookCaches.set(secrets, caches);
  }
  if (caches.has(cache)) return;
  caches.add(cache);
  secrets.onChange?.((ref) => {
    for (const [botId, entry] of cache)
      if (matchesSecretRef(ref, entry.ciphertext)) cache.delete(botId);
  });
}

function touchWebhookSecret(
  cache: WebhookSecretCache,
  botId: string,
  entry: WebhookSecretCacheEntry,
) {
  // Re-insert so the least recently delivered bot is evicted first.
  cache.delete(botId);
  cache.set(botId, entry);
  if (cache.size <= WEBHOOK_SECRET_CACHE_MAX) return;
  const oldest = cache.keys().next().value;
  if (oldest !== undefined) cache.delete(oldest);
}

function decryptWebhookSecret(
  secrets: WebhookDeps["secrets"],
  cache: WebhookSecretCache,
  botId: string,
  secret: { id: string; ciphertext: string },
): WebhookSecretCacheEntry {
  const entry: WebhookSecretCacheEntry = {
    secretId: secret.id,
    ciphertext: secret.ciphertext,
    plaintext: Promise.resolve(null),
    expires: Date.now() + 30_000,
  };
  entry.plaintext = secrets.load(secret.ciphertext, secret.id).catch((error: unknown) => {
    // Auth and malformed ciphertext stay unusable. Anything else can clear, so retry it.
    if (
      (error instanceof SecretStoreUnavailableError || !isPermanentDecryptFailure(error)) &&
      cache.get(botId) === entry
    )
      cache.delete(botId);
    if (error instanceof SecretStoreUnavailableError) throw error;
    return null;
  });
  return entry;
}

// One decrypt per bot; v2 scrypt runs off the event loop.
function loadWebhookSecret(
  secrets: WebhookDeps["secrets"],
  cache: WebhookSecretCache,
  botId: string,
  secret: { id: string; ciphertext: string },
): Promise<string | null> {
  subscribeWebhookCache(secrets, cache);
  const cached = cache.get(botId);
  const entry =
    cached?.secretId === secret.id &&
    cached.ciphertext === secret.ciphertext &&
    cached.expires > Date.now()
      ? cached
      : decryptWebhookSecret(secrets, cache, botId, secret);
  touchWebhookSecret(cache, botId, entry);
  return entry.plaintext;
}

export async function loadWebhookTarget(
  deps: Pick<WebhookDeps, "prisma" | "secrets">,
  cache: WebhookSecretCache,
  botId: string,
): Promise<WebhookTarget | null> {
  const bot = await deps.prisma.bot.findUnique({
    where: { id: botId, archivedAt: null },
    select: {
      id: true,
      spaceId: true,
      userId: true,
      webhookSecretId: true,
      conversationMode: true,
      thread: { select: { id: true } },
    },
  });

  // A deactivated owner's bot takes no deliveries; callers see the usual unauthorized reply.
  if (!bot?.thread || !bot.webhookSecretId || (await accountDeactivated(deps.prisma, bot.userId))) {
    cache.delete(botId);
    return null;
  }

  const secret = await deps.prisma.secret.findUnique({
    where: { id: bot.webhookSecretId },
    select: { id: true, ciphertext: true, kind: true, userId: true, spaceId: true },
  });
  if (
    !secret ||
    secret.kind !== WEBHOOK_SECRET_KIND ||
    secret.userId !== bot.userId ||
    secret.spaceId !== bot.spaceId
  ) {
    cache.delete(botId);
    return null;
  }

  const expected = await loadWebhookSecret(deps.secrets, cache, botId, secret);
  if (expected === null) return null;

  const current = await deps.prisma.bot.findUnique({
    where: { id: botId, archivedAt: null },
    select: { webhookSecretId: true },
  });
  // Rotation can commit during decrypt; the row read above may already be revoked.
  if (current?.webhookSecretId !== secret.id) {
    const cached = cache.get(botId);
    if (cached?.secretId === secret.id) cache.delete(botId);
    return null;
  }

  // On a bot that gives each member a private chat, the owner's events reach their own one.
  const threadId = await ownerChatThreadId(deps.prisma, { ...bot, thread: bot.thread });
  return {
    bot: {
      id: bot.id,
      spaceId: bot.spaceId,
      userId: bot.userId,
      webhookSecretId: bot.webhookSecretId,
    },
    threadId,
    memberUserId: isPrivateBot(bot) ? bot.userId : null,
    expected,
  };
}

/**
 * Answers an authenticated delivery. A Space being deleted takes none: the sender gets a 409, not
 * a server error, so the request is not reported as a failure.
 */
async function webhookDeliveryResponse(
  c: Context,
  delivery: ReturnType<typeof deliverWebhookEvent>,
): Promise<Response> {
  try {
    return c.json(await delivery);
  } catch (error) {
    if (error instanceof SpaceDeletionInProgressError)
      return c.json({ error: "Space deletion in progress" }, 409);
    throw error;
  }
}

/**
 * Shared ingress pipeline for bot webhooks: validates credential presence, enforces the body
 * size cap before target lookup, verifies authentication without revealing active bot ids, drops
 * deliveries for paused Spaces, loads active routines, and answers with standard delivery codes.
 */
export async function handleBotWebhookDelivery<Auth>(
  c: Context,
  deps: WebhookDeps,
  secretCache: WebhookSecretCache,
  options: {
    maxBodyBytes: number;
    routineKind: "webhook" | "git";
    hasCredentials: () => boolean;
    verify: (secret: string, raw: Uint8Array) => Auth | null;
    prepare: (
      raw: Uint8Array,
      candidates: Awaited<ReturnType<typeof findInboundRoutines>>,
      auth: Auth,
    ) => Parameters<typeof deliverWebhookEvent>[2] | null;
  },
): Promise<Response> {
  const unauthorized = () => c.json({ error: "Unauthorized" }, 401);

  if (!options.hasCredentials()) return unauthorized();

  // Reject oversized bodies before target lookup so size limits do not reveal active bots.
  // It runs before authentication, so it must not allocate from an unauthenticated length.
  const raw = await readBoundedBytes(c.req.raw, options.maxBodyBytes, undefined, {
    preallocateFromContentLength: false,
  });
  if (raw === null) {
    return c.json({ error: "Payload too large" }, 413);
  }

  const botId = c.req.param("botId");
  if (!botId) return unauthorized();

  let target: Awaited<ReturnType<typeof loadWebhookTarget>>;
  try {
    target = await loadWebhookTarget(deps, secretCache, botId);
  } catch (error) {
    if (error instanceof SecretStoreUnavailableError) {
      return c.json({ error: "Service unavailable" }, 503);
    }
    throw error;
  }
  // Same 401 for missing bot, missing secret, and a bad key or signature so bot ids are not enumerable.
  if (!target) return unauthorized();
  const auth = options.verify(target.expected, raw);
  if (auth === null) return unauthorized();

  // A paused Space drops deliveries: accepted, so the sender does not retry them later.
  if (await spacePaused(deps.prisma, target.bot.spaceId)) {
    return c.json({ ok: true, ignored: true });
  }

  const candidates = await findInboundRoutines(deps.prisma, target, { kind: options.routineKind });
  if (candidates.length === 0) {
    return c.json({
      ok: true,
      ignored: true,
      ...(options.routineKind === "webhook" ? { reason: "no_active_webhook_routine" } : {}),
    });
  }

  const delivery = options.prepare(raw, candidates, auth);
  if (!delivery) {
    return c.json({ ok: true, ignored: true });
  }

  return webhookDeliveryResponse(c, deliverWebhookEvent(deps, target, delivery));
}

/** A delivery acts as the target user, so only their routines may run with it. */
export async function findInboundRoutines(
  prisma: Pick<PrismaClient, "routine">,
  { bot, threadId }: InboundTarget,
  source:
    | { kind: "webhook" | "git" }
    | { kind: "chat"; provider: string }
    | { kind: "email"; senders: RoutineEmailSenders[] },
) {
  // Encrypted subscriptions expose only their kind. Check routing on the opened values.
  const rows = await prisma.routine.findMany({
    where: {
      subscriptions: { array_contains: [{ kind: source.kind }] },
      botId: bot.id,
      spaceId: bot.spaceId,
      ...inboundRoutineOwnerWhere(bot.userId, threadId),
      active: true,
    },
    select: {
      id: true,
      name: true,
      prompt: true,
      modelProvider: true,
      modelId: true,
      thinkingLevel: true,
      subscriptions: true,
      memberUserId: true,
    },
    orderBy: { updatedAt: "desc" },
  });
  if (source.kind !== "email" && source.kind !== "chat") return rows;
  return rows.filter((row) => {
    try {
      return storedRoutineEvents(row).some((sub) =>
        source.kind === "email"
          ? sub.kind === "email" && source.senders.includes(sub.senders)
          : sub.kind === "chat" && source.provider === sub.provider,
      );
    } catch (error) {
      if (!(error instanceof JsonColumnMismatchError)) throw error;
      reportJsonColumnOnce("Cannot read inbound routine subscriptions", error.row);
      return false;
    }
  });
}

function inboundRoutineOwnerWhere(userId: string, threadId: string): Prisma.RoutineWhereInput {
  return {
    userId,
    OR: [
      { memberUserId: null },
      {
        memberUserId: userId,
        bot: {
          conversationMode: "private",
          memberThreads: { some: { id: threadId, memberUserId: userId } },
        },
      },
    ],
  };
}
