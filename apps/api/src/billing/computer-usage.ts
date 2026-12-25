import type { RealtimeFanout, SandboxProvider } from "@rakazo/adapter-kit";
import {
  sandboxAllowance,
  sandboxDisplayedHourMicros,
  sandboxHourlyCostMicros,
  sandboxKindsWhere,
} from "@rakazo/adapters";
import type { Actor, ComputerSize, ComputerSizeSetting, SettingsScope } from "@rakazo/contracts";
import {
  ComputerSizeSchema,
  creditBalances,
  creditsFromMicros,
  prepaidComputerSizes,
  spendableCredits,
} from "@rakazo/contracts";
import { prepaidConfig } from "@rakazo/contracts/commerce-config.server";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  allowedComputerSizes,
  COMPUTER_SIZE_PLAN_SELECT,
  effectiveComputerSize,
  isSpaceOwner,
  planComputerSize,
  publishOrganizationChange,
  runAsSystem,
  sandboxAllowancePlan,
  sandboxRunHoursByComputer,
  visibleBotWhere,
} from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { computerBackupWarning } from "../computers/computer-status.js";

const sizedKinds = () => sandboxKindsWhere((capabilities) => capabilities.sizedUsage === true);

async function planSizes(prisma: PrismaClient, organizationId: string) {
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: COMPUTER_SIZE_PLAN_SELECT,
  });
  return allowedComputerSizes(organization);
}

/** A size saved for an account or Space. One no longer offered reads as never chosen, and says so. */
function storedChoice(stored: string | null, column: string): ComputerSize | null {
  if (stored === null) return null;
  const size = ComputerSizeSchema.safeParse(stored);
  if (size.success) return size.data;
  getLogger().warn("unknown saved computer size", { column, stored });
  return null;
}

/**
 * A saved account or Space size as the choice to show. A size a covered computer kept for itself
 * still wins at start, so while one is kept the setting shows it and reads as unchosen: picking
 * any size then saves and clears it.
 */
function sizeSetting(
  saved: ComputerSize | null,
  kept: ComputerSize | undefined,
  available: ComputerSize[],
  canManage: boolean,
): ComputerSizeSetting {
  const shown = kept ?? saved;
  return {
    savedSize: kept ? null : saved,
    size: shown && effectiveComputerSize(shown, available),
    available,
    canManage,
  };
}

/** The sized computers kept for the user in Spaces they still belong to, across all of them. */
const accountComputers = (userId: string, space: { computerSize?: null } = {}) => ({
  userId,
  kind: { in: sizedKinds() },
  space: { memberships: { some: { userId } }, ...space },
});

/** The organizations that run a computer the account's size covers. */
async function accountOrganizationIds(prisma: PrismaClient, userId: string): Promise<string[]> {
  const computers = await accountComputerRows(prisma, userId);
  return [...new Set(computers.map(({ space }) => space.organizationId))];
}

function accountComputerRows(prisma: PrismaClient, userId: string) {
  return runAsSystem("read the computers an account's size covers", () =>
    prisma.computer.findMany({
      where: accountComputers(userId),
      select: { size: true, space: { select: { organizationId: true, computerSize: true } } },
    }),
  );
}

/** The largest size one of these computers kept for itself, which still wins where it applies. */
function largestKept(computers: readonly { size: string }[]): ComputerSize | undefined {
  return ComputerSizeSchema.options.findLast((size) =>
    computers.some((computer) => computer.size === size && size !== "standard"),
  );
}

/**
 * The size the user's bots' computers start at in every Space that sets none of its own. The
 * choices are what the plan behind any of those computers allows; each still runs within its own.
 */
async function readAccountComputerSize(
  prisma: PrismaClient,
  userId: string,
): Promise<ComputerSizeSetting | null> {
  const [user, computers] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { computerSize: true } }),
    accountComputerRows(prisma, userId),
  ]);
  if (!user || computers.length === 0) return null;
  const organizations = await prisma.organization.findMany({
    where: { id: { in: [...new Set(computers.map(({ space }) => space.organizationId))] } },
    select: COMPUTER_SIZE_PLAN_SELECT,
  });
  if (!organizations.length) return null;
  // Trials only offer Small. A paid computer can use the account's wider choice,
  // while trial computers still start at Small.
  const plans = organizations.map((organization) => allowedComputerSizes(organization));
  const paid = plans.filter((sizes) => sizes.length > 1 || sizes[0] !== "small");
  const offered = new Set((paid.length ? paid : plans).flat());
  const available = ComputerSizeSchema.options.filter((size) => offered.has(size));
  const setting = sizeSetting(
    storedChoice(user.computerSize, "user.computerSize"),
    largestKept(computers.filter(({ space }) => space.computerSize === null)),
    available,
    true,
  );
  // An account always has a size; never chosen, it is Standard.
  return { ...setting, size: setting.size ?? effectiveComputerSize("standard", available) };
}

/** The size this Space's computers start at instead of their owners' own; null follows them. */
async function readSpaceComputerSize(
  prisma: PrismaClient,
  organizationId: string,
  spaceId: string,
  canManage: boolean,
): Promise<ComputerSizeSetting | null> {
  const [available, space, computers] = await Promise.all([
    planSizes(prisma, organizationId),
    prisma.space.findFirst({
      where: { id: spaceId, organizationId },
      select: { computerSize: true },
    }),
    prisma.computer.findMany({
      where: { spaceId, kind: { in: sizedKinds() } },
      select: { size: true },
    }),
  ]);
  if (!space || computers.length === 0) return null;
  return sizeSetting(
    storedChoice(space.computerSize, "spaces.computerSize"),
    largestKept(computers),
    available,
    canManage,
  );
}

/**
 * Saves the account's size. Computers it covers drop a size chosen for them alone, so from their
 * next start they follow it.
 */
async function saveAccountComputerSize(
  prisma: PrismaClient,
  userId: string,
  size: ComputerSize,
): Promise<string[]> {
  const current = await readAccountComputerSize(prisma, userId);
  if (!current) throw new ClientError("NOT_FOUND", "No computer to size");
  if (!current.available.includes(size))
    throw new ClientError("BAD_REQUEST", "Your plan does not include this computer size");
  await runAsSystem("size the computers an account covers", () =>
    prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { computerSize: size } });
      await tx.computer.updateMany({
        where: accountComputers(userId, { computerSize: null }),
        data: { size: "standard" },
      });
    }),
  );
  return accountOrganizationIds(prisma, userId);
}

/** Saves the Space's size, or with null returns it to its members' own. */
async function saveSpaceComputerSize(
  prisma: PrismaClient,
  organizationId: string,
  spaceId: string,
  size: ComputerSize | null,
): Promise<void> {
  if (size && !(await planSizes(prisma, organizationId)).includes(size))
    throw new ClientError("BAD_REQUEST", "Your plan does not include this computer size");
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.space.updateMany({
      where: { id: spaceId, organizationId },
      data: { computerSize: size },
    });
    if (count === 0) throw new ClientError("NOT_FOUND", "Space not found");
    await tx.computer.updateMany({
      where: { spaceId, kind: { in: sizedKinds() } },
      data: { size: "standard" },
    });
  });
}

/** Size choices span Spaces, but the computers named with them stay in the active Space. */
async function visibleSizedComputers(prisma: PrismaClient, actor: Actor, scope: SettingsScope) {
  const { userId, spaceId } = actor;
  const visible = {
    spaceId,
    archivedAt: null,
    ...visibleBotWhere(userId, await isSpaceOwner(prisma, actor)),
  };
  const bot = { id: true, name: true };
  return prisma.computer.findMany({
    where: {
      spaceId,
      space: { memberships: { some: { userId } } },
      ...(scope === "account" && { userId }),
      kind: { in: sizedKinds() },
      OR: [
        { scope: { in: ["team", "dedicated"] } },
        { scope: "member", userId, memberBot: { ...visible, conversationMode: "private" } },
      ],
      AND: [
        {
          OR: [{ backupSkippedReason: { not: null } }, { state: "running", ownConnection: false }],
        },
      ],
    },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      scope: true,
      state: true,
      ownConnection: true,
      runningSize: true,
      backupSkippedReason: true,
      backupSkippedLimit: true,
      backupSkippedSize: true,
      bots: {
        where: { ...visible, conversationMode: "shared" },
        orderBy: { createdAt: "asc" },
        take: 1,
        select: bot,
      },
      memberBot: { select: bot },
    },
  });
}

type VisibleComputers = Awaited<ReturnType<typeof visibleSizedComputers>>;

function visibleBackupWarnings(computers: VisibleComputers) {
  return computers.flatMap((computer) => {
    const { backupWarning } = computerBackupWarning(computer);
    if (!backupWarning) return [];
    const name = computer.scope === "member" ? computer.memberBot?.name : computer.bots[0]?.name;
    if (computer.scope !== "team" && !name) return [];
    return [
      { id: computer.id, name: computer.scope === "team" ? null : (name ?? null), backupWarning },
    ];
  });
}

/** Running computers that will start at another size, so restarting one applies it now. */
async function pendingRestarts(prisma: PrismaClient, computers: VisibleComputers) {
  const restarts = await Promise.all(
    computers.map(async (computer) => {
      if (computer.state !== "running" || computer.ownConnection) return [];
      const running = ComputerSizeSchema.safeParse(computer.runningSize).data;
      const bot = computer.scope === "member" ? computer.memberBot : computer.bots[0];
      if (!running || !bot) return [];
      const nextSize = await planComputerSize(prisma, computer.id);
      if (nextSize === running) return [];
      const name = computer.scope === "team" ? null : bot.name;
      return [{ botId: bot.id, name, runningSize: running, nextSize }];
    }),
  );
  return restarts.flat();
}

/** The config of an organization whose prepaid plan shows computer use in credits, else null. */
async function creditPlan(prisma: PrismaClient, organizationId: string) {
  const config = prepaidConfig();
  if (!config?.creditCents) return null;
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { billing: { select: { prepaid: true } } },
  });
  return organization?.billing?.prepaid ? { config, creditCents: config.creditCents } : null;
}

/** Power levels priced in credits, from the same rates the allowance is charged at. */
async function creditChoice(
  { prisma, sandbox }: { prisma: PrismaClient; sandbox: SandboxProvider },
  computers: VisibleComputers,
  organizationId: string,
  available: ComputerSize[],
): Promise<ComputerSizeSetting["credits"] | null> {
  const plan = await creditPlan(prisma, organizationId);
  if (!plan) return null;
  const allowance = await sandboxAllowance({ prisma, sandbox }, organizationId);
  if (!allowance) return null;
  const { config, creditCents } = plan;
  const kind = sandbox.describe().id;
  const standard = prepaidComputerSizes(config, "standard");
  const offered = new Set([...standard, ...prepaidComputerSizes(config, "pro"), ...available]);
  const levels = ComputerSizeSchema.options
    .filter((size) => offered.has(size))
    .map((size) => ({
      size,
      creditsPerHour: creditsFromMicros(
        sandboxHourlyCostMicros(sandbox, { kind, size }),
        creditCents,
      ),
      ...(!available.includes(size) && {
        plan: standard.includes(size) ? ("standard" as const) : ("pro" as const),
      }),
    }));
  // A provider that does not bill by the hour has nothing to price.
  if (levels.some((level) => level.creditsPerHour <= 0)) return null;
  return {
    // Rounded balance by balance, as billing shows them.
    left: spendableCredits(creditBalances(allowance, creditCents)),
    levels,
    restarts: await pendingRestarts(prisma, computers),
  };
}

type MemberOrganization = (actor: Actor) => Promise<{ organizationId: string; isOwner: boolean }>;

export type ComputerSizes = ReturnType<typeof createComputerSizes>;

/** Size choices, where a plan prices sizes and the computer provider offers more than one. */
export function createComputerSizes(deps: {
  prisma: PrismaClient;
  /** Prices the power levels in credits. */
  sandbox: SandboxProvider | undefined;
  realtime: RealtimeFanout | undefined;
  sizable: () => boolean;
  organization: MemberOrganization;
  /** The actor's organization, refused unless they manage its billing. */
  managedOrganization: MemberOrganization;
}) {
  const { prisma, sandbox, realtime, sizable, organization, managedOrganization } = deps;
  const unavailable = () => new ClientError("NOT_FOUND", "Computer size settings are unavailable");
  return {
    /** Null where sizes cannot be chosen, or nothing the scope covers can be sized. */
    async computerSizeSetting(
      actor: Actor,
      scope: SettingsScope,
    ): Promise<ComputerSizeSetting | null> {
      if (!sizable()) return null;
      const setting =
        scope === "account"
          ? await readAccountComputerSize(prisma, actor.userId)
          : await organization(actor).then(({ organizationId, isOwner }) =>
              readSpaceComputerSize(prisma, organizationId, actor.spaceId, isOwner),
            );
      if (!setting) return null;
      const computers = await visibleSizedComputers(prisma, actor, scope);
      const backupWarnings = visibleBackupWarnings(computers);
      const shown = backupWarnings.length ? { ...setting, backupWarnings } : setting;
      if (!prepaidConfig()) return shown;
      const credits =
        sandbox &&
        (await creditChoice(
          { prisma, sandbox },
          computers,
          (
            await organization(actor)
          ).organizationId,
          setting.available,
        ));
      if (credits) return { ...shown, credits };
      // A prepaid plan without credits sets the size, so only a backup warning is left to show.
      return backupWarnings.length ? { ...shown, fixedByPlan: true } : null;
    },

    async saveComputerSizeSetting(
      actor: Actor,
      scope: SettingsScope,
      size: ComputerSize | null,
    ): Promise<void> {
      if (!sizable()) throw unavailable();
      if (
        prepaidConfig() &&
        !(await creditPlan(prisma, (await organization(actor)).organizationId))
      )
        throw unavailable();
      if (scope === "account") {
        if (!size) throw new ClientError("BAD_REQUEST", "Choose a computer size");
        // Members share these computers, and their apps show each one's size.
        const organizationIds = await saveAccountComputerSize(prisma, actor.userId, size);
        await Promise.all(
          organizationIds.map((id) =>
            publishOrganizationChange(prisma, realtime, id, [actor.userId]),
          ),
        );
        return;
      }
      const { organizationId } = await managedOrganization(actor);
      await saveSpaceComputerSize(prisma, organizationId, actor.spaceId, size);
      await publishOrganizationChange(prisma, realtime, organizationId);
    },
  };
}

export async function readComputerUsage(
  prisma: PrismaClient,
  sandbox: SandboxProvider,
  organizationId: string,
  spaceId: string,
) {
  const now = new Date();
  const plan = await sandboxAllowancePlan(prisma, organizationId, now);
  if (!plan) return { computers: [], otherHours: 0 };

  const runs = await sandboxRunHoursByComputer(prisma, organizationId, plan.since, now);
  const hoursByComputer = new Map<string, number>();
  const unit = sandboxDisplayedHourMicros(sandbox);
  for (const run of runs) {
    const { computerId, hours } = run;
    const used = (hours * sandboxHourlyCostMicros(sandbox, run)) / unit;
    if (used > 0) hoursByComputer.set(computerId, (hoursByComputer.get(computerId) ?? 0) + used);
  }
  const visible = await prisma.computer.findMany({
    where: { id: { in: [...hoursByComputer.keys()] }, spaceId },
    select: {
      id: true,
      scope: true,
      bots: {
        where: { archivedAt: null },
        orderBy: { createdAt: "asc" },
        take: 1,
        select: { name: true },
      },
      memberBot: { select: { name: true } },
    },
  });
  const computers = visible.map(({ id, scope, bots, memberBot }) => {
    const hours = hoursByComputer.get(id) ?? 0;
    hoursByComputer.delete(id);
    // A member's own computer for a private bot is one bot's, like a dedicated one.
    return scope === "team"
      ? { id, scope: "team" as const, botName: null, hours }
      : {
          id,
          scope: "dedicated" as const,
          botName: (memberBot ?? bots[0])?.name ?? null,
          hours,
        };
  });
  // The allowance spans the organization. Only name computers in the current Space.
  return {
    computers: computers.sort((a, b) => b.hours - a.hours),
    otherHours: [...hoursByComputer.values()].reduce((sum, hours) => sum + hours, 0),
  };
}
