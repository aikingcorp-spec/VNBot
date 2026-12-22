import { randomBytes, randomUUID } from "node:crypto";
import type { TrialStartLimits } from "@rakazo/contracts/commerce";
import { getLogger } from "@rakazo/logging";
import type { Prisma, PrismaClient } from "../database/client.js";
import { runAsSystemInTransaction } from "../database/row-security.js";

const DAY_MS = 86_400_000;
type Layer = "device" | "network";
export type TrialStart = {
  config: TrialStartLimits;
  deviceKey?: string;
  newDeviceKey?: string;
  network?: { key: string; family: 4 | 6 };
};

type Decision = {
  reference?: string;
  deviceKey?: string;
  networkKey?: string;
  networkExpiresAt?: Date;
};

type Outcome = "allowed" | "would-refuse" | "refused";
type Check = {
  layer: Layer;
  mode: "observe" | "enforce";
  key?: string;
  limit?: number;
};

function recordOutcome(check: Check, outcome: Outcome, now: Date, phase: "request" | "grant") {
  getLogger().info("trial start limit evaluated", {
    "trial.day": now.toISOString().slice(0, 10),
    "trial.layer": check.layer,
    "trial.outcome": outcome,
    "trial.subject": check.key ? "known" : "unknown",
    "trial.phase": phase,
  });
}

export async function checkTrialStart(
  tx: Prisma.TransactionClient,
  userId: string,
  now: Date,
  start: TrialStart | undefined,
  phase: "request" | "grant",
): Promise<Decision> {
  if (!start) return {};
  const { config, network, deviceKey, newDeviceKey } = start;
  const checks: Check[] = [];
  if (config.device && config.device.mode !== "off")
    checks.push({
      layer: "device",
      mode: config.device.mode,
      limit: config.device.limit,
      key: deviceKey,
    });
  if (config.network && config.network.mode !== "off")
    checks.push({
      layer: "network",
      mode: config.network.mode,
      limit: network?.family === 6 ? config.network.ipv6Limit : config.network.ipv4Limit,
      key: network?.key,
    });
  if (checks.length === 0) return {};

  try {
    await tx.$executeRaw`SAVEPOINT trial_start_limit`;
    const windowMs = config.windowDays * DAY_MS;
    const expiry = new Date(+now + windowMs);
    const grantedAt = { gt: new Date(+now - windowMs) };
    const cleared = await tx.trialLimitCase.findFirst({
      where: { userId, cleared: true, expiresAt: { gt: now } },
      select: { reference: true },
    });
    const outcomes: { check: Check; outcome: Outcome; exemption?: string }[] = [];
    for (const check of checks) {
      const { key, limit, layer, mode } = check;
      if (!key || limit === undefined || cleared) {
        outcomes.push({ check, outcome: "allowed" });
        continue;
      }
      if (phase === "grant")
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`trial-start:${layer}:${key}`}, 0))`;
      const exemption = await tx.trialLimitExemption.findFirst({
        where: { layer, subjectKey: key, remaining: { gt: 0 }, expiresAt: { gt: now } },
        orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
        select: { id: true },
      });
      const count = await tx.phoneTrialGrant.count({
        where:
          layer === "device"
            ? { deviceKey: key }
            : {
                networkKey: key,
                networkExpiresAt: { gt: now },
                grantedAt,
              },
      });
      outcomes.push({
        check,
        outcome:
          count < limit || exemption ? "allowed" : mode === "observe" ? "would-refuse" : "refused",
        exemption: count >= limit && exemption ? exemption.id : undefined,
      });
    }
    const refused = outcomes.filter(({ outcome }) => outcome === "refused");
    const decision: Decision = {};
    if (refused.length) {
      const reference = randomBytes(7).toString("hex");
      await tx.trialLimitCase.create({
        data: {
          reference,
          userId,
          refusedAt: now,
          expiresAt: expiry,
          deviceKey: refused.find(({ check }) => check.layer === "device")?.check.key,
          networkKey: refused.find(({ check }) => check.layer === "network")?.check.key,
        },
      });
      decision.reference = reference;
    } else if (phase === "grant") {
      if (cleared)
        await tx.trialLimitCase.updateMany({
          where: { userId, cleared: true },
          data: { cleared: false },
        });
      for (const { exemption } of outcomes)
        if (exemption)
          await tx.trialLimitExemption.update({
            where: { id: exemption },
            data: { remaining: { decrement: 1 } },
          });
      if (config.device && config.device.mode !== "off")
        decision.deviceKey = deviceKey ?? newDeviceKey;
      if (network && config.network && config.network.mode !== "off") {
        decision.networkKey = network.key;
        decision.networkExpiresAt = expiry;
      }
    }
    for (const { check, outcome } of outcomes) {
      if (phase !== "grant" && outcome !== "refused") continue;
      await tx.$executeRaw`INSERT INTO trial_limit_outcomes ("day", "layer", "outcome", "unknown")
        VALUES (${now.toISOString().slice(0, 10)}::date, ${check.layer}, ${outcome}, ${!check.key})`;
    }
    await tx.$executeRaw`RELEASE SAVEPOINT trial_start_limit`;
    return decision;
  } catch {
    // An optional rule cannot poison the transaction that issues a code or grants a trial.
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT trial_start_limit`;
    await tx.$executeRaw`RELEASE SAVEPOINT trial_start_limit`;
    getLogger().warn("trial start limit failed open", { "trial.phase": phase });
    for (const check of checks) recordOutcome(check, "allowed", now, phase);
    return {};
  }
}

export async function clearTrialLimitCase(
  prisma: PrismaClient,
  reference: string,
  now = new Date(),
) {
  return prisma.$transaction((tx) =>
    runAsSystemInTransaction(tx, "clear a trial refusal", async () => {
      const updated = await tx.trialLimitCase.updateMany({
        where: { reference, expiresAt: { gt: now } },
        data: { cleared: true },
      });
      return updated.count === 1;
    }),
  );
}

export async function exemptTrialStarts(
  prisma: PrismaClient,
  input: { layer: Layer; reference?: string; networkKey?: string; expiresAt: Date; trials: number },
  now = new Date(),
) {
  return prisma.$transaction((tx) =>
    runAsSystemInTransaction(tx, "grant a limited trial exemption", async () => {
      const refusal =
        input.reference &&
        (await tx.trialLimitCase.findFirst({
          where: { reference: input.reference, expiresAt: { gt: now } },
          select: { deviceKey: true, networkKey: true },
        }));
      const subjectKey =
        input.networkKey ??
        (refusal && (input.layer === "device" ? refusal.deviceKey : refusal.networkKey));
      if (!subjectKey) return false;
      await tx.trialLimitExemption.create({
        data: {
          id: randomUUID(),
          layer: input.layer,
          subjectKey,
          expiresAt: input.expiresAt,
          remaining: input.trials,
        },
      });
      return true;
    }),
  );
}

export async function expireTrialLimitData(prisma: PrismaClient, now = new Date()) {
  await prisma.$transaction((tx) =>
    runAsSystemInTransaction(tx, "expire trial limit data", async () => {
      await tx.phoneTrialGrant.updateMany({
        where: { networkExpiresAt: { lte: now } },
        data: { networkKey: null, networkExpiresAt: null, rewardedInviterId: null },
      });
      // Nothing on these rows limits the phone any more, so its number need not be kept.
      const idle = new Date(+now - DAY_MS);
      await tx.$executeRaw`DELETE FROM phone_code_limits WHERE "phoneNumber" IN (
        SELECT "phoneNumber" FROM phone_code_limits
        WHERE ("lockedUntil" IS NULL OR "lockedUntil" <= ${idle})
          AND NOT EXISTS (SELECT 1 FROM unnest("issuedAt") AS issued WHERE issued > ${idle})
        LIMIT 500 FOR UPDATE SKIP LOCKED
      )`;
      await tx.trialLimitCase.deleteMany({ where: { expiresAt: { lte: now } } });
      await tx.trialLimitExemption.deleteMany({ where: { expiresAt: { lte: now } } });
    }),
  );
}

export async function reportDailyTrialStarts(prisma: PrismaClient, now = new Date()) {
  const results = await prisma.$transaction((tx) =>
    runAsSystemInTransaction(
      tx,
      "summarize trial start counts",
      () =>
        tx.$queryRaw<
          { day: string; layer: Layer; outcome: Outcome; unknown: boolean; count: number }[]
        >`
        WITH recorded AS (
          DELETE FROM trial_limit_outcomes WHERE "day" < ${now.toISOString().slice(0, 10)}::date
          RETURNING "day", "layer", "outcome", "unknown"
        )
        SELECT "day"::text, "layer", "outcome", "unknown", count(*)::int AS count
        FROM recorded GROUP BY "day", "layer", "outcome", "unknown"
      `,
    ),
  );
  for (const { day, layer, outcome, unknown, count } of results)
    getLogger().info("daily trial start count", {
      "trial.day": day,
      "trial.layer": layer,
      "trial.outcome": outcome,
      "trial.subject": unknown ? "unknown" : "known",
      "trial.count": count,
    });
}
