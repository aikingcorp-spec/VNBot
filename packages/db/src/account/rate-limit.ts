import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "../database/client.js";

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
  const windowStart = BigInt(Math.floor((now + offsetMs) / windowMs) * windowMs - offsetMs);
  const key = `${scope}:${createHash("sha256").update(subject).digest("hex")}`;
  const [row] = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO "rateLimit" (id, key, count, "lastRequest")
    VALUES (${randomUUID()}, ${key}, 1, ${windowStart})
    ON CONFLICT (key) DO UPDATE
      SET count = CASE WHEN "rateLimit"."lastRequest" < EXCLUDED."lastRequest"
        THEN 1 ELSE "rateLimit".count + 1 END,
        "lastRequest" = GREATEST("rateLimit"."lastRequest", EXCLUDED."lastRequest")
      WHERE "rateLimit"."lastRequest" < EXCLUDED."lastRequest" OR "rateLimit".count < ${maxRequests}
    RETURNING count
  `;
  return {
    retryAfterSeconds: row ? 0 : Math.ceil((Number(windowStart) + windowMs - now) / 1000),
    limitReached: row?.count === maxRequests,
  };
}

// lastRequest is the window start. Keep a full day for the longest window (Vietnam OTP day).
export async function pruneRateLimits(prisma: Prisma.TransactionClient, now: Date) {
  const { count } = await prisma.rateLimit.deleteMany({
    where: {
      lastRequest: { lte: BigInt(now.getTime() - 86_400_000) },
      OR: ["redeem:", "phone-trial:", "mcp:"].map((prefix) => ({ key: { startsWith: prefix } })),
    },
  });
  return count;
}
