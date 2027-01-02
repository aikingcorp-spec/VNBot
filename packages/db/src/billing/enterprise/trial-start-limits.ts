// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import { randomBytes, randomUUID } from "node:crypto";
import type { TrialStartLimits } from "@rakazo/contracts/commerce";
import { DAY_MS } from "@rakazo/core";
import { getLogger } from "@rakazo/logging";
import { advisoryLock, trialStartLock } from "../../database/advisory-locks.js";
import type { Prisma, PrismaClient } from "../../database/client.js";
import { rowLockClause } from "../../database/row-locks.js";
import { runAsSystemInTransaction } from "../../database/row-security.js";
import { boundLockWaits } from "../billing.js";

type Layer = "device" | "network" | "recognized";
/** Why the device check could not name a device. Counted, never a reason to refuse. */
type TrialDeviceSkip =
  | "missing"
  | "unavailable"
  | "replayed"
  | "stale"
  | "origin"
  | "low-confidence"
  | "reused";
export type TrialDevice =
  | { key: string; skipped?: never }
  | { key?: never; skipped: TrialDeviceSkip };
export type TrialStart = {
  config: TrialStartLimits;
  deviceKey?: string;
  newDeviceKey?: string;
  network?: { key: string; family: 4 | 6 };
  /** Present only when the deployment checks devices. */
  recognized?: TrialDevice;
};

type Decision = {
  reference?: string;
  deviceKey?: string;
  networkKey?: string;
  networkExpiresAt?: Date;
  recognizedKey?: string;
};

type Outcome = "allowed" | "would-refuse" | "refused";
type Check = {
  layer: Layer;
  mode: "observe" | "enforce";
  key?: string;
  limit?: number;
  skipped?: TrialDeviceSkip;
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
  const { config, network, deviceKey, newDeviceKey, recognized } = start;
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
  if (recognized && config.recognized && config.recognized.mode !== "off")
    checks.push({
      layer: "recognized",
      mode: config.recognized.mode,
      limit: config.recognized.limit,
      key: recognized.key,
      skipped: recognized.skipped,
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
      if (phase === "grant") await advisoryLock(tx, trialStartLock(layer, key));
      const exemption = await tx.trialLimitExemption.findFirst({
        where: { layer, subjectKey: key, remaining: { gt: 0 }, expiresAt: { gt: now } },
        orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
        select: { id: true },
      });
      const count = await tx.phoneTrialGrant.count({
        where:
          layer === "device"
            ? { deviceKey: key }
            : layer === "recognized"
              ? { recognizedKey: key }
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
          recognizedKey: refused.find(({ check }) => check.layer === "recognized")?.check.key,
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
      if (config.recognized && config.recognized.mode !== "off")
        decision.recognizedKey = recognized?.key;
    }
    for (const { check, outcome } of outcomes) {
      // A skipped check is counted in both phases, so the operator sees how often it did nothing.
      if (phase !== "grant" && outcome !== "refused" && !check.skipped) continue;
      const recorded = check.skipped ? `skipped-${check.skipped}` : outcome;
      await tx.$executeRaw`INSERT INTO trial_limit_outcomes ("day", "layer", "outcome", "unknown")
        VALUES (${now.toISOString().slice(0, 10)}::date, ${check.layer}, ${recorded}, ${!check.key})`;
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

/** True when this account is the only one to have used the event. */
export async function claimTrialDeviceEvent(
  prisma: PrismaClient,
  event: { eventKey: string; userId: string; expiresAt: Date },
) {
  return prisma.$transaction((tx) =>
    runAsSystemInTransaction(tx, "claim a trial device event", async () => {
      await boundLockWaits(tx);
      // The no-op update makes the insert answer with the row that is already there.
      const [row] = await tx.$queryRaw<{ userId: string }[]>`
        INSERT INTO trial_device_events ("eventKey", "userId", "expiresAt")
        VALUES (${event.eventKey}, ${event.userId}, ${event.expiresAt})
        ON CONFLICT ("eventKey") DO UPDATE SET "eventKey" = excluded."eventKey"
        RETURNING "userId"
      `;
      return row?.userId === event.userId;
    }),
  );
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
          select: { deviceKey: true, networkKey: true, recognizedKey: true },
        }));
      const subjectKey = input.networkKey ?? (refusal ? refusal[`${input.layer}Key`] : undefined);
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
        LIMIT 500 ${rowLockClause("update", { wait: "skipLocked" })}
      )`;
      await tx.trialLimitCase.deleteMany({ where: { expiresAt: { lte: now } } });
      await tx.trialLimitExemption.deleteMany({ where: { expiresAt: { lte: now } } });
      await tx.phoneVerificationChallenge.updateMany({
        where: { expiresAt: { lte: now }, recognizedKey: { not: null } },
        data: { recognizedKey: null },
      });
      // Past every window that counts it, a challenge only keeps a phone number readable.
      await tx.phoneVerificationChallenge.deleteMany({ where: { expiresAt: { lte: idle } } });
      await tx.trialDeviceEvent.deleteMany({ where: { expiresAt: { lte: now } } });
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
          { day: string; layer: Layer; outcome: string; unknown: boolean; count: number }[]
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
