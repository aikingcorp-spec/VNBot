import type { AgentRunModel } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import { AI_DISCLOSURE_VERSION, canonicalPiProviderId } from "@rakazo/contracts";
import {
  findModelCredential,
  findModelCredentialById,
  memberHasModelAccess,
  readSpacePolicy,
} from "@rakazo/db";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import {
  modelCreditBillingEnabled,
  resolvedModelRunFields,
  resolveModelKey,
} from "../runs/turn/run-model.js";
import { listPiCatalog, offeredCatalog } from "../runtime/pi/models/pi-models.js";
import { createRuntimeModels } from "../runtime/pi/pi-runtime-models.js";
import { aiRecipient } from "./ai-consent.js";
import { readModelCredential } from "./model-credential-read.js";
import { modelProviderAllowed, modelProviderAllowlist } from "./model-provider-allowlist.js";
import { resolveMemberMainModel } from "./model-roles.js";
import { parseModelSecret } from "./model-secret.js";
import { validateModelAuthAvailability } from "./model-selection.js";

type Choice = { provider: string | null; modelId: string | null; credentialId: string | null };
type Prices = { input: number; output: number };
// Room for the little thinking some models cannot turn off.
const MAX_OUTPUT_TOKENS = 400;
let catalogModels: ReturnType<typeof createRuntimeModels> | undefined;

function price(cost: Prices | undefined) {
  return cost && Number.isFinite(cost.input + cost.output)
    ? cost.input * 600 + cost.output * MAX_OUTPUT_TOKENS
    : Infinity;
}

/** There is exactly one funding path: the current member's own stored model connection. */
export async function resolveChatSuggestionModel(
  deps: ExecutorDeps,
  actor: Actor,
  bot: Choice,
): Promise<AgentRunModel | undefined> {
  const { prisma, secretStore } = deps;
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
  ) {
    return;
  }

  const choice = locked
    ? {
        provider: locked.provider,
        modelId: locked.modelId,
        credentialId:
          bot.provider === locked.provider && bot.modelId === locked.modelId
            ? bot.credentialId
            : null,
      }
    : bot;
  const allowlist = modelProviderAllowlist();
  const chosen =
    choice.provider && modelProviderAllowed(allowlist, choice.provider)
      ? choice.credentialId
        ? await findModelCredentialById(prisma, actor, choice.credentialId, choice.provider)
        : await findModelCredential(prisma, actor, choice.provider, choice.modelId)
      : null;
  const main = !chosen && !locked ? await resolveMemberMainModel(deps, actor, "account") : null;
  const credential = chosen ?? main?.credential;
  if (!credential || credential.userId !== actor.userId) return;
  const provider = canonicalPiProviderId(credential.provider);
  if (!modelProviderAllowed(allowlist, provider)) return;
  const stored = await prisma.secret.findFirst({
    where: { id: credential.secretId, userId: actor.userId, spaceId: null },
    select: { id: true, ciphertext: true },
  });
  if (!stored) return;
  const plaintext = await readModelCredential(
    secretStore,
    stored.ciphertext,
    stored.id,
    "selection",
  );
  const secret = parseModelSecret(plaintext);
  if (secret.kind === "cli") return;

  const initial =
    choice.modelId && chosen ? choice.modelId : (main?.modelId ?? credential.defaultModel);
  if (!initial) return;
  const baseUrl = secret.kind === "openai_compatible" ? secret.baseUrl : undefined;
  const offline = deps.runtime.describe().capabilities.scripted === true;
  const ownRecipient = aiRecipient({ provider, baseUrl, use: "model" });
  if (!offline && !(await recipientAllowed(deps, actor, ownRecipient?.key))) return;
  let id = initial;
  if (!locked && secret.kind !== "openai_compatible") {
    catalogModels ??= createRuntimeModels();
    const models = catalogModels;
    const cheapest = offeredCatalog(listPiCatalog())
      .filter(
        (entry) =>
          entry.provider === provider &&
          !entry.placeholder &&
          !validateModelAuthAvailability(provider, entry.id, plaintext),
      )
      .map((entry) => ({ id: entry.id, price: price(models.getModel(provider, entry.id)?.cost) }))
      .filter((entry) => Number.isFinite(entry.price))
      .sort((a, b) => a.price - b.price);
    if (cheapest[0]) id = cheapest[0].id;
  }
  const resolved = await resolveModelKey(
    deps,
    actor.userId,
    actor.spaceId,
    credential,
    provider,
    id,
    undefined,
    {
      connectionId: credential.id,
      fixedPersonalConnection: true,
      requireStoredSecret: true,
    },
  );
  if (!resolved.ownCredential || resolved.callObserver || resolved.cliConnection) return;
  // Recheck the actual address in case the credential was edited while resolving its auth.
  const recipient = aiRecipient({ provider, baseUrl: resolved.baseUrl, use: "model" });
  if (!offline && !(await recipientAllowed(deps, actor, recipient?.key))) return;
  const entry = listPiCatalog().find((model) => model.provider === provider && model.id === id);
  const thinking =
    entry?.thinkingLevels?.[0] ?? (entry?.reasoning || resolved.reasoning ? "minimal" : "off");
  return {
    provider,
    id,
    ...resolvedModelRunFields(resolved, thinking),
    maxTokens: Math.min(resolved.maxTokens ?? MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS),
  };
}

async function recipientAllowed(deps: ExecutorDeps, actor: Actor, recipientKey?: string) {
  if (!recipientKey) return false;
  const where = {
    userId: actor.userId,
    spaceId: actor.spaceId,
    version: AI_DISCLOSURE_VERSION,
    recipientKey,
  };
  const [consent, decline] = await Promise.all([
    deps.prisma.aiDataConsent.findFirst({ where, select: { recipientKey: true } }),
    deps.prisma.aiDataDecline.findFirst({ where, select: { recipientKey: true } }),
  ]);
  return consent !== null && decline === null;
}
