import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "../database/client.js";

export const VIETNAM_DAY_MS = 86_400_000;
export const VIETNAM_UTC_OFFSET_MS = 7 * 3_600_000;

function windowStartAt(now: number, windowMs: number, offsetMs: number) {
  return Math.floor((now + offsetMs) / windowMs) * windowMs - offsetMs;
}

export function vietnamDayStart(now: Date) {
  return new Date(windowStartAt(now.getTime(), VIETNAM_DAY_MS, VIETNAM_UTC_OFFSET_MS));
}

const rateLimitKey = (scope: string, subject: string) =>
  `${scope}:${createHash("sha256").update(subject).digest("hex")}`;

// A single row per subject is shared across API processes. A fresh primary key per
// attempt ensures concurrent inserts conflict only on the unique rate-limit key.
export async function reserveRateLimit(
  prisma: Prisma.TransactionClient,
  {
    scope,
    subject,
    maxRequests,
    windowMs,
    now = Date.now(),
    offsetMs = 0,
  }: {
    scope: string;
    subject: string;
    maxRequests: number;
    windowMs: number;
    now?: number;
    offsetMs?: number;
  },
) {
  const windowStart = BigInt(windowStartAt(now, windowMs, offsetMs));
  const key = rateLimitKey(scope, subject);
  const [row] = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO "rateLimit" (id, key, count, "lastRequest")
    VALUES (${randomUUID()}, ${key}, 1, ${windowStart})
    ON CONFLICT (key) DO UPDATE
      SET count = CASE WHEN "rateLimit"."lastRequest" < EXCLUDED."lastRequest"
        THEN 1 ELSE "rateLimit".count + 1 END,
        "lastRequest" = GREATEST("rateLimit"."lastRequest", EXCLUDED."lastRequest")
      WHERE "rateLimit"."lastRequest" < EXCLUDED."lastRequest" OR ("rateLimit"."lastRequest" = EXCLUDED."lastRequest" AND "rateLimit".count < ${maxRequests})
    RETURNING count
  `;
  return {
    retryAfterSeconds: row ? 0 : Math.ceil((Number(windowStart) + windowMs - now) / 1000),
    limitReached: row?.count === maxRequests,
    count: row?.count,
  };
}

/** How many requests the current window has reserved. */
export async function readRateLimit(
  prisma: Prisma.TransactionClient,
  input: { scope: string; subject: string; windowMs: number; now: number; offsetMs: number },
) {
  const row = await prisma.rateLimit.findUnique({
    where: { key: rateLimitKey(input.scope, input.subject) },
    select: { count: true, lastRequest: true },
  });
  const start = BigInt(windowStartAt(input.now, input.windowMs, input.offsetMs));
  return row?.lastRequest === start ? row.count : 0;
}

// lastRequest is the window start. Keep a full day for the longest window (Vietnam OTP day).
export async function pruneRateLimits(prisma: Prisma.TransactionClient, now: Date) {
  const { count } = await prisma.rateLimit.deleteMany({
    where: {
      lastRequest: { lte: BigInt(now.getTime() - VIETNAM_DAY_MS) },
      OR: ["redeem:", "phone-trial:", "phone-trial-network:", "phone-trial-alert:", "mcp:"].map(
        (prefix) => ({ key: { startsWith: prefix } }),
      ),
    },
  });
  return count;
}
