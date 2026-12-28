import type { AgentRunModel } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { findModelCredentialById, memberHasModelAccess, readSpacePolicy } from "@rakazo/db";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import {
  modelCreditBillingEnabled,
  resolvedModelRunFields,
  resolveModelKey,
} from "../runs/turn/run-model.js";
import { resolveCodexOAuthDefaultModel } from "../runtime/pi/models/pi-codex-catalog.js";
import { CHATGPT_OAUTH_PROVIDER } from "../runtime/pi/models/pi-oauth.js";
import { readModelCredential } from "./model-credential-read.js";
import { modelProviderAllowed, modelProviderAllowlist } from "./model-provider-allowlist.js";
import { modelProviderDefinition } from "./model-provider-registry.js";
import { parseModelSecret } from "./model-secret.js";

/** Refuses a member, a server or a Space that may not use this provider's models. */
async function requireLiveControlProvider(deps: ExecutorDeps, actor: Actor, provider: string) {
  const { prisma } = deps;
  const [{ model: locked }, billingEnabled, settings] = await Promise.all([
    readSpacePolicy(prisma, actor.spaceId),
    modelCreditBillingEnabled(deps),
    prisma.deploymentSettings.findUnique({
      where: { id: "default" },
      select: { prepaidPlansEnabled: true },
    }),
  ]);
  if (
    (billingEnabled || settings?.prepaidPlansEnabled) &&
    !(await memberHasModelAccess(prisma, actor))
  )
    throw new ClientError("FORBIDDEN", "An active VNBot plan is required for live control.");
  if (
    !modelProviderAllowed(modelProviderAllowlist(), provider) ||
    (locked && locked.provider !== provider)
  )
    throw new ClientError(
      "FORBIDDEN",
      "This Space does not allow the models of the account that carries this call.",
    );
  return locked;
}

/** The quick models that read a screen, by the provider whose key also carries the voice. */
const KEY_MODELS: Record<string, string> = {
  google: "gemini-3.8-flash",
  openai: "gpt-6.1-terra",
};

/** The model that works the screen on the person's own voice key, for providers that have one. */
export async function resolveLiveControlKeyModel(
  deps: ExecutorDeps,
  actor: Actor,
  provider: string,
  apiKey: string,
): Promise<AgentRunModel | undefined> {
  const id = Object.hasOwn(KEY_MODELS, provider) ? KEY_MODELS[provider] : undefined;
  if (!id) return;
  const locked = await requireLiveControlProvider(deps, actor, provider);
  return { provider, id: locked?.modelId ?? id, apiKey, billing: "api_key", thinkingLevel: "low" };
}

/**
 * The model that uses the screen for a caller on their account voice. It runs on the very
 * sign-in that carries the call, with no backup, so nobody else ever pays for it.
 */
export async function resolveLiveControlModel(
  deps: ExecutorDeps,
  actor: Actor,
  credentialId: string,
  /** Used when the account lists it and the Space has no model of its own choice. */
  preferred = modelProviderDefinition(CHATGPT_OAUTH_PROVIDER)?.recommendedModel,
): Promise<AgentRunModel> {
  const { prisma, secretStore } = deps;
  const provider = CHATGPT_OAUTH_PROVIDER;
  const [locked, credential] = await Promise.all([
    requireLiveControlProvider(deps, actor, provider),
    findModelCredentialById(prisma, actor, credentialId, provider),
  ]);
  const stored =
    credential?.userId === actor.userId
      ? await prisma.secret.findFirst({
          where: { id: credential.secretId, userId: actor.userId, spaceId: null },
          select: { id: true, ciphertext: true },
        })
      : null;
  if (!credential || !stored)
    throw new ClientError(
      "FORBIDDEN",
      "Your voice settings changed. Start a new call to use them.",
      "VOICE_SETTINGS_CHANGED",
    );
  const id =
    locked?.modelId ??
    (await resolveCodexOAuthDefaultModel(
      deps.codexCatalog,
      actor.userId,
      parseModelSecret(
        await readModelCredential(secretStore, stored.ciphertext, stored.id, "selection"),
      ),
      preferred,
    ));
  if (!id) throw new ClientError("BAD_REQUEST", "This ChatGPT account lists no usable model.");
  const resolved = await resolveModelKey(
    deps,
    actor.userId,
    actor.spaceId,
    credential,
    provider,
    id,
    undefined,
    { connectionId: credential.id, fixedPersonalConnection: true, requireStoredSecret: true },
  );
  return { provider, id, ...resolvedModelRunFields(resolved, "low") };
}
