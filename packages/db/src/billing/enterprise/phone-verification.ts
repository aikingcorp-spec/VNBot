// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import { createHmac, randomBytes, randomInt } from "node:crypto";
import { secretEquals } from "@rakazo/core/node/secret-equals";
import {
  readRateLimit,
  reserveRateLimit,
  VIETNAM_DAY_MS,
  VIETNAM_UTC_OFFSET_MS,
  vietnamDayStart,
} from "../../account/rate-limit.js";
import type { PrismaClient } from "../../database/client.js";
import { Prisma } from "../../database/client.js";
import { rowLockClause } from "../../database/row-locks.js";
import { runAsSystem, runAsSystemInTransaction } from "../../database/row-security.js";
import { boundLockWaits, markOwnersTrialUsed } from "../billing.js";
import { eligibleTrialIdentity, trialGrantHashesEnabled } from "./trial-identity.js";
import type { TrialStart } from "./trial-start-limits.js";
import { checkTrialStart } from "./trial-start-limits.js";

export const PHONE_CODE_LENGTH = 6;
export const PHONE_CODE_TTL_MS = 10 * 60 * 1000;
export const PHONE_CODE_MAX_WRONG_CHECKS = 3;
export const PHONE_CODE_RESEND_COOLDOWN_MS = 60 * 1000;
export const PHONE_CODE_MAX_PER_PHONE_HOUR = 5;
export const PHONE_CODE_MAX_PER_ACCOUNT_24H = 8;

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60_000;
const LOCKOUT_MS = 10 * 60_000;

// The insert handles first use. Each issuer and verifier then holds the same lock until commit.
async function lockPhone(tx: Prisma.TransactionClient, phoneNumber: string) {
  // One statement, so the row cannot be cleaned up between inserting and locking it.
  await tx.$executeRaw`INSERT INTO phone_code_limits ("phoneNumber") VALUES (${phoneNumber})
    ON CONFLICT ("phoneNumber") DO UPDATE SET "phoneNumber" = excluded."phoneNumber"`;
  return tx.phoneCodeLimit.findUniqueOrThrow({ where: { phoneNumber } });
}

function retryIn(until: number, now: Date) {
  return Math.max(1, Math.ceil((until - now.getTime()) / 1000));
}
const VN_MOBILE_BODY = /^[35789]\d{8}$/;

/**
 * Normalizes a Vietnamese mobile number (`0xxxxxxxxx`, `84xxxxxxxxx`, `+84xxxxxxxxx`, `0084xxxxxxxxx`)
 * to canonical E.164 (`+84xxxxxxxxx`). Returns `null` when invalid.
 */
export function normalizeVietnamesePhone(raw: string): string | null {
  const cleaned = raw.trim().replace(/[\s().-]+/g, "");
  let body: string | null = null;
  if (cleaned.startsWith("+84")) {
    body = cleaned.slice(3);
  } else if (cleaned.startsWith("0084")) {
    body = cleaned.slice(4);
  } else if (cleaned.startsWith("84") && cleaned.length === 11) {
    body = cleaned.slice(2);
  } else if (cleaned.startsWith("0") && cleaned.length === 10) {
    body = cleaned.slice(1);
  }
  if (!body || !VN_MOBILE_BODY.test(body)) return null;
  return `+84${body}`;
}

/** Salted keyed hash for storing one-time verification codes at rest. */
export function hashPhoneVerificationCode(code: string, salt: string): string {
  return createHmac("sha256", salt).update(code, "utf8").digest("hex");
}

/** Constant-time check of a submitted one-time code against a stored salt + hash. */
export function verifyPhoneVerificationCodeHash(
  code: string,
  salt: string,
  expectedHash: string,
): boolean {
  const actualHex = hashPhoneVerificationCode(code, salt);
  const actual = Buffer.from(actualHex, "hex");
  const expected = Buffer.from(expectedHash, "hex");
  if (actual.length === 0 || actual.length !== expected.length) return false;
  return secretEquals(actual, expected);
}

type TrialLimitRefusal = { ok: false; reason: "trial_limited"; reference: string };

export type IssuePhoneChallengeResult =
  | TrialLimitRefusal
  | {
      ok: true;
      dailyLimitReached: boolean;
      dailyBudgetAlertDay?: string;
      challengeId: string;
      phoneNumber: string;
      code: string;
      expiresAt: Date;
      expiresInMinutes: number;
    }
  | {
      ok: false;
      reason: "invalid_phone" | "daily_limit" | "network_daily_limit" | "trial_unavailable";
    }
  | {
      ok: false;
      reason: "too_many_checks" | "cooldown" | "phone_rate_limited" | "account_rate_limited";
      retryAfterSeconds: number;
    };

class DeploymentPhoneBudgetExhausted extends Error {}

/**
 * Checks trial eligibility and rate limits, then persists a new salted/hashed one-time verification
 * code challenge. The caller delivers `code` via `PhoneVerificationSender` after commit.
 */
export async function issuePhoneVerificationChallenge(
  prisma: PrismaClient,
  input: {
    userId: string;
    organizationId: string;
    dailyLimit?: number;
    networkDailyLimit?: { key: string; maxRequests: number };
    alertOnDailyBudget?: boolean;
    rawPhone: string;
    start?: TrialStart;
    now?: Date;
  },
): Promise<IssuePhoneChallengeResult> {
  const phoneNumber = normalizeVietnamesePhone(input.rawPhone);
  if (!phoneNumber) return { ok: false, reason: "invalid_phone" };

  const now = input.now ?? new Date();
  const windowStart = new Date(now.getTime() - ONE_DAY_MS);

  try {
    return await prisma.$transaction((tx) =>
      runAsSystemInTransaction(tx, "issue phone verification challenge", async () => {
        await boundLockWaits(tx);

        if (!(await eligibleTrialIdentity(tx, input, phoneNumber, now, false)))
          return { ok: false as const, reason: "trial_unavailable" as const };
        const decision = await checkTrialStart(tx, input.userId, now, input.start, "request");
        if (decision.reference)
          return {
            ok: false as const,
            reason: "trial_limited" as const,
            reference: decision.reference,
          };

        const limit = await lockPhone(tx, phoneNumber);
        if (limit.lockedUntil && limit.lockedUntil > now)
          return {
            ok: false as const,
            reason: "too_many_checks" as const,
            retryAfterSeconds: retryIn(limit.lockedUntil.getTime(), now),
          };
        const issuedAt = limit.issuedAt.filter(
          (date) => date.getTime() > now.getTime() - ONE_HOUR_MS,
        );
        if (issuedAt.length >= PHONE_CODE_MAX_PER_PHONE_HOUR)
          return {
            ok: false as const,
            reason: "phone_rate_limited" as const,
            retryAfterSeconds: retryIn(
              issuedAt[issuedAt.length - PHONE_CODE_MAX_PER_PHONE_HOUR]!.getTime() + ONE_HOUR_MS,
              now,
            ),
          };
        // Another account can have used this phone while this one waited, and a message costs money.
        if (!(await eligibleTrialIdentity(tx, input, phoneNumber, now, true)))
          return { ok: false as const, reason: "trial_unavailable" as const };
        const [latestForPair, accountCodes] = await Promise.all([
          tx.phoneVerificationChallenge.findFirst({
            where: { userId: input.userId, phoneNumber },
            orderBy: { createdAt: "desc" },
            select: { createdAt: true },
          }),
          tx.phoneVerificationChallenge.findMany({
            where: { userId: input.userId, createdAt: { gt: windowStart } },
            orderBy: { createdAt: "desc" },
            take: PHONE_CODE_MAX_PER_ACCOUNT_24H,
            select: { createdAt: true },
          }),
        ]);

        if (latestForPair) {
          const elapsedMs = now.getTime() - latestForPair.createdAt.getTime();
          if (elapsedMs < PHONE_CODE_RESEND_COOLDOWN_MS) {
            return {
              ok: false as const,
              reason: "cooldown" as const,
              retryAfterSeconds: Math.max(
                1,
                Math.ceil((PHONE_CODE_RESEND_COOLDOWN_MS - elapsedMs) / 1000),
              ),
            };
          }
        }

        if (accountCodes.length === PHONE_CODE_MAX_PER_ACCOUNT_24H)
          return {
            ok: false as const,
            reason: "account_rate_limited" as const,
            retryAfterSeconds: retryIn(accountCodes.at(-1)!.createdAt.getTime() + ONE_DAY_MS, now),
          };
        const dayWindow = {
          windowMs: VIETNAM_DAY_MS,
          offsetMs: VIETNAM_UTC_OFFSET_MS,
          now: now.getTime(),
        };
        if (input.networkDailyLimit) {
          const network = await reserveRateLimit(tx, {
            ...dayWindow,
            scope: "phone-trial-network",
            subject: input.networkDailyLimit.key,
            maxRequests: input.networkDailyLimit.maxRequests,
          });
          if (network.retryAfterSeconds)
            return { ok: false as const, reason: "network_daily_limit" as const };
        }
        const daily =
          input.dailyLimit === undefined
            ? undefined
            : await reserveRateLimit(tx, {
                ...dayWindow,
                scope: "phone-trial",
                subject: "deployment",
                maxRequests: input.dailyLimit,
              });
        // Roll back the network reservation when there is no global budget left.
        if (daily?.retryAfterSeconds) {
          if (input.networkDailyLimit) throw new DeploymentPhoneBudgetExhausted();
          return { ok: false as const, reason: "daily_limit" as const };
        }
        let dailyBudgetAlertDay: string | undefined;
        if (
          input.alertOnDailyBudget &&
          input.dailyLimit !== undefined &&
          daily?.count !== undefined &&
          daily.count >= Math.ceil(input.dailyLimit * 0.8)
        ) {
          const alert = await reserveRateLimit(tx, {
            ...dayWindow,
            scope: "phone-trial-alert",
            subject: "deployment",
            maxRequests: 1,
          });
          if (!alert.retryAfterSeconds) dailyBudgetAlertDay = vietnamDayStart(now).toISOString();
        }
        await tx.phoneCodeLimit.update({
          where: { phoneNumber },
          data: { issuedAt: [...issuedAt, now].sort((a, b) => a.getTime() - b.getTime()) },
        });
        const code = String(randomInt(0, 10 ** PHONE_CODE_LENGTH)).padStart(PHONE_CODE_LENGTH, "0");
        const codeSalt = randomBytes(16).toString("hex");
        const codeHash = hashPhoneVerificationCode(code, codeSalt);
        const expiresAt = new Date(now.getTime() + PHONE_CODE_TTL_MS);

        const challenge = await tx.phoneVerificationChallenge.create({
          data: {
            userId: input.userId,
            organizationId: input.organizationId,
            recognizedKey: input.start?.recognized?.key,
            phoneNumber,
            codeSalt,
            codeHash,
            expiresAt,
            createdAt: now,
          },
          select: { id: true },
        });

        return {
          ok: true as const,
          dailyLimitReached: daily?.limitReached ?? false,
          dailyBudgetAlertDay,
          challengeId: challenge.id,
          phoneNumber,
          code,
          expiresAt,
          expiresInMinutes: Math.round(PHONE_CODE_TTL_MS / 60_000),
        };
      }),
    );
  } catch (error) {
    if (error instanceof DeploymentPhoneBudgetExhausted)
      return { ok: false, reason: "daily_limit" };
    throw error;
  }
}

/** Codes taken from the deployment's budget today. Failed sends count; deleted accounts stay counted. */
export function phoneCodesUsedToday(prisma: PrismaClient, now: Date): Promise<number> {
  return readRateLimit(prisma, {
    scope: "phone-trial",
    subject: "deployment",
    windowMs: VIETNAM_DAY_MS,
    offsetMs: VIETNAM_UTC_OFFSET_MS,
    now: now.getTime(),
  });
}

/** Keep only the attempt for the rolling account limit. A blank recipient cannot match a
 * normalized phone for verification or resend cooldown. The normal expiry sweep removes it. */
export async function discardPhoneVerificationChallenge(
  prisma: PrismaClient,
  challengeId: string,
): Promise<void> {
  await runAsSystem("discard failed phone verification challenge", () =>
    prisma.phoneVerificationChallenge.updateMany({
      where: { id: challengeId, verifiedAt: null },
      data: {
        phoneNumber: "",
        codeHash: "",
        codeSalt: "",
        recognizedKey: null,
        organizationId: null,
      },
    }),
  );
}

/** The inviter this trial rewarded, with its longer trial's end when it got days. */
type TrialReferrer = { organizationId: string; trialEndsAt?: Date };

export type VerifyPhoneTrialResult =
  | TrialLimitRefusal
  | {
      ok: true;
      phoneNumber: string;
      trialEndsAt: Date;
      deviceMarked: boolean;
      /** The inviter whose trial this one extended, with its new end. */
      referrer?: TrialReferrer;
    }
  | {
      ok: false;
      reason:
        | "invalid_phone"
        | "invalid_code"
        | "challenge_missing"
        | "challenge_expired"
        | "trial_unavailable";
      remainingChecks?: number;
    }
  | { ok: false; reason: "too_many_checks"; retryAfterSeconds: number; remainingChecks?: number };

/**
 * Verifies a one-time phone code in constant time and atomically unlocks a cardless prepaid trial.
 * Enforces both one-trial-per-phone-number (via `phone_trial_grants`) and one-trial-per-owner.
 */
export async function verifyPhoneAndGrantTrial(
  prisma: PrismaClient,
  input: {
    userId: string;
    organizationId: string;
    rawPhone: string;
    code: string;
    trialDays: number;
    standardMonthlyAmount: number;
    scheduleEnd?: (tx: Prisma.TransactionClient, endsAt: Date) => Promise<void>;
    start?: TrialStart;
    onTrialStarted?: (
      tx: Prisma.TransactionClient,
      now: Date,
      networkKey?: string,
    ) => Promise<TrialReferrer | undefined>;
    now?: Date;
  },
): Promise<VerifyPhoneTrialResult> {
  const phoneNumber = normalizeVietnamesePhone(input.rawPhone);
  if (!phoneNumber) return { ok: false, reason: "invalid_phone" };

  const submittedCode = input.code.trim().replace(/\s+/g, "");

  const now = input.now ?? new Date();
  return prisma.$transaction((tx) =>
    runAsSystemInTransaction(tx, "verify phone code and grant trial", async () => {
      await boundLockWaits(tx);

      const limit = await lockPhone(tx, phoneNumber);
      if (limit.lockedUntil && limit.lockedUntil > now)
        return {
          ok: false as const,
          reason: "too_many_checks" as const,
          retryAfterSeconds: retryIn(limit.lockedUntil.getTime(), now),
        };
      const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id
        FROM phone_verification_challenges
        WHERE "userId" = ${input.userId}
          AND "phoneNumber" = ${phoneNumber}
          AND "verifiedAt" IS NULL
        ORDER BY "createdAt" DESC
        LIMIT 1
        ${rowLockClause("update")}
      `);

      const challengeId = locked[0]?.id;
      if (!challengeId) return { ok: false as const, reason: "challenge_missing" as const };

      const challenge = await tx.phoneVerificationChallenge.findUnique({
        where: { id: challengeId },
      });
      if (
        !challenge ||
        challenge.verifiedAt ||
        (challenge.organizationId !== null && challenge.organizationId !== input.organizationId)
      ) {
        return { ok: false as const, reason: "challenge_missing" as const };
      }
      if (challenge.expiresAt <= now) {
        return { ok: false as const, reason: "challenge_expired" as const };
      }

      const valid = verifyPhoneVerificationCodeHash(
        submittedCode,
        challenge.codeSalt,
        challenge.codeHash,
      );
      if (!valid) {
        const nextFailed = limit.lockedUntil ? 1 : limit.failedChecks + 1;
        const lockedUntil =
          nextFailed >= PHONE_CODE_MAX_WRONG_CHECKS ? new Date(now.getTime() + LOCKOUT_MS) : null;
        await tx.phoneCodeLimit.update({
          where: { phoneNumber },
          data: { failedChecks: nextFailed, lockedUntil },
        });
        const remainingChecks = Math.max(0, PHONE_CODE_MAX_WRONG_CHECKS - nextFailed);
        return lockedUntil
          ? {
              ok: false as const,
              reason: "too_many_checks" as const,
              remainingChecks,
              retryAfterSeconds: LOCKOUT_MS / 1000,
            }
          : { ok: false as const, reason: "invalid_code" as const, remainingChecks };
      }

      if (limit.failedChecks)
        await tx.phoneCodeLimit.update({
          where: { phoneNumber },
          data: { failedChecks: 0, lockedUntil: null },
        });
      const identity = await eligibleTrialIdentity(tx, input, phoneNumber, now, true);
      if (!identity) return { ok: false as const, reason: "trial_unavailable" as const };
      const start =
        input.start &&
        !input.start.recognized?.key &&
        challenge.recognizedKey &&
        challenge.organizationId === input.organizationId
          ? { ...input.start, recognized: { key: challenge.recognizedKey } }
          : input.start;
      const decision = await checkTrialStart(tx, input.userId, now, start, "grant");
      if (decision.reference)
        return {
          ok: false as const,
          reason: "trial_limited" as const,
          reference: decision.reference,
        };

      const hashed = await trialGrantHashesEnabled(tx);
      const inserted = await tx.phoneTrialGrant.createMany({
        data: [
          {
            phoneNumber: hashed ? identity.hashedPhone : phoneNumber,
            normalizedEmail: hashed ? identity.hashedEmail : identity.email,
            userId: input.userId,
            organizationId: input.organizationId,
            grantedAt: now,
            deviceKey: decision.deviceKey,
            networkKey: decision.networkKey,
            networkExpiresAt: decision.networkExpiresAt,
            recognizedKey: decision.recognizedKey,
          },
        ],
        skipDuplicates: true,
      });
      if (inserted.count === 0) {
        return { ok: false as const, reason: "trial_unavailable" as const };
      }

      const trialEndsAt = new Date(now.getTime() + input.trialDays * ONE_DAY_MS);

      await tx.phoneVerificationChallenge.update({
        where: { id: challenge.id },
        data: { verifiedAt: now, recognizedKey: null },
      });

      await tx.user.update({
        where: { id: input.userId },
        data: {
          phoneNumber,
          phoneVerifiedAt: now,
        },
      });

      await tx.billingAccount.upsert({
        where: { organizationId: input.organizationId },
        create: {
          organizationId: input.organizationId,
          customerId: `prepaid_${input.organizationId}`,
          prepaid: true,
          status: "trialing",
          byokTier: "standard",
          byokInterval: "month",
          byokPriceCents: input.standardMonthlyAmount,
          subscriptionId: `prepaid_trial_${input.organizationId}`,
          seats: 1,
          trialEndsAt,
          currentPeriodStartsAt: now,
          currentPeriodEndsAt: trialEndsAt,
          cancelAtPeriodEnd: false,
          endedAt: null,
          subscribedAt: now,
          syncedAt: now,
        },
        update: {
          prepaid: true,
          status: "trialing",
          byokTier: "standard",
          byokInterval: "month",
          byokPriceCents: input.standardMonthlyAmount,
          subscriptionId: `prepaid_trial_${input.organizationId}`,
          trialEndsAt,
          currentPeriodStartsAt: now,
          currentPeriodEndsAt: trialEndsAt,
          cancelAtPeriodEnd: false,
          endedAt: null,
          subscribedAt: now,
          syncedAt: now,
        },
      });

      await tx.modelCreditAccount.upsert({
        where: { organizationId: input.organizationId },
        create: { organizationId: input.organizationId, mode: "byok" },
        update: { mode: "byok" },
      });

      await input.scheduleEnd?.(tx, trialEndsAt);
      await markOwnersTrialUsed(tx, { id: input.organizationId });

      const referrer = await input.onTrialStarted?.(tx, now, decision.networkKey);
      return {
        ok: true as const,
        phoneNumber,
        trialEndsAt,
        deviceMarked: Boolean(decision.deviceKey),
        referrer,
      };
    }),
  );
}
