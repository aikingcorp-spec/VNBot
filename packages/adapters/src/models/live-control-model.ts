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

/**
 * The model that uses the screen for a caller on their account voice. It runs on the very
 * sign-in that carries the call, with no backup, so nobody else ever pays for it.
 */
export async function resolveLiveControlModel(
  deps: ExecutorDeps,
  actor: Actor,
  credentialId: string,
): Promise<AgentRunModel> {
  const { prisma, secretStore } = deps;
  const provider = CHATGPT_OAUTH_PROVIDER;
  const [{ model: locked }, billingEnabled, settings, credential] = await Promise.all([
    readSpacePolicy(prisma, actor.spaceId),
    modelCreditBillingEnabled(deps),
    prisma.deploymentSettings.findUnique({
      where: { id: "default" },
      select: { prepaidPlansEnabled: true },
    }),
    findModelCredentialById(prisma, actor, credentialId, provider),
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
      "This Space does not allow ChatGPT models, so live control can't act on this account.",
    );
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
      modelProviderDefinition(provider)?.recommendedModel,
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
