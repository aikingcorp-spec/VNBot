import type { ComputerRef, JobPublisher, SandboxProvider } from "@rakazo/adapter-kit";
import { computerAllowanceCheckJob, SandboxAllowanceUsedError } from "@rakazo/adapter-kit";
import {
  COMPUTER_ALLOWANCE_USED_ERROR,
  ComputerSizeSchema,
  computerCreditMicros,
  PREPAID_COMPUTER_EXHAUSTED,
  PREPAID_COMPUTER_EXPIRED,
  SANDBOX_HOURLY_COST_MICROS,
  SANDBOX_SIZE_HOURLY_COST_MICROS,
} from "@rakazo/contracts";
import type { Prisma } from "@rakazo/db";
import {
  computerCreditWallet,
  MICROS_PER_DOLLAR,
  runAsSystem,
  runAsSystemInTransaction,
  sandboxAllowancePlan,
  sandboxRunHours,
  sandboxRuns,
} from "@rakazo/db";
import { sandboxKindCapabilities } from "./sandbox-kind-capabilities.js";

type AllowanceDeps = { prisma: Prisma.TransactionClient; sandbox: SandboxProvider };

/** Host computers and ones on the owner's own provider account cost the deployment nothing. */
export function sandboxHourlyCostMicros(
  sandbox: Pick<SandboxProvider, "billsWhileRunning">,
  computer: Pick<ComputerRef, "kind" | "ownConnection"> & { size?: string | null },
): number {
  if (computer.ownConnection || sandboxKindCapabilities(computer.kind).runsOnUserMachine) return 0;
  if (!sandbox.billsWhileRunning?.(computer)) return 0;
  const size = ComputerSizeSchema.safeParse(computer.size).data;
  if (size === "small")
    return (
      sandboxKindCapabilities(computer.kind).smallComputer?.hourlyCostMicros ??
      SANDBOX_HOURLY_COST_MICROS
    );
  const rates = sandboxKindCapabilities(computer.kind).hourlyCostMicros;
  if (rates) return rates[size ?? "standard"];
  return size ? SANDBOX_SIZE_HOURLY_COST_MICROS[size] : SANDBOX_HOURLY_COST_MICROS;
}

/** Standard-hour equivalents keep the allowance and its breakdown in the same units. */
export function sandboxDisplayedHourMicros(sandbox: SandboxProvider): number {
  const capabilities = sandboxKindCapabilities(sandbox.describe().id);
  return capabilities.sizedUsage
    ? (capabilities.hourlyCostMicros?.standard ?? SANDBOX_SIZE_HOURLY_COST_MICROS.standard)
    : SANDBOX_HOURLY_COST_MICROS;
}

/**
 * This period's computer allowance and spend, in micro-dollars; null when it has no limit. Gifted
 * and bought credits raise the limit; `recordPeriod` keeps the plan period
 * they are counted in.
 */
export async function sandboxAllowance(
  deps: { prisma: Prisma.TransactionClient; sandbox: Pick<SandboxProvider, "billsWhileRunning"> },
  organizationId: string,
  now = new Date(),
  recordPeriod = false,
  balanceAt = now,
): Promise<{
  limitMicros: number;
  usedMicros: number;
  resetsAt: Date | null;
  prepaidEndsAt?: Date;
  creditCents?: number;
  /** Set once the organization was given or bought credits. The plan's own part is `planMicros`. */
  wallet?: {
    planMicros: number;
    planLeftMicros: number;
    giftMicros: number;
    boughtMicros: number;
    boughtByOrder: Map<string, number>;
    giftExpiresAt: Date | null;
  };
} | null> {
  const plan = await sandboxAllowancePlan(deps.prisma, organizationId, now);
  if (plan === null) return null;
  const usedMicros = (await sandboxRunHours(deps.prisma, organizationId, plan.since, now)).reduce(
    (sum, run) => sum + run.hours * sandboxHourlyCostMicros(deps.sandbox, run),
    0,
  );
  // Configured allowances may carry fractions of a cent; the ledger counts whole micros.
  const planMicros = Math.round((plan.limitCents * MICROS_PER_DOLLAR) / 100);
  // Credits beyond the plan wait while no plan is running.
  const wallet =
    plan.creditCents !== undefined && plan.prepaidEndsAt && plan.prepaidEndsAt > now
      ? await computerCreditWallet(deps.prisma, {
          organizationId,
          plan: {
            since: plan.since,
            endsAt: plan.prepaidEndsAt,
            limitMicros: planMicros - plan.extraCents * 10_000,
            monthlyFrom: plan.monthlyFrom,
          },
          use: async (since) =>
            (await sandboxRuns(deps.prisma, organizationId, since, now)).map((run) => ({
              from: run.startedAt,
              until: run.endedAt ?? now,
              rate: sandboxHourlyCostMicros(deps.sandbox, run) / 3_600_000,
            })),
          record: recordPeriod,
          balanceAt,
          now,
        })
      : null;
  return {
    // With more credits the limit is what was used and what is left, whoever paid for it.
    limitMicros: wallet
      ? Math.round(usedMicros + wallet.planLeftMicros + wallet.giftMicros + wallet.boughtMicros)
      : planMicros,
    ...(wallet && { wallet }),
    usedMicros: Math.round(usedMicros),
    resetsAt: plan.resetsAt,
    ...(plan.prepaidEndsAt && { prepaidEndsAt: plan.prepaidEndsAt }),
    ...(plan.creditCents !== undefined && { creditCents: plan.creditCents }),
  };
}

/** Whole hours, or tenths under one hour, so time that is left never reads as zero. */
export function sandboxHoursLeft(
  allowance: { limitMicros: number; usedMicros: number },
  hourMicros = SANDBOX_HOURLY_COST_MICROS,
): number {
  const hours = Math.max(0, allowance.limitMicros - allowance.usedMicros) / hourMicros;
  return hours >= 1 ? Math.floor(hours) : Math.floor(hours * 10) / 10;
}

function remainingBeforeExhausted(allowance: {
  limitMicros: number;
  usedMicros: number;
  creditCents?: number;
}) {
  // A full credit can still be used. The first whole micro below it exhausts the allowance.
  const minimum =
    allowance.creditCents === undefined ? 1 : computerCreditMicros(allowance.creditCents);
  return Math.max(0, allowance.limitMicros - allowance.usedMicros - (minimum - 1));
}

/** The budget and start refusal for this computer, or null when it is unmetered. */
export async function computerAllowance(
  deps: AllowanceDeps,
  computer: { spaceId: string; kind: string; ownConnection?: boolean },
) {
  if (sandboxHourlyCostMicros(deps.sandbox, computer) === 0) return null;
  const space = await deps.prisma.space.findUnique({
    where: { id: computer.spaceId },
    select: { organizationId: true },
  });
  if (!space) return null;
  const allowance = await sandboxAllowance(deps, space.organizationId, new Date(), true);
  if (!allowance) return null;
  const refusal =
    remainingBeforeExhausted(allowance) > 0
      ? null
      : !allowance.prepaidEndsAt
        ? COMPUTER_ALLOWANCE_USED_ERROR
        : allowance.prepaidEndsAt.getTime() <= Date.now()
          ? PREPAID_COMPUTER_EXPIRED
          : PREPAID_COMPUTER_EXHAUSTED;
  return { ...allowance, organizationId: space.organizationId, refusal };
}

/** Provisioning can outlast a prepaid balance. Recheck under the organization's slot lock. */
export async function checkActivationAllowance(
  tx: Prisma.TransactionClient,
  sandbox: SandboxProvider,
  spaceId: string,
  ref: ComputerRef,
) {
  const current = await runAsSystemInTransaction(
    tx,
    "check shared credits before computer activation",
    () =>
      computerAllowance(
        { prisma: tx, sandbox },
        { spaceId, kind: ref.kind, ownConnection: ref.ownConnection },
      ),
  );
  if (current?.refusal) throw new SandboxAllowanceUsedError(current.refusal);
}

export async function sandboxAllowanceUsedUp(
  deps: AllowanceDeps,
  computer: { spaceId: string; kind: string; ownConnection?: boolean },
) {
  return Boolean((await computerAllowance(deps, computer))?.refusal);
}

export async function scheduleAllowanceDeadlines(
  deps: AllowanceDeps & { jobs: JobPublisher },
  allowance: NonNullable<Awaited<ReturnType<typeof computerAllowance>>>,
) {
  if (!allowance.prepaidEndsAt) return;
  const running = await runAsSystem(
    "schedule computer stops across the prepaid organization's Spaces",
    () =>
      deps.prisma.computer.findMany({
        where: {
          space: { organizationId: allowance.organizationId },
          state: "running",
          pausePending: false,
          ownConnection: false,
        },
        select: { id: true, kind: true, runningSize: true },
      }),
  );
  const billed = running
    .map((c) => ({
      id: c.id,
      rate: sandboxHourlyCostMicros(deps.sandbox, { kind: c.kind, size: c.runningSize }),
    }))
    .filter((c) => c.rate > 0);
  const hourly = billed.reduce((sum, c) => sum + c.rate, 0);
  if (!hourly) return;
  const remaining = remainingBeforeExhausted(allowance);
  const at = new Date(
    Math.min(
      allowance.prepaidEndsAt.getTime(),
      allowance.wallet?.giftExpiresAt?.getTime() ?? Infinity,
      Date.now() + Math.ceil((remaining * 3600000) / hourly),
    ),
  );
  await Promise.all(billed.map(({ id }) => deps.jobs.enqueue(computerAllowanceCheckJob(id, at))));
}
