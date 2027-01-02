import {
  findConnectedModelCredential,
  hasReadyModelCredential,
  selectConfiguredModel,
} from "@rakazo/adapters";
import type { Actor, Me } from "@rakazo/contracts";
import { canonicalPiProviderId, usableModelId } from "@rakazo/contracts";
import { readSpacePolicy, visibleBotWhere } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import type { RouterDeps } from "../router.js";

/**
 * The models bots of this Space keep as their own that cannot run for this member, chosen as a run
 * chooses them. Every client reads the account anyway, so a healthy bot costs it no request.
 */
export async function readUnconnectedBotModels(
  deps: RouterDeps,
  actor: Actor,
): Promise<NonNullable<Me["unconnectedBotModels"]>> {
  if (typeof deps.prisma.bot?.findMany !== "function") return [];
  try {
    const bots = await deps.prisma.bot.findMany({
      where: {
        spaceId: actor.spaceId,
        archivedAt: null,
        modelProvider: { not: null },
        modelId: { not: null },
        // A bot on a fixed connection never moves to another model.
        modelCredentialId: null,
        AND: [visibleBotWhere(actor.userId, false)],
      },
      select: { modelProvider: true, modelId: true },
      distinct: ["modelProvider", "modelId"],
    });
    const own = bots.filter((bot) => bot.modelProvider && usableModelId(bot.modelId));
    if (!own.length || (await readSpacePolicy(deps.prisma, actor.spaceId)).model) return [];
    const reads = new Map<string, Promise<unknown>>();
    const states = await Promise.all(
      own.map(async ({ modelProvider, modelId }) => {
        const provider = modelProvider!;
        const overrideCredential = await findConnectedModelCredential(
          deps.prisma,
          deps.secrets,
          actor,
          provider,
          modelId,
          { reads },
        );
        const override = { modelProvider, modelId, modelCredentialId: null, thinkingLevel: null };
        const selected = selectConfiguredModel({
          override,
          overrideCredential,
          main: null,
          hostedProvider: deps.billing?.modelCreditsEnabled ? deps.env.defaultProvider : undefined,
          defaults: {},
        });
        const row = { provider: canonicalPiProviderId(provider), modelId: modelId! };
        if (selected.provider !== provider || selected.id !== usableModelId(modelId))
          return { ...row, status: "missing" as const };
        // The member's own sign-ins already say so themselves; a borrowed one is not listed to them.
        const borrowed =
          overrideCredential?.userId !== undefined && overrideCredential.userId !== actor.userId;
        return borrowed &&
          !(await hasReadyModelCredential(deps.prisma, deps.secrets, actor, provider, modelId!, {
            reads,
          }))
          ? { ...row, status: "sign_in" as const }
          : null;
      }),
    );
    return states.filter((state) => state !== null);
  } catch (error) {
    // Only a note on the bot's model is missing without it, so the account still loads.
    getLogger().warn("models.unconnected_bot_models_failed", { error });
    return [];
  }
}
