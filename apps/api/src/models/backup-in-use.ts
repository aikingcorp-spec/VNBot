import { findConnectedModelCredential, selectConfiguredModel } from "@rakazo/adapters";
import type { Actor, BackupInUse } from "@rakazo/contracts";
import { BackupInUseSchema, usableModelId } from "@rakazo/contracts";
import type { Bot, PrismaClient } from "@rakazo/db";
import type { RouterDeps } from "../router.js";
import { modelSetup } from "../routes/shared.js";

/** Only the person's own runs count: another member's run uses that member's connections. */
export async function backupInUse(
  prisma: PrismaClient,
  scope: { userId: string; botId: string },
): Promise<BackupInUse | null> {
  const run = await prisma.run.findFirst({
    // A backup is recorded when it takes over, so only finished work proves that it did the job.
    where: { ...scope, modelId: { not: null }, status: "completed" },
    orderBy: { createdAt: "desc" },
    select: { modelProvider: true, modelId: true, backupReason: true },
  });
  return (
    BackupInUseSchema.safeParse({
      provider: run?.modelProvider,
      modelId: run?.modelId,
      reason: run?.backupReason,
    }).data ?? null
  );
}

/**
 * The main model that answers this person while the bot's own has no connection, selected as a run
 * selects it. A bot pinned to one connection never moves, so it has none.
 */
export async function disconnectedBotStandIn(
  deps: RouterDeps,
  actor: Actor,
  bot: Pick<Bot, "modelProvider" | "modelId" | "modelCredentialId" | "thinkingLevel">,
): Promise<BackupInUse | null> {
  if (!bot.modelProvider || !usableModelId(bot.modelId) || bot.modelCredentialId) return null;
  const overrideCredential = await findConnectedModelCredential(
    deps.prisma,
    deps.secrets,
    actor,
    bot.modelProvider,
    bot.modelId,
  );
  const selected = selectConfiguredModel({
    override: bot,
    overrideCredential,
    main: null,
    hostedProvider: deps.billing?.modelCreditsEnabled ? deps.env.defaultProvider : undefined,
    defaults: {},
  });
  if (selected.provider === bot.modelProvider && selected.id === usableModelId(bot.modelId))
    return null;
  const { model, needsModel } = await modelSetup(deps, actor);
  return model && !needsModel
    ? { provider: model.provider, modelId: model.modelId, reason: "disconnected" }
    : null;
}
