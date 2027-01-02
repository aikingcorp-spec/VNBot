import { ORPCError } from "@orpc/server";
import type { CodexLiveCatalog, parseModelSecret } from "@rakazo/adapters";
import {
  assertModelProviderAllowed,
  assertPersonalCliAvailable,
  CLAUDE_CODE_PROVIDER_ID,
  claudeCodeCatalogEntries,
  connectablePersonalCli,
  findConnectedModelCredential,
  hasReadyModelCredential,
  personalCliAccessCheck,
  validateConnectedModelChoice,
} from "@rakazo/adapters";
import type { Actor, ModelDisconnectPreview } from "@rakazo/contracts";
import {
  canonicalPiProviderId,
  MAX_MODEL_DISCONNECT_NAMES,
  MediaModelRoleSchema,
  OPENAI_COMPATIBLE_PROVIDER_ID,
  usableModelId,
} from "@rakazo/contracts";
import type { Prisma } from "@rakazo/db";
import {
  modelCredentialProviderFilter,
  modelRoleTarget,
  readSpacePolicy,
  runAsSystem,
  spaceOwnerUserId,
} from "@rakazo/db";
import type { RouterDeps } from "../router.js";
import { modelSetup } from "../routes/shared.js";

/**
 * The actor's active compatible bot, routine and role pins on `modelId`. Role rows come from the
 * account's models (spaceId null) and from the Spaces that override them.
 */
async function dynamicModelPins(
  deps: RouterDeps,
  actor: Actor,
  modelId: string | { notIn: string[] },
  provider = OPENAI_COMPATIBLE_PROVIDER_ID,
) {
  const where = { userId: actor.userId, modelId };
  // A server's image and video aliases need not be enabled for chat.
  const chatRoles = { ...where, provider, role: { notIn: MediaModelRoleSchema.options } };
  const pin = { spaceId: true, modelId: true } as const;
  const role = { modelId: true, role: true, position: true, credentialId: true } as const;
  // A connection is the account's, so its pins are checked in every Space it is used in.
  const [bots, routines, accountRoles, spaceRoles] = await runAsSystem(
    "model pins across the account's Spaces",
    () =>
      Promise.all([
        deps.prisma.bot.findMany({
          where: { ...where, archivedAt: null, modelProvider: provider },
          select: { ...pin, name: true, modelCredentialId: true },
        }),
        deps.prisma.routine.findMany({
          where: { ...where, modelProvider: provider, bot: { archivedAt: null } },
          select: { ...pin, name: true },
        }),
        deps.prisma.userModelRoleChoice.findMany({ where: chatRoles, select: role }),
        deps.prisma.spaceModelRoleChoice.findMany({
          where: {
            ...chatRoles,
            spaceMember: { settingOverrides: { some: { setting: "models" } } },
          },
          select: { ...role, spaceId: true },
        }),
      ]),
  );
  return {
    named: [
      ...bots.map(({ modelCredentialId, ...bot }) => ({ ...bot, credentialId: modelCredentialId })),
      ...routines,
    ],
    backups: [...accountRoles.map((row) => ({ ...row, spaceId: null })), ...spaceRoles],
  };
}

type ModelPinRow = { spaceId: string | null; modelId: string | null; credentialId?: string | null };

/** Refusal naming the bots and routines (plus "backup models") left on a dropped model. */
function refuseModelPins(
  pins: { named: Array<ModelPinRow & { name: string }>; backups: ModelPinRow[] },
  dangling: (row: ModelPinRow) => boolean,
) {
  const names = pins.named.filter(dangling).map((row) => row.name);
  if (pins.backups.some(dangling)) names.push("backup models");
  if (names.length === 0) return;
  throw new ORPCError("BAD_REQUEST", {
    message: `In use by ${[...new Set(names)].join(", ")}. Pick another model for them first.`,
  });
}

/** Refuse only pins that runtime selection cannot serve after this connection save. */
export async function assertNoDanglingModelPins(
  deps: RouterDeps,
  actor: Actor,
  connection: { id: string; provider?: string },
  secret: ReturnType<typeof parseModelSecret>,
  actorDefault: string,
  replacingMainDefault?: { spaceId: string | null },
) {
  const provider = connection.provider ?? OPENAI_COMPATIBLE_PROVIDER_ID;
  const stored =
    secret.kind === "openai_compatible" || secret.kind === "cli"
      ? (secret.enabledModelIds ?? [])
      : [];
  const rawPins = await dynamicModelPins(deps, actor, { notIn: stored }, provider);
  const pins = replacingMainDefault
    ? {
        ...rawPins,
        backups: rawPins.backups.filter(
          (row) =>
            !(
              row.role === "main" &&
              row.position === 0 &&
              row.spaceId === replacingMainDefault.spaceId
            ),
        ),
      }
    : rawPins;
  // The connection's own model is the account's, so it stays enabled in every Space.
  const defaultModel = usableModelId(actorDefault);
  const dangling = new Set<ModelPinRow>();
  for (const row of [...pins.named, ...pins.backups] as ModelPinRow[]) {
    if (!row.modelId || row.modelId === defaultModel) continue;
    // A row pinned to a connection runs only there.
    if (row.credentialId) {
      if (row.credentialId === connection.id) dangling.add(row);
      continue;
    }
    // Which connection serves a model is the account's choice, the same in every Space.
    const selected = await findConnectedModelCredential(
      deps.prisma,
      deps.secrets,
      actor,
      provider,
      row.modelId,
      { replacement: { credentialId: connection.id, secret, defaultModel } },
    );
    if (selected?.id === connection.id || !selected) dangling.add(row);
  }
  refuseModelPins(pins, (row) => dangling.has(row));
}

/**
 * `models.setDefault` on an openai-compatible connection: a listed secret only accepts an
 * effective id. It changes the connection's own model and never the secret, so the only pins
 * it can strand are pins on an outgoing default that is outside the stored list.
 */
export async function assertCompatibleDefaultChange(
  deps: RouterDeps,
  actor: Actor,
  modelId: string,
  thinking: { enabledModelIds?: string[]; storedEnabledModelIds?: string[] },
) {
  const requested = modelId.trim();
  const enabled = thinking.enabledModelIds ?? [];
  const stored = thinking.storedEnabledModelIds;
  if (stored && !enabled.includes(requested)) {
    throw new ORPCError("BAD_REQUEST", { message: "Unknown model for that provider" });
  }
  const outgoing = enabled.find((id) => id !== requested && !stored?.includes(id));
  if (!outgoing) return;
  const [pins, target] = await Promise.all([
    dynamicModelPins(deps, actor, outgoing),
    modelRoleTarget(deps.prisma, actor),
  ]);
  const replacedSpaceId = target.scope === "space" ? actor.spaceId : null;
  // The main model's own row is the choice being replaced, not a pin left behind.
  refuseModelPins(
    {
      ...pins,
      backups: pins.backups.filter(
        (row) => !(row.role === "main" && row.position === 0 && row.spaceId === replacedSpaceId),
      ),
    },
    () => true,
  );
}

export function disconnectedModelChoices(
  userId: string,
  provider: ReturnType<typeof modelCredentialProviderFilter>,
  credentialIds: string[],
  lastConnection: boolean,
) {
  return {
    userId,
    provider,
    OR: [
      { credentialId: { in: credentialIds } },
      // Legacy choices without a funding pin ran on the provider's last connection.
      ...(lastConnection ? [{ credentialId: null, creditOfferingId: null }] : []),
    ],
  };
}

const firstNames = (rows: { name: string }[]) =>
  rows.slice(0, MAX_MODEL_DISCONNECT_NAMES).map((row) => row.name);

/**
 * What happens in one Space to the bots and routines of a member whose last connection to a
 * provider goes: nothing changes, the main model answers for bots on no fixed connection, or
 * neither can be promised.
 */
async function spaceAfterDisconnect(
  deps: RouterDeps,
  actor: Actor,
  input: { provider: string; credentialId: string },
): Promise<"unchanged" | "owner" | "main" | "stops"> {
  const provider = canonicalPiProviderId(input.provider);
  const locked = (await readSpacePolicy(deps.prisma, actor.spaceId)).model;
  // A locked model runs on the member's own connection, whatever their bots were set to.
  if (locked) return canonicalPiProviderId(locked.provider) === provider ? "stops" : "unchanged";
  const ownerId = await spaceOwnerUserId(deps.prisma, actor.spaceId);
  if (ownerId && ownerId !== actor.userId && !connectablePersonalCli(input.provider)) {
    const owned = await deps.prisma.userModelCredential.findFirst({
      where: { userId: ownerId, provider: modelCredentialProviderFilter(input.provider) },
      select: { id: true },
    });
    // The Space owner's connection to the same provider serves the same models, but another
    // custom server may not.
    if (owned) return provider === OPENAI_COMPATIBLE_PROVIDER_ID ? "stops" : "owner";
  }
  const { main, needsModel } = await modelSetup(deps, actor);
  if (needsModel || main?.credential?.id === input.credentialId) return "stops";
  return !main?.credential ||
    (await hasReadyModelCredential(deps.prisma, deps.secrets, actor, main.provider, main.modelId, {
      credentialId: main.credential.userId === actor.userId ? main.credential.id : undefined,
    }))
    ? "main"
    : "stops";
}

async function afterLastConnection(
  deps: RouterDeps,
  actor: Actor,
  input: { provider: string; credentialId: string },
  where: { bots: Prisma.BotWhereInput; routines: Prisma.RoutineWhereInput },
): Promise<NonNullable<ModelDisconnectPreview["lastConnection"]>> {
  const orderBy = { name: "asc" } as const;
  const [bots, routines] = await Promise.all([
    deps.prisma.bot.findMany({
      where: where.bots,
      select: { name: true, spaceId: true, modelCredentialId: true },
      orderBy,
    }),
    deps.prisma.routine.findMany({
      where: where.routines,
      select: { name: true, spaceId: true },
      orderBy,
    }),
  ]);
  const outcomes = new Map(
    await Promise.all(
      [...new Set([...bots, ...routines].map((row) => row.spaceId))].map(
        async (spaceId) =>
          [spaceId, await spaceAfterDisconnect(deps, { ...actor, spaceId }, input)] as const,
      ),
    ),
  );
  const fallsBack = bots.filter(
    (bot) => !bot.modelCredentialId && outcomes.get(bot.spaceId) === "main",
  );
  const stops = [
    ...bots.filter((bot) => {
      const outcome = outcomes.get(bot.spaceId);
      return outcome === "stops" || (bot.modelCredentialId && outcome !== "unchanged");
    }),
    // A routine with its own model never moves to the main one.
    ...routines.filter((routine) => {
      const outcome = outcomes.get(routine.spaceId);
      return outcome === "stops" || outcome === "main";
    }),
  ];
  return {
    fallsBack: { names: firstNames(fallsBack), total: fallsBack.length },
    stops: { names: firstNames(stops), total: stops.length },
  };
}

export async function modelDisconnectPreview(
  deps: RouterDeps,
  actor: Actor,
  input: { provider: string; credentialId: string },
): Promise<ModelDisconnectPreview> {
  const provider = modelCredentialProviderFilter(input.provider);
  const connections = await deps.prisma.userModelCredential.findMany({
    where: { userId: actor.userId, provider },
    select: { id: true },
  });
  if (!connections.some((row) => row.id === input.credentialId)) {
    return { mainModel: false, otherChoice: false, usedBy: [], usedByTotal: 0 };
  }
  const last = connections.length === 1;
  const roles = disconnectedModelChoices(actor.userId, provider, [input.credentialId], last);
  const position = { role: true, position: true } as const;
  // Only the first names are sent, so only those are read; the total is counted.
  const named = {
    select: { name: true },
    orderBy: { name: "asc" },
    take: MAX_MODEL_DISCONNECT_NAMES,
  } as const;
  // The owning member can see their bots and routines across their current Spaces.
  const pinned = {
    userId: actor.userId,
    modelProvider: provider,
    space: { memberships: { some: { userId: actor.userId } } },
  };
  const bots = { ...pinned, archivedAt: null };
  const routines = { ...pinned, active: true, bot: { archivedAt: null } };
  // A connection is the account's, so its uses are read in every Space it serves.
  const [accountRoles, spaceRoles, botNames, routineNames, botCount, routineCount, lastConnection] =
    await runAsSystem("what disconnecting a model connection takes with it", () =>
      Promise.all([
        deps.prisma.userModelRoleChoice.findMany({ where: roles, select: position }),
        deps.prisma.spaceModelRoleChoice.findMany({ where: roles, select: position }),
        last ? deps.prisma.bot.findMany({ where: bots, ...named }) : [],
        last ? deps.prisma.routine.findMany({ where: routines, ...named }) : [],
        deps.prisma.bot.count({ where: bots }),
        deps.prisma.routine.count({ where: routines }),
        last ? afterLastConnection(deps, actor, input, { bots, routines }) : undefined,
      ]),
    );
  const served = [...accountRoles, ...spaceRoles];
  const runsMain = (row: { role: string; position: number }) =>
    row.role === "main" && row.position === 0;
  return {
    mainModel: served.some(runsMain),
    otherChoice: served.some((row) => !runsMain(row)),
    usedBy: firstNames([...botNames, ...routineNames]),
    usedByTotal: botCount + routineCount,
    ...(lastConnection ? { lastConnection } : {}),
  };
}

/** A routine may only name a model the space has connected. */
export async function assertRoutineModel(
  deps: RouterDeps,
  actor: Actor,
  model: { modelProvider?: string | null; modelId?: string | null },
  codexCatalog: CodexLiveCatalog,
) {
  if (!model.modelProvider || !model.modelId) return;
  assertModelProviderAllowed(model.modelProvider);
  if (
    model.modelProvider === CLAUDE_CODE_PROVIDER_ID &&
    !deps.billing?.modelCreditsEnabled &&
    !deps.billing?.prepaidEnabled &&
    deps.env.deploymentModelConfigured &&
    deps.env.defaultProvider === CLAUDE_CODE_PROVIDER_ID
  ) {
    const refusal = await personalCliAccessCheck({ prisma: deps.prisma, billingEnabled: false })();
    if (refusal) throw new ORPCError("BAD_REQUEST", { message: refusal });
    if (
      !claudeCodeCatalogEntries(deps.env.defaultModel).some((entry) => entry.id === model.modelId)
    ) {
      throw new ORPCError("BAD_REQUEST", { message: "Unknown model for Claude Code." });
    }
    return;
  }
  if (connectablePersonalCli(model.modelProvider)) {
    await assertPersonalCliAvailable(model.modelProvider, {
      prisma: deps.prisma,
      billingEnabled: deps.billing?.modelCreditsEnabled,
      ...deps.personalCli,
    });
  }
  const message = await validateConnectedModelChoice(
    deps.prisma,
    deps.secrets,
    actor,
    model.modelProvider,
    model.modelId,
    { codexCatalog },
  );
  if (message) throw new ORPCError("BAD_REQUEST", { message });
}
