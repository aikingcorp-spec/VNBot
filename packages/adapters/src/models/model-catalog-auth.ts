import type { SecretStore } from "@rakazo/adapter-kit";
import { SecretStoreUnavailableError } from "@rakazo/adapter-kit";
import type { Actor, ModelSettings } from "@rakazo/contracts";
import { canonicalPiProviderId, usableModelId } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { chooseModelCredential, memberModelCredits, personalModelIn } from "@rakazo/db";
import { approvedModelCreditOffering, modelCreditOfferings } from "../model-credits/offerings.js";
import { availableModelCreditOfferings } from "../model-credits/routing.js";
import type { ModelCredentialAuthKind } from "../runtime/pi/models/pi-catalog-availability.js";
import {
  catalogModelAvailableForAuth,
  listAvailablePiCatalog,
  modelCredentialAuthKindFromPlaintext,
  UNAVAILABLE_MODEL_FOR_AUTH_MESSAGE,
} from "../runtime/pi/models/pi-catalog-availability.js";
import type {
  CodexCatalogConnection,
  CodexLiveCatalog,
  CodexLiveReadOptions,
} from "../runtime/pi/models/pi-codex-catalog.js";
import {
  codexLiveAvailability,
  codexLiveListsModel,
} from "../runtime/pi/models/pi-codex-catalog.js";
import type { CatalogReads } from "../runtime/pi/models/pi-live-catalog.js";
import {
  liveCatalogEntry,
  providerLiveListsModel,
  readOnce,
} from "../runtime/pi/models/pi-live-catalog.js";
import type { PiCatalogEntry } from "../runtime/pi/models/pi-models.js";
import {
  creditsCanPriceModel,
  listPiCatalog,
  offeredCatalog,
  scriptedCatalogEntry,
} from "../runtime/pi/models/pi-models.js";
import { CHATGPT_OAUTH_PROVIDER } from "../runtime/pi/models/pi-oauth.js";
import { resolveDeploymentModel } from "./deployment-model.js";
import { readModelCredential } from "./model-credential-read.js";
import { loadModelDetails } from "./model-display.js";
import { modelProviderAllowed, modelProviderAllowlist } from "./model-provider-allowlist.js";
import { modelProviderDefinition } from "./model-provider-registry.js";
import type { StoredModelSecret } from "./model-secret.js";
import { parseModelSecret } from "./model-secret.js";

export function isCatalogModelChoice(provider: string, modelId: string) {
  return [...listPiCatalog(), scriptedCatalogEntry].some(
    (item) => item.provider === canonicalPiProviderId(provider) && item.id === modelId,
  );
}

export async function credentialLiveListsModel(
  prisma: PrismaClient,
  secrets: Pick<SecretStore, "load">,
  userId: string,
  secretId: string,
  provider: string,
  modelId: string,
  codex?: CodexLiveCatalog,
  reads?: CatalogReads,
): Promise<boolean> {
  if (
    await providerLiveListsModel(
      prisma,
      secrets,
      userId,
      secretId,
      provider,
      modelId,
      undefined,
      reads,
    )
  )
    return true;
  if (provider !== "openai-codex" || !codex || !liveCatalogEntry(provider, modelId)) return false;
  const secret = await loadModelSecret(prisma, secrets, userId, secretId, reads);
  return secret ? codexLiveListsModel(codex, userId, secret, modelId) : false;
}

/**
 * Whether this connection can run the model: a bundled model its sign-in or key can call,
 * or one its own live catalog lists. Two accounts of one provider can differ here.
 */
export async function connectionServesModel(
  deps: {
    prisma: PrismaClient;
    secretStore: Pick<SecretStore, "load">;
    codexCatalog?: CodexLiveCatalog;
    reads?: CatalogReads;
    mode?: "display" | "runnable";
  },
  userId: string,
  credential: { secretId: string },
  provider: string,
  modelId: string,
): Promise<boolean> {
  const bundled = isCatalogModelChoice(provider, modelId);
  if (bundled && !modelAuthIsRestricted(provider, modelId)) return true;
  // Models no live catalog lists, such as decision models, are not tied to an account.
  if (!bundled && !liveCatalogEntry(provider, modelId)) return true;
  if (deps.mode === "display" && provider === CHATGPT_OAUTH_PROVIDER) {
    const { secretId } = credential;
    const details = await readOnce(
      deps.reads,
      `catalog-details:${userId}:${secretId}`,
      async () => {
        const row = await deps.prisma.secret.findFirst({
          where: { id: secretId, userId, spaceId: null },
          select: { id: true, ciphertext: true, modelDisplay: true },
        });
        return row && loadModelDetails(deps.prisma, deps.secretStore, userId, row, "catalog");
      },
    );
    if (bundled && (!details || catalogModelAvailableForAuth(provider, modelId, details.kind)))
      return true;
    // Only a subscription can add models from its live account catalog.
    return (
      details?.kind === "oauth" && codexLiveListsModel(deps.codexCatalog, userId, details, modelId)
    );
  }
  if (bundled) {
    return !(await validateStoredModelAuth(
      deps.prisma,
      deps.secretStore,
      userId,
      credential.secretId,
      provider,
      modelId,
      deps.codexCatalog,
      undefined,
      deps.reads,
    ));
  }
  return credentialLiveListsModel(
    deps.prisma,
    deps.secretStore,
    userId,
    credential.secretId,
    provider,
    modelId,
    deps.codexCatalog,
    deps.reads,
  );
}

export function defaultCatalogModelId(
  provider: string,
  credentialPlaintext?: string,
): string | null {
  const authKind = credentialPlaintext
    ? modelCredentialAuthKindFromPlaintext(credentialPlaintext)
    : "disconnected";
  const authByProvider: Partial<Record<string, ModelCredentialAuthKind>> =
    authKind === "disconnected" ? {} : { [provider]: authKind };
  const entries = offeredCatalog(listAvailablePiCatalog(authByProvider)).filter(
    (item) => item.provider === canonicalPiProviderId(provider),
  );
  return usableModelId((entries.find((item) => item.recommended) ?? entries[0])?.id);
}

/**
 * The model and effort a new subscription sign-in saves. Connect forms preselect the key
 * default, so that untouched choice becomes the plan's default; another picked model stays.
 */
export function subscriptionSignInChoice(
  provider: string,
  modelId: string | undefined,
  thinkingLevel: string | null | undefined,
): { modelId: string | undefined; thinkingLevel: string | null | undefined } {
  const definition = modelProviderDefinition(canonicalPiProviderId(provider));
  const preset = definition?.subscriptionModel;
  const untouched = !modelId || modelId === definition?.recommendedModel || modelId === preset?.id;
  if (!preset || !untouched) return { modelId, thinkingLevel };
  return { modelId: preset.id, thinkingLevel: thinkingLevel || preset.thinkingLevel };
}

/** A run pinned to a provider the user has no connection for. */
export const PINNED_PROVIDER_NOT_CONNECTED = "Connect that model provider first";
export const UNKNOWN_PROVIDER_MODEL = "Unknown model for that provider";

export class UnavailableModelForAuthError extends Error {
  constructor(message = UNAVAILABLE_MODEL_FOR_AUTH_MESSAGE) {
    super(message);
    this.name = "UnavailableModelForAuthError";
  }
}

/** A saved model connection's secret was removed after it was chosen. */
export class ModelConnectionGoneError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelConnectionGoneError";
  }
}

export type SpaceCatalogAuth = {
  codexConnections?: CodexCatalogConnection[];
  managedProvider?: string;
  managedProviders?: string[];
  byProvider: Partial<Record<string, ModelCredentialAuthKind>>;
  /** Model-specific kinds. `"disconnected"` blocks the provider fallback. */
  byModel: Partial<
    Record<string, Partial<Record<string, ModelCredentialAuthKind | "disconnected">>>
  >;
  /**
   * Secret id of the credential governing each provider/model slot, so
   * per-account lookups (like the live Codex catalog) stay keyed to the
   * credential that would actually serve the model.
   */
  secretIdByProvider: Partial<Record<string, string>>;
  secretIdByModel: Partial<Record<string, Partial<Record<string, string>>>>;
  /** Each read connection's per-model settings, so the catalog need not decrypt it again. */
  modelSettingsBySecretId?: Partial<Record<string, Record<string, ModelSettings>>>;
};

/** Whether this space would run the model on VNBot credits rather than a member's own connection. */
export function runsOnHostedCredits(
  auth: SpaceCatalogAuth,
  entry: { provider: string; id: string },
): boolean {
  return (
    (entry.provider === auth.managedProvider ||
      auth.managedProviders?.includes(entry.provider) === true) &&
    !auth.secretIdByModel[entry.provider]?.[entry.id] &&
    !auth.secretIdByProvider[entry.provider]
  );
}

/** Credits refuse a model they cannot price; the member's own connection still runs it. */
export function spaceCanRunCatalogModel(
  auth: SpaceCatalogAuth,
  entry: { provider: string; id: string },
): boolean {
  return !runsOnHostedCredits(auth, entry) || creditsCanPriceModel(entry);
}

/**
 * Auth kinds for the credentials `chooseModelCredential` would select in this space.
 * Each catalog model uses the preference that owns that model id, then the provider
 * preference, then the newest account credential. Only the display catalog may use saved
 * settings without verifying that the selected credential still loads.
 */
export async function modelCredentialAuthKindsForSpace(
  prisma: PrismaClient,
  secretStore: Pick<SecretStore, "load">,
  scope: Pick<Actor, "userId" | "spaceId">,
  hostedProvider?: string,
  mode: "display" | "runnable" = "runnable",
  includePersonalConnections = false,
): Promise<SpaceCatalogAuth> {
  const allowlist = modelProviderAllowlist();
  const providers =
    modelCreditOfferings()?.offerings.map((entry) => entry.provider) ??
    (hostedProvider ? [hostedProvider] : []);
  const managedProviders = hostedProvider
    ? (
        await Promise.all(
          [...new Set(providers)].map(async (provider) =>
            (await hasHostedModelCredits(prisma, scope, provider)) ? provider : null,
          ),
        )
      ).filter(
        (provider): provider is string =>
          provider !== null && modelProviderAllowed(allowlist, provider),
      )
    : [];
  const hosted = hostedProvider && managedProviders.includes(hostedProvider);
  // Start with connections so a concurrent detach can only leave an empty list of preferences.
  const accountRows = await prisma.userModelCredential.findMany({
    where: personalModelIn(scope),
    select: {
      id: true,
      provider: true,
      secretId: true,
      updatedAt: true,
      createdAt: true,
      userPreferences: {
        select: { modelId: true, thinkingLevel: true, updatedAt: true },
      },
    },
  });
  // Filter refused providers before loading secrets for catalog choices.
  const rows =
    allowlist === null
      ? accountRows
      : accountRows.filter((row) => modelProviderAllowed(allowlist, row.provider));
  const credentials = rows.map(({ userPreferences, ...credential }) => credential);
  const preferences = rows.flatMap(({ userPreferences, ...credential }) =>
    userPreferences.map((preference) => ({ ...preference, credential })),
  );
  const connectedProviders = new Set(
    credentials.map((credential) => canonicalPiProviderId(credential.provider)),
  );
  const selections: Array<{
    provider: string;
    modelId: string;
    secretId: string;
    modelSpecific: boolean;
  }> = [];
  const slots = [
    ...listPiCatalog(),
    ...preferences.flatMap((preference) =>
      preference.modelId
        ? [
            {
              provider: canonicalPiProviderId(preference.credential.provider),
              id: preference.modelId,
            },
          ]
        : [],
    ),
  ];
  for (const entry of slots) {
    if (!connectedProviders.has(entry.provider)) continue;
    const choice = chooseModelCredential({
      provider: entry.provider,
      modelId: entry.id,
      preferences,
      credentials,
    });
    if (!choice) continue;
    const secretId =
      choice.source === "preference"
        ? choice.preference.credential.secretId
        : choice.credential.secretId;
    const requestedModelId = usableModelId(entry.id);
    selections.push({
      provider: entry.provider,
      modelId: entry.id,
      secretId,
      modelSpecific:
        choice.source === "preference" &&
        requestedModelId !== null &&
        choice.preference.modelId === requestedModelId,
    });
  }
  const empty: SpaceCatalogAuth = {
    managedProvider: hosted ? hostedProvider : undefined,
    ...(modelCreditOfferings() ? { managedProviders } : {}),
    byProvider: {},
    byModel: {},
    secretIdByProvider: {},
    secretIdByModel: {},
    modelSettingsBySecretId: {},
  };
  for (const provider of managedProviders) empty.byProvider[provider] = "api_key";
  if (selections.length === 0) return empty;

  const personal = includePersonalConnections
    ? credentials.filter(
        (row) => row.id && canonicalPiProviderId(row.provider) === CHATGPT_OAUTH_PROVIDER,
      )
    : [];
  const ids = new Set(selections.map((selection) => selection.secretId));
  if (personal.length > 1) for (const row of personal) ids.add(row.secretId);
  const secrets = await prisma.secret.findMany({
    where: {
      id: { in: [...ids] },
      userId: scope.userId,
      spaceId: null,
    },
    select: { id: true, ciphertext: true, modelDisplay: true },
  });
  const byId = new Map(secrets.map((secret) => [secret.id, secret]));
  // Every catalog model of a provider shares one secret; load each once per operation.
  const kindBySecretId = new Map<string, Promise<ModelCredentialAuthKind | undefined>>();
  const lookupKind = async (secretId: string): Promise<ModelCredentialAuthKind | undefined> => {
    const row = byId.get(secretId);
    if (!row?.ciphertext) return undefined;
    const details = await loadModelDetails(
      prisma,
      secretStore,
      scope.userId,
      row,
      mode === "display" ? "catalog" : "selection",
    );
    if (details?.models) empty.modelSettingsBySecretId![secretId] = details.models;
    return details?.kind;
  };
  const readKind = (secretId: string): Promise<ModelCredentialAuthKind | undefined> => {
    if (!kindBySecretId.has(secretId)) kindBySecretId.set(secretId, lookupKind(secretId));
    return kindBySecretId.get(secretId)!;
  };

  const auth = empty;
  if (personal.length > 1) {
    auth.codexConnections = [];
    for (const { id, secretId } of personal) {
      const kind = await readKind(secretId);
      if (kind) auth.codexConnections.push({ id, secretId, kind });
    }
  }
  for (const selection of selections) {
    const kind = await readKind(selection.secretId);
    if (selection.modelSpecific) {
      const models = auth.byModel[selection.provider] ?? {};
      models[selection.modelId] = kind ?? "disconnected";
      auth.byModel[selection.provider] = models;
      const secrets = auth.secretIdByModel[selection.provider] ?? {};
      secrets[selection.modelId] = selection.secretId;
      auth.secretIdByModel[selection.provider] = secrets;
      continue;
    }
    if (kind) auth.byProvider[selection.provider] = kind;
    auth.secretIdByProvider[selection.provider] = selection.secretId;
  }
  if (hosted && hostedProvider && !auth.byProvider[hostedProvider])
    auth.byProvider[hostedProvider] = "api_key";
  return auth;
}

export function validateModelAuthAvailability(
  provider: string,
  modelId: string,
  credentialPlaintext?: string,
): string | undefined {
  if (!credentialPlaintext) return undefined;
  const parsed = parseModelSecret(credentialPlaintext);
  if (parsed.kind === "cli") {
    const requested = usableModelId(modelId);
    if (!requested || !(parsed.enabledModelIds ?? []).includes(requested)) {
      return "Choose a model offered by this local CLI connection.";
    }
    return undefined;
  }
  const authKind = modelCredentialAuthKindFromPlaintext(credentialPlaintext);
  const catalogEntry = listPiCatalog().find(
    (item) => item.provider === canonicalPiProviderId(provider) && item.id === modelId,
  );
  if (!catalogModelAvailableForAuth(provider, modelId, authKind, catalogEntry?.auth)) {
    return UNAVAILABLE_MODEL_FOR_AUTH_MESSAGE;
  }
  return undefined;
}

function modelAuthIsRestricted(provider: string, modelId: string): boolean {
  const entry = listPiCatalog().find(
    (item) => item.provider === canonicalPiProviderId(provider) && item.id === modelId,
  );
  if (!entry) return false;
  return (["oauth", "api_key", "openai_compatible", "disconnected"] as const).some(
    (kind) => !catalogModelAvailableForAuth(provider, modelId, kind, entry.auth),
  );
}

/**
 * Ready credential to save as the space default.
 * The first ready credential in `orderedIds` wins, unless it already stores an
 * auth-restricted model and another ready credential can take the new default.
 */
export function selectDefaultCredentialId(input: {
  provider: string;
  modelId: string;
  orderedIds: readonly string[];
  readyIds: readonly string[];
  savedModelId: (credentialId: string) => string | null | undefined;
}): string | undefined {
  const ready = new Set(input.readyIds);
  const preferred = input.orderedIds.find((id) => ready.has(id));
  if (!preferred) return undefined;
  const saved = usableModelId(input.savedModelId(preferred));
  const requested = usableModelId(input.modelId);
  if (!saved || saved === requested) return preferred;
  const alternate = input.orderedIds.find((id) => id !== preferred && ready.has(id));
  if (!alternate || !modelAuthIsRestricted(input.provider, saved)) return preferred;
  return alternate;
}

export type StoredModelAuthRead =
  | { status: "ready" }
  | { status: "unreadable" }
  | { status: "rejected"; message: string };

export type LoadedModelSecret =
  | { status: "missing" }
  | { status: "unreadable"; ciphertext: string }
  | { status: "loaded"; ciphertext: string; plaintext: string };

/**
 * Read a user's account-wide model secret. A missing row or an undecryptable ciphertext is
 * reported, not thrown; a store outage (`SecretStoreUnavailableError`) propagates. With
 * `reads`, one request reads and decrypts each secret once.
 */
export function loadStoredModelSecret(
  prisma: Pick<PrismaClient, "secret">,
  secretStore: Pick<SecretStore, "load">,
  userId: string,
  secretId: string,
  reads?: CatalogReads,
): Promise<LoadedModelSecret> {
  return readOnce<LoadedModelSecret>(reads, `model-secret:${userId}:${secretId}`, async () => {
    const secret = await readOnce(reads, `secret:${userId}:${secretId}`, () =>
      prisma.secret.findFirst({
        where: { id: secretId, userId, spaceId: null },
        select: { id: true, ciphertext: true },
      }),
    );
    if (!secret) return { status: "missing" };
    try {
      const plaintext = await readModelCredential(
        secretStore,
        secret.ciphertext,
        secret.id,
        "selection",
      );
      return { status: "loaded", ciphertext: secret.ciphertext, plaintext };
    } catch (error) {
      if (error instanceof SecretStoreUnavailableError) throw error;
      return { status: "unreadable", ciphertext: secret.ciphertext };
    }
  });
}

/**
 * Listed-only models as the settings saved on the connection that serves each describe them.
 * Bundled models keep the catalog's answer, and an account catalog's answer stays.
 */
export function withLiveModelSettings(
  auth: Pick<
    SpaceCatalogAuth,
    "secretIdByProvider" | "secretIdByModel" | "modelSettingsBySecretId"
  >,
  catalog: PiCatalogEntry[],
): PiCatalogEntry[] {
  return catalog.map((entry) => {
    if (!entry.live || entry.provider === CHATGPT_OAUTH_PROVIDER) return entry;
    const secretId =
      auth.secretIdByModel[entry.provider]?.[entry.id] ?? auth.secretIdByProvider[entry.provider];
    const settings = secretId ? auth.modelSettingsBySecretId?.[secretId]?.[entry.id] : undefined;
    const described = liveCatalogEntry(entry.provider, entry.id, {
      ...settings,
      images: settings?.images ?? entry.images,
      reasoning: settings?.reasoning ?? entry.reasoning,
    });
    return described
      ? {
          ...entry,
          defaultCapabilities: {
            images: entry.images,
            reasoning: entry.reasoning,
            thinkingLevels: liveCatalogEntry(entry.provider, entry.id, { reasoning: true })
              ?.thinkingLevels,
          },
          reasoning: described.reasoning,
          thinkingLevels: described.thinkingLevels,
          images: described.images,
        }
      : entry;
  });
}

/** Load credential auth outside transactions; retain the ref for a transactional recheck. */
export async function prepareStoredModelAuth(
  prisma: Pick<PrismaClient, "secret">,
  secretStore: Pick<SecretStore, "load">,
  userId: string,
  secretId: string,
  provider: string,
  modelId: string,
  live?: CodexLiveCatalog,
  liveOpts?: CodexLiveReadOptions,
  reads?: CatalogReads,
): Promise<{ ref: string | null; auth: StoredModelAuthRead }> {
  const secret = await loadStoredModelSecret(prisma, secretStore, userId, secretId, reads);
  if (secret.status === "missing") return { ref: null, auth: { status: "unreadable" } };
  if (secret.status === "unreadable") {
    return { ref: secret.ciphertext, auth: { status: "unreadable" } };
  }
  const { plaintext } = secret;
  let message: string | undefined;
  try {
    message = validateModelAuthAvailability(provider, modelId, plaintext);
  } catch {
    // A secret that decrypts but does not parse is as unreadable as a corrupt one.
    return { ref: secret.ciphertext, auth: { status: "unreadable" } };
  }
  if (
    live &&
    provider === CHATGPT_OAUTH_PROVIDER &&
    (message || isCatalogModelChoice(provider, modelId))
  ) {
    const available = await codexLiveAvailability(
      live,
      userId,
      parseModelSecret(plaintext),
      modelId,
      liveOpts,
    );
    if (available !== undefined)
      message = available ? undefined : UNAVAILABLE_MODEL_FOR_AUTH_MESSAGE;
  }
  return {
    ref: secret.ciphertext,
    auth: message ? { status: "rejected", message } : { status: "ready" },
  };
}

export async function readStoredModelAuth(
  ...args: Parameters<typeof prepareStoredModelAuth>
): Promise<StoredModelAuthRead> {
  return (await prepareStoredModelAuth(...args)).auth;
}

/** Readable rejection when a stored credential cannot call this catalog model. */
export async function validateStoredModelAuth(
  prisma: Pick<PrismaClient, "secret">,
  secretStore: Pick<SecretStore, "load">,
  userId: string,
  secretId: string,
  provider: string,
  modelId: string,
  live?: CodexLiveCatalog,
  liveOpts?: CodexLiveReadOptions,
  reads?: CatalogReads,
): Promise<string | undefined> {
  const auth = await readStoredModelAuth(
    prisma,
    secretStore,
    userId,
    secretId,
    provider,
    modelId,
    live,
    liveOpts,
    reads,
  );
  // Unreadable credentials fail when the run loads them, not as an auth mismatch.
  return auth.status === "rejected" ? auth.message : undefined;
}

/**
 * The ids an openai-compatible connection serves in this space, default first. The
 * secret is account-wide but the default is per space, so the default is unioned in.
 */
export function enabledOpenAiCompatibleModelIds(
  secret: StoredModelSecret | undefined,
  defaultModel: string | null | undefined,
): string[] {
  const listed = secret?.kind === "openai_compatible" ? (secret.enabledModelIds ?? []) : [];
  const ids = [defaultModel, ...listed].map((id) => usableModelId(id));
  return [...new Set(ids.filter((id): id is string => id !== null))];
}

export async function loadModelSecret(
  prisma: Pick<PrismaClient, "secret">,
  secretStore: Pick<SecretStore, "load">,
  userId: string,
  secretId: string,
  reads?: CatalogReads,
): Promise<StoredModelSecret | undefined> {
  const secret = await loadStoredModelSecret(prisma, secretStore, userId, secretId, reads);
  if (secret.status !== "loaded") return undefined;
  try {
    return parseModelSecret(secret.plaintext);
  } catch {
    // A secret that decrypts but does not parse is as unreadable as a corrupt one.
    return undefined;
  }
}

/**
 * A server key is available only to a funded organization and only for its configured provider.
 * An allowed personal key takes precedence over hosted credits in every funding mode.
 */
export async function hasHostedModelCredits(
  prisma: PrismaClient,
  scope: { userId: string; spaceId: string },
  provider: string,
  allowPersonal = false,
): Promise<boolean> {
  const deployment = resolveDeploymentModel();
  if (
    !deployment.configured ||
    (modelCreditOfferings()
      ? !modelCreditOfferings()!.offerings.some((entry) => entry.provider === provider)
      : deployment.provider !== provider)
  )
    return false;
  if (!prisma?.space?.findFirst) return false;
  const credits = await memberModelCredits(prisma, scope);
  if (credits?.mode !== "credits" && (!credits || credits.balanceMicros <= 0n)) return false;
  if (allowPersonal) return true;
  return !(await prisma.userModelCredential.findFirst({
    where: personalModelIn(scope, provider),
    select: { id: true },
  }));
}

/** A saved credit route must still name the exact approved offering, even if BYOK exists. */
export async function validateCreditOfferingChoice(
  prisma: PrismaClient,
  secrets: Pick<SecretStore, "load">,
  scope: { userId: string; spaceId: string },
  provider: string,
  modelId: string,
  offeringId: string,
  reads?: CatalogReads,
) {
  return (
    approvedModelCreditOffering(provider, modelId)?.id === offeringId &&
    (await hasHostedModelCredits(prisma, scope, provider, true)) &&
    (await availableModelCreditOfferings(prisma, secrets, { offeringId, reads })).length > 0
  );
}
