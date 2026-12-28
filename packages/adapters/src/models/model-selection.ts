import type { SecretStore } from "@rakazo/adapter-kit";
import type { Actor, ThinkingLevel } from "@rakazo/contracts";
import {
  ConnectionSetupError,
  canonicalPiProviderId,
  selectCompatibleModelCredential,
  usableModelId,
} from "@rakazo/contracts";
import { BACKGROUND_HELPER_TRIGGER, MODEL_UNPRICED_FOR_CREDITS_ERROR } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  appliedModelRole,
  findModelCredential,
  findModelCredentialById,
  personalModelIn,
  resolveWithSpaceOwnerFallback,
  runWithSystemBypass,
} from "@rakazo/db";
import {
  assertPersonalCliAvailable,
  connectablePersonalCli,
} from "../cli-models/personal-cli-connections.js";
import { approvedModelCreditOffering, modelCreditOfferings } from "../model-credits/offerings.js";
import type { CodexLiveCatalog } from "../runtime/pi/models/pi-codex-catalog.js";
import type { CatalogReads } from "../runtime/pi/models/pi-live-catalog.js";
import { liveCatalogEntry } from "../runtime/pi/models/pi-live-catalog.js";
import { creditsCanPriceModel, listPiCatalog } from "../runtime/pi/models/pi-models.js";
import { CHATGPT_OAUTH_PROVIDER } from "../runtime/pi/models/pi-oauth.js";
import { OPENAI_COMPATIBLE_PROVIDER_ID } from "../runtime/pi/models/pi-openai-compatible-provider.js";
import {
  assertAllowedOpenAiCompatibleUrl,
  assertHttpsForKeyedOpenAiCompatibleUrl,
} from "./endpoints/openai-compatible-url.js";
import {
  credentialLiveListsModel,
  enabledOpenAiCompatibleModelIds,
  hasHostedModelCredits,
  isCatalogModelChoice,
  loadModelSecret,
  loadStoredModelSecret,
  PINNED_PROVIDER_NOT_CONNECTED,
  readStoredModelAuth,
  UNKNOWN_PROVIDER_MODEL,
  validateStoredModelAuth,
} from "./model-catalog-auth.js";
import type { modelCredentialDto } from "./model-connect.js";
import { compatibleModelThinkingLevels } from "./model-connect.js";
import {
  MODEL_PROVIDER_NOT_ALLOWED_ERROR,
  modelProviderAllowed,
  modelProviderAllowlist,
} from "./model-provider-allowlist.js";
import type { StoredModelSecret } from "./model-secret.js";
import { parseModelSecret } from "./model-secret.js";
import { connectionModelSettings } from "./model-settings.js";
import { catalogKnowsModel, modelAcceptsImageInput } from "./model-vision.js";

export type {
  LoadedModelSecret,
  SpaceCatalogAuth,
  StoredModelAuthRead,
} from "./model-catalog-auth.js";
export {
  connectionServesModel,
  defaultCatalogModelId,
  enabledOpenAiCompatibleModelIds,
  hasHostedModelCredits,
  isCatalogModelChoice,
  loadModelSecret,
  loadStoredModelSecret,
  ModelConnectionGoneError,
  modelCredentialAuthKindsForSpace,
  PINNED_PROVIDER_NOT_CONNECTED,
  prepareStoredModelAuth,
  readStoredModelAuth,
  runsOnHostedCredits,
  selectDefaultCredentialId,
  spaceCanRunCatalogModel,
  subscriptionSignInChoice,
  UNKNOWN_PROVIDER_MODEL,
  UnavailableModelForAuthError,
  validateCreditOfferingChoice,
  validateModelAuthAvailability,
  validateStoredModelAuth,
  withLiveModelSettings,
} from "./model-catalog-auth.js";

export type ModelCredential = Awaited<ReturnType<typeof findModelCredential>>;

/** Whether a model on a member's connection accepts image input, as that connection declares it. */
export async function connectedModelSeesImages(
  deps: { prisma: Pick<PrismaClient, "secret">; secretStore: Pick<SecretStore, "load"> },
  userId: string,
  provider: string,
  modelId: string,
  credential: ModelCredential,
  catalogImages?: boolean,
): Promise<boolean> {
  if (catalogImages !== undefined || catalogKnowsModel(provider, modelId))
    return modelAcceptsImageInput(provider, modelId, catalogImages);
  const settings = credential
    ? await withCredentialOwner(deps.prisma, userId, credential, async (ownerUserId) => {
        const secret = await loadModelSecret(
          deps.prisma,
          deps.secretStore,
          ownerUserId,
          credential.secretId,
        );
        return secret ? connectionModelSettings(secret, provider, modelId, credential) : {};
      })
    : {};
  return modelAcceptsImageInput(provider, modelId, catalogImages ?? settings.images);
}

export type ConnectedModelResolution = {
  /** The connection a role row is pinned to; nothing else may serve it. */
  credentialId?: string | null;
  /** Restrict fallback to the actor's own credentials, never borrowing the Space owner's. */
  actorOnly?: boolean;
  /** A server-selected Main backup may keep the connection pinned by the Space owner. */
  allowInheritedMainBackup?: boolean;
  /** A soft preference, never a saved connection pin. */
  preferredCredentialId?: string | null;
  hostedProvider?: string;
  codexCatalog?: CodexLiveCatalog;
  reads?: CatalogReads;
  /** Already read by the settings picker, keyed by the account's secret row. */
  displayModelIds?: (secretId: string) => Promise<string[] | undefined>;
  /** Preview a connection save using the same runtime selection. */
  replacement?: { credentialId: string; secret: StoredModelSecret; defaultModel?: string | null };
};

async function findConnectedModelCredentialForActor(
  prisma: PrismaClient,
  secretStore: Pick<SecretStore, "load">,
  actor: Pick<Actor, "userId" | "spaceId">,
  provider: string,
  modelId?: string | null,
  resolution: ConnectedModelResolution = {},
): Promise<ModelCredential> {
  if (resolution.credentialId)
    return findModelCredentialById(prisma, actor, resolution.credentialId, provider);
  if (resolution.preferredCredentialId) {
    const preferred = await findModelCredentialById(
      prisma,
      actor,
      resolution.preferredCredentialId,
      provider,
    );
    if (preferred) return preferred;
  }
  let selected = await findModelCredential(prisma, actor, provider, modelId);
  const replacement = resolution.replacement;
  if (
    selected &&
    replacement &&
    selected.id === replacement.credentialId &&
    replacement.defaultModel !== undefined
  ) {
    selected = { ...selected, defaultModel: replacement.defaultModel };
  }
  const enabledModels = async (credential: { id: string; secretId: string }) => {
    if (resolution.displayModelIds) return resolution.displayModelIds(credential.secretId);
    const secret =
      replacement && credential.id === replacement.credentialId
        ? replacement.secret
        : await loadModelSecret(
            prisma,
            secretStore,
            actor.userId,
            credential.secretId,
            resolution.reads,
          );
    return secret?.kind === "openai_compatible" ? secret.enabledModelIds : [];
  };
  const id = usableModelId(modelId);
  if (!selected || provider !== OPENAI_COMPATIBLE_PROVIDER_ID || !id) return selected;
  if (selected.defaultModel === id) return selected;
  const preferred = {
    credential: selected,
    enabledModelIds: await enabledModels(selected),
    defaultModel: selected.defaultModel,
  };
  if (preferred.enabledModelIds?.includes(id)) return selected;
  const credentials = await prisma.userModelCredential.findMany({
    where: { ...personalModelIn(actor), provider },
    orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
  });
  const candidates = [];
  for (const credential of credentials) {
    if (credential.id === selected.id) continue;
    candidates.push({
      credential: { ...credential, defaultModel: null, thinkingLevel: null },
      defaultModel: null,
      enabledModelIds: await enabledModels(credential),
    });
  }
  return selectCompatibleModelCredential(preferred, candidates, id)?.credential ?? selected;
}

export function withCredentialOwner<T>(
  prisma: Pick<PrismaClient, "secret">,
  actorUserId: string,
  credential: { userId?: string },
  fn: (ownerUserId: string, borrowed: boolean) => Promise<T>,
): Promise<T> {
  const ownerUserId = credential.userId ?? actorUserId;
  if (ownerUserId === actorUserId) return fn(ownerUserId, false);
  return runWithSystemBypass(prisma, "read borrowed space owner model credential", () =>
    fn(ownerUserId, true),
  );
}

/** Keep space/model ownership first, then fall back to the Space owner's connection when the member has none. */
export async function findConnectedModelCredential(
  prisma: PrismaClient,
  secretStore: Pick<SecretStore, "load">,
  actor: Pick<Actor, "userId" | "spaceId">,
  provider: string,
  modelId?: string | null,
  resolution: ConnectedModelResolution = {},
): Promise<ModelCredential> {
  const actorOnly = resolution.actorOnly || connectablePersonalCli(provider) !== undefined;
  if (resolution.credentialId && resolution.allowInheritedMainBackup && !actorOnly) {
    const { value } = await resolveWithSpaceOwnerFallback(
      prisma,
      actor,
      "resolve pinned Space owner backup connection",
      async (scope, borrowed) => {
        if (borrowed) {
          const membership = await prisma.spaceMember.findUnique({
            where: { spaceId_userId: { spaceId: actor.spaceId, userId: actor.userId } },
            select: { userId: true },
          });
          if (!membership) return null;
          const own = await appliedModelRole(prisma, actor, "main");
          if (own.primary || own.backups.length) return null;
          const owner = await appliedModelRole(prisma, scope, "main");
          if (
            !owner.backups.some(
              (choice) =>
                choice.credentialId === resolution.credentialId &&
                choice.provider === provider &&
                choice.modelId === modelId,
            )
          )
            return null;
        }
        return findConnectedModelCredentialForActor(
          prisma,
          secretStore,
          scope,
          provider,
          modelId,
          resolution,
        );
      },
    );
    return value;
  }
  if (resolution.credentialId || resolution.replacement || actorOnly) {
    return findConnectedModelCredentialForActor(
      prisma,
      secretStore,
      actor,
      provider,
      modelId,
      resolution,
    );
  }
  const { value } = await resolveWithSpaceOwnerFallback(
    prisma,
    actor,
    "borrow space owner model credential",
    (effectiveActor) =>
      findConnectedModelCredentialForActor(
        prisma,
        secretStore,
        effectiveActor,
        provider,
        modelId,
        resolution,
      ),
  );
  return value;
}

/** Whether runtime selection finds a readable connection that does not require sign-in again. */
export async function hasReadyModelCredential(
  prisma: PrismaClient,
  secretStore: Pick<SecretStore, "load">,
  actor: Pick<Actor, "userId" | "spaceId">,
  provider: string,
  modelId: string,
  resolution: ConnectedModelResolution & { allowPrivateEndpoint?: boolean } = {},
): Promise<boolean> {
  const reads = resolution.reads ?? new Map();
  const lookup = { ...resolution, reads };
  const credential = await findConnectedModelCredential(
    prisma,
    secretStore,
    actor,
    provider,
    modelId,
    lookup,
  );
  if (!credential) return false;
  return withCredentialOwner(prisma, actor.userId, credential, async (ownerUserId) => {
    const ownerScope = { ...actor, userId: ownerUserId };
    const secret = await loadModelSecret(
      prisma,
      secretStore,
      ownerUserId,
      credential.secretId,
      reads,
    );
    if (!secret || (secret.kind === "oauth" && secret.reconnectRequired)) return false;
    if (secret.kind === "openai_compatible") {
      try {
        const url = assertAllowedOpenAiCompatibleUrl(secret.baseUrl, {
          allowPrivate: resolution.allowPrivateEndpoint === true,
        });
        assertHttpsForKeyedOpenAiCompatibleUrl(
          url,
          secret.apiKey,
          Boolean(secret.headers && Object.keys(secret.headers).length),
        );
      } catch (error) {
        if (!(error instanceof ConnectionSetupError)) throw error;
        return false;
      }
    }
    if (
      await validateSelectedModelChoice(
        prisma,
        secretStore,
        ownerScope,
        provider,
        modelId,
        credential,
        lookup,
      )
    )
      return false;
    const auth = await readStoredModelAuth(
      prisma,
      secretStore,
      ownerUserId,
      credential.secretId,
      provider,
      modelId,
      resolution.codexCatalog,
      undefined,
      reads,
    );
    return auth.status === "ready";
  });
}

export type BotModelChangeDeps = {
  hostedProvider?: string;
  prisma: PrismaClient;
  secretStore: Pick<SecretStore, "load">;
  codexCatalog?: CodexLiveCatalog;
  refreshExpiredCredential: (
    scope: { userId: string; spaceId: string },
    secretId: string,
    provider: string,
  ) => void;
  /** The space's default model, used for the thinking-level check when the bot has none. */
  defaultModel: () => Promise<{
    provider: string | null;
    model: string | null;
    credentialId?: string | null;
  }>;
};

export type BotModelChangeResult =
  | { ok: true; provider: string | null; model: string | null; thinkingLevel: string | null }
  | { ok: false; error: string };

/**
 * The rules for changing a bot's model and thinking level. `provider` and `model`
 * are the values the bot will have; `current` is what it has now. Settings resend
 * the saved model on every save, so the model checks run only when it changes.
 */
export async function validateBotModelChange(
  deps: BotModelChangeDeps,
  input: {
    userId: string;
    spaceId: string;
    provider: string | null;
    model: string | null;
    thinkingLevel?: string | null;
    /** The member's own connection to run the model on. */
    credentialId?: string | null;
    current?: { provider: string | null; model: string | null; credentialId?: string | null };
  },
): Promise<BotModelChangeResult> {
  const scope = { userId: input.userId, spaceId: input.spaceId };
  const { provider, model } = input;
  const credentialId = input.credentialId ?? null;
  const changing =
    provider !== input.current?.provider ||
    model !== input.current?.model ||
    credentialId !== (input.current?.credentialId ?? null);
  if (changing && provider && model) {
    if (!modelProviderAllowed(modelProviderAllowlist(), provider)) {
      return { ok: false, error: MODEL_PROVIDER_NOT_ALLOWED_ERROR };
    }
    const hosted =
      !credentialId &&
      Boolean(deps.hostedProvider) &&
      (await hasHostedModelCredits(deps.prisma, scope, provider));
    const credential = hosted
      ? null
      : await findConnectedModelCredential(deps.prisma, deps.secretStore, scope, provider, model, {
          credentialId,
        });
    if (!credential) {
      if (
        hosted &&
        (modelCreditOfferings()
          ? approvedModelCreditOffering(provider, model)
          : isCatalogModelChoice(provider, model))
      ) {
        if (!creditsCanPriceModel({ provider, id: model }))
          return { ok: false, error: MODEL_UNPRICED_FOR_CREDITS_ERROR };
        const allowed = listPiCatalog().find(
          (entry) => entry.provider === provider && entry.id === model,
        )?.thinkingLevels;
        if (
          input.thinkingLevel &&
          allowed &&
          !allowed.some((level) => level === input.thinkingLevel)
        )
          return { ok: false, error: "Unsupported thinking level" };
        return { ok: true, provider, model, thinkingLevel: input.thinkingLevel ?? null };
      }
      return { ok: false, error: PINNED_PROVIDER_NOT_CONNECTED };
    }
    const isPersonalCli = connectablePersonalCli(provider) !== undefined;
    if (isPersonalCli) {
      try {
        await assertPersonalCliAvailable(provider, {
          prisma: deps.prisma,
          billingEnabled: Boolean(deps.hostedProvider),
        });
      } catch (error) {
        if (error instanceof ConnectionSetupError) return { ok: false, error: error.message };
        throw error;
      }
    }
    const checkError = await withCredentialOwner(
      deps.prisma,
      input.userId,
      credential,
      async (ownerUserId) => {
        const ownerScope = { userId: ownerUserId, spaceId: input.spaceId };
        const inCatalog =
          isCatalogModelChoice(provider, model) ||
          (await credentialLiveListsModel(
            deps.prisma,
            deps.secretStore,
            ownerUserId,
            credential.secretId,
            provider,
            model,
            deps.codexCatalog,
          ));
        if (provider === OPENAI_COMPATIBLE_PROVIDER_ID || isPersonalCli) {
          const error = await validateSelectedModelChoice(
            deps.prisma,
            deps.secretStore,
            ownerScope,
            provider,
            model,
            credential,
            { credentialId },
          );
          if (error) return error;
        } else if (!inCatalog && credential.defaultModel !== model) {
          return UNKNOWN_PROVIDER_MODEL;
        }
        if (inCatalog) {
          const authError = await validateStoredModelAuth(
            deps.prisma,
            deps.secretStore,
            ownerUserId,
            credential.secretId,
            provider,
            model,
            deps.codexCatalog,
            {
              onExpiredToken: () =>
                deps.refreshExpiredCredential(ownerScope, credential.secretId, provider),
            },
          );
          if (authError) return authError;
        }
        return null;
      },
    );
    if (checkError) return { ok: false, error: checkError };
  }
  const thinkingLevel = input.thinkingLevel ?? null;
  if (thinkingLevel) {
    const defaults = provider && model ? null : await deps.defaultModel();
    const effectiveProvider = provider ?? defaults?.provider;
    const effectiveModelId = model ?? defaults?.model;
    if (effectiveProvider && effectiveModelId) {
      const resolution =
        defaults || changing
          ? { credentialId: defaults ? defaults.credentialId : credentialId }
          : { preferredCredentialId: credentialId, actorOnly: true };
      const { allowed } = await prepareAllowedThinkingLevels(
        deps,
        scope,
        effectiveProvider,
        effectiveModelId,
        resolution,
      );
      if (allowed && !allowed.includes(thinkingLevel)) {
        return { ok: false, error: `Thinking level must be one of: ${allowed.join(", ")}` };
      }
    }
  }
  return { ok: true, provider, model, thinkingLevel };
}

/**
 * Thinking levels a caller may set for a provider/model. Catalog models answer from
 * `thinkingLevels`; unknown catalog ids return undefined (no check). OpenAI-compatible
 * connections advertise the endpoint's levels for every enabled model id.
 */
export async function prepareAllowedThinkingLevels(
  deps: Pick<BotModelChangeDeps, "prisma" | "secretStore">,
  actor: Pick<Actor, "userId" | "spaceId">,
  provider: string,
  modelId: string,
  resolution: ConnectedModelResolution = {},
): Promise<{
  allowed: string[] | undefined;
  secret?: { id: string; ciphertext: string };
  enabledModelIds?: string[];
  storedEnabledModelIds?: string[];
}> {
  const isPersonalCli = connectablePersonalCli(provider) !== undefined;
  if (provider !== OPENAI_COMPATIBLE_PROVIDER_ID && !isPersonalCli) {
    return {
      allowed: listPiCatalog().find(
        (item) => item.provider === canonicalPiProviderId(provider) && item.id === modelId,
      )?.thinkingLevels,
    };
  }
  const credential = await findConnectedModelCredential(
    deps.prisma,
    deps.secretStore,
    actor,
    provider,
    modelId,
    resolution,
  );
  if (!credential) return { allowed: isPersonalCli ? undefined : ["off"] };
  return withCredentialOwner(
    deps.prisma,
    actor.userId,
    credential,
    async (ownerUserId, borrowed) => {
      const secret = await loadStoredModelSecret(
        deps.prisma,
        deps.secretStore,
        ownerUserId,
        credential.secretId,
      );
      if (isPersonalCli) {
        let parsed: StoredModelSecret | undefined;
        if (secret.status === "loaded") {
          try {
            parsed = parseModelSecret(secret.plaintext);
          } catch {
            // Unreadable connections must not advertise reasoning support.
          }
        }
        return {
          allowed: cliThinkingLevels(parsed, modelId),
          secret:
            borrowed || secret.status === "missing"
              ? undefined
              : { id: credential.secretId, ciphertext: secret.ciphertext },
        };
      }
      return {
        ...compatibleThinkingLevels(
          credential,
          secret.status === "loaded" ? secret.plaintext : undefined,
          modelId,
        ),
        secret:
          borrowed || secret.status === "missing"
            ? undefined
            : { id: credential.secretId, ciphertext: secret.ciphertext },
      };
    },
  );
}

/**
 * Thinking levels probed for `modelId` on a personal CLI connection: the model's own levels when
 * probed, `"off"` when the model was probed and offered none, and undefined when the model was
 * not probed (or the connection predates probing).
 */
export function cliThinkingLevels(
  secret: StoredModelSecret | undefined,
  modelId: string,
): ThinkingLevel[] | undefined {
  if (secret?.kind !== "cli" || !secret.modelThinkingLevels) return undefined;
  const key = modelId.trim();
  if (!Object.hasOwn(secret.modelThinkingLevels, key)) return undefined;
  const levels = secret.modelThinkingLevels[key] ?? [];
  return levels.length > 0 ? [...levels] : ["off"];
}

/**
 * Thinking levels for `modelId` on an openai-compatible connection whose secret is
 * `plaintext`: the endpoint's levels for any enabled id, otherwise only "off".
 */
export function compatibleThinkingLevels(
  row: Parameters<typeof modelCredentialDto>[0],
  plaintext: string | undefined,
  modelId: string,
) {
  let parsed: StoredModelSecret | undefined;
  let levels: string[] | undefined;
  if (plaintext !== undefined) {
    try {
      parsed = parseModelSecret(plaintext);
      if (parsed.kind === "openai_compatible")
        levels = compatibleModelThinkingLevels(parsed, modelId.trim(), row);
    } catch {
      // Unreadable connections must not advertise reasoning support.
    }
  }
  const enabled = enabledOpenAiCompatibleModelIds(parsed, row.defaultModel);
  return {
    allowed:
      parsed?.kind === "openai_compatible" &&
      (parsed.enabledModelIds === undefined || enabled.includes(modelId.trim()))
        ? (levels ?? ["off"])
        : ["off"],
    enabledModelIds: enabled,
    storedEnabledModelIds:
      parsed?.kind === "openai_compatible" ? parsed.enabledModelIds : undefined,
  };
}

export async function validateConnectedModelChoice(
  prisma: PrismaClient,
  secretStore: Pick<SecretStore, "load">,
  actor: Pick<Actor, "userId" | "spaceId">,
  provider: string,
  modelId: string,
  resolution: ConnectedModelResolution = {},
) {
  if (
    !resolution.credentialId &&
    resolution.hostedProvider &&
    (await hasHostedModelCredits(prisma, actor, provider))
  ) {
    return (
      modelCreditOfferings()
        ? approvedModelCreditOffering(provider, modelId)
        : isCatalogModelChoice(provider, modelId)
    )
      ? undefined
      : UNKNOWN_PROVIDER_MODEL;
  }
  const credential = await findConnectedModelCredential(
    prisma,
    secretStore,
    actor,
    provider,
    modelId,
    resolution,
  );
  if (!credential) return PINNED_PROVIDER_NOT_CONNECTED;
  if (
    provider === CHATGPT_OAUTH_PROVIDER &&
    resolution.codexCatalog &&
    isCatalogModelChoice(provider, modelId)
  )
    return withCredentialOwner(prisma, actor.userId, credential, (ownerUserId) =>
      validateStoredModelAuth(
        prisma,
        secretStore,
        ownerUserId,
        credential.secretId,
        provider,
        modelId,
        resolution.codexCatalog,
        undefined,
        resolution.reads,
      ),
    );
  return withCredentialOwner(prisma, actor.userId, credential, (ownerUserId) =>
    validateSelectedModelChoice(
      prisma,
      secretStore,
      { ...actor, userId: ownerUserId },
      provider,
      modelId,
      credential,
      resolution,
    ),
  );
}

async function validateSelectedModelChoice(
  prisma: PrismaClient,
  secretStore: Pick<SecretStore, "load">,
  actor: Pick<Actor, "userId" | "spaceId">,
  provider: string,
  modelId: string,
  credential: ModelCredential,
  resolution: ConnectedModelResolution,
) {
  if (!credential) return PINNED_PROVIDER_NOT_CONNECTED;
  if (!usableModelId(modelId)) return UNKNOWN_PROVIDER_MODEL;
  // Compatible catalog entries are placeholders, not evidence that this
  // connection enables that id. Only legacy connections keep that exception.
  if (provider !== OPENAI_COMPATIBLE_PROVIDER_ID) {
    if (
      isCatalogModelChoice(provider, modelId) ||
      (await credentialLiveListsModel(
        prisma,
        secretStore,
        actor.userId,
        credential.secretId,
        provider,
        modelId,
        resolution.codexCatalog,
        resolution.reads,
      ))
    ) {
      return undefined;
    }
    const secret = await loadModelSecret(
      prisma,
      secretStore,
      actor.userId,
      credential.secretId,
      resolution.reads,
    );
    if (secret?.kind === "cli") {
      const enabled = [
        ...new Set(
          [credential.defaultModel, ...(secret.enabledModelIds ?? [])]
            .map((id) => usableModelId(id))
            .filter((id): id is string => id !== null),
        ),
      ];
      return enabled.includes(modelId.trim()) ? undefined : UNKNOWN_PROVIDER_MODEL;
    }
    return UNKNOWN_PROVIDER_MODEL;
  }
  const savedChoice = await prisma.userModelPreference.findFirst({
    where: {
      userId: actor.userId,
      modelId,
      credential: { userId: actor.userId, provider },
      ...(resolution.credentialId ? { credentialId: resolution.credentialId } : {}),
    },
    select: { credentialId: true },
  });
  if (savedChoice) return undefined;
  const secret = await loadModelSecret(
    prisma,
    secretStore,
    actor.userId,
    credential.secretId,
    resolution.reads,
  );
  if (secret?.kind === "openai_compatible" && secret.enabledModelIds === undefined)
    return undefined;
  const enabled = secret && enabledOpenAiCompatibleModelIds(secret, credential.defaultModel);
  return enabled?.includes(modelId.trim()) ? undefined : UNKNOWN_PROVIDER_MODEL;
}

export type ModelChoice = {
  modelProvider: string | null;
  modelId: string | null;
  thinkingLevel: string | null;
  /** The bot's preferred connection for its model. */
  modelCredentialId?: string | null;
};

/**
 * The model a queued run will use: the choice `modelPinned` captured at creation, else the bot's,
 * even once an attempt recorded its model. A helper keeps its own thinking level either way.
 */
export function runModelChoice(
  run: ModelChoice & { modelPinned?: boolean; trigger?: string | null },
  bot: ModelChoice,
): ModelChoice {
  if (run.modelPinned && run.modelProvider && usableModelId(run.modelId)) {
    return {
      modelProvider: run.modelProvider,
      modelId: run.modelId,
      thinkingLevel: run.thinkingLevel,
    };
  }
  return {
    modelProvider: bot.modelProvider,
    modelId: bot.modelId,
    thinkingLevel:
      (run.trigger === BACKGROUND_HELPER_TRIGGER ? run.thinkingLevel : null) ?? bot.thinkingLevel,
    ...(bot.modelCredentialId ? { modelCredentialId: bot.modelCredentialId } : {}),
  };
}

/** The model columns a routine's run starts with; empty when it follows the bot. */
export function routineRunModelPin(routine: ModelChoice): {
  modelProvider?: string;
  modelId?: string;
  thinkingLevel?: string | null;
  modelPinned?: true;
} {
  if (!routine.modelProvider || !routine.modelId) return {};
  return {
    modelProvider: routine.modelProvider,
    modelId: routine.modelId,
    thinkingLevel: routine.thinkingLevel,
    modelPinned: true,
  };
}

/**
 * One inbound delivery is one turn. Pin a model only when every routine in that
 * delivery chose the same one; mixed choices stay on the bot's model.
 */
export function inboundRoutineModelPin(routines: readonly ModelChoice[]) {
  const pins = routines.map((routine) => routineRunModelPin(routine));
  const first = pins[0];
  if (!first) return {};
  const agreed = pins.every(
    (pin) =>
      pin.modelPinned === first.modelPinned &&
      pin.modelProvider === first.modelProvider &&
      pin.modelId === first.modelId &&
      (pin.thinkingLevel ?? null) === (first.thinkingLevel ?? null),
  );
  return agreed ? first : {};
}

/** Why a pinned model cannot run on the credential that was found for it. */
export function pinnedModelCredentialError(
  choice: ModelChoice,
  credential: { defaultModel: string | null } | null,
): string | undefined {
  if (!choice.modelProvider || !usableModelId(choice.modelId)) return undefined;
  if (!credential) return PINNED_PROVIDER_NOT_CONNECTED;
  // The enabled list lives in the secret, so the run path checks openai-compatible and CLI ids.
  if (
    choice.modelProvider === OPENAI_COMPATIBLE_PROVIDER_ID ||
    connectablePersonalCli(choice.modelProvider)
  ) {
    return undefined;
  }
  const modelId = usableModelId(choice.modelId);
  if (
    modelId &&
    !isCatalogModelChoice(choice.modelProvider, modelId) &&
    !liveCatalogEntry(choice.modelProvider, modelId) &&
    credential.defaultModel !== modelId
  ) {
    return UNKNOWN_PROVIDER_MODEL;
  }
  return undefined;
}
