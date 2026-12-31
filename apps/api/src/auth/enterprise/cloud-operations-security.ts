// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { createHash, randomBytes } from "node:crypto";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { runAsSystem } from "@rakazo/db";
import { parse, serialize } from "hono/utils/cookie";

const IDLE_MS = 30 * 60_000;
const MAX_MS = 8 * 60 * 60_000;
const CODE_MS = 24 * 60 * 60_000;
export const CLOUD_CODE_FAILURES = 5;
const COOKIE = "vnbot-cloud-confirmation";
const ACCESS_LOCK = "cloud-operations-access";

export type OperationsBrowser = {
  sessionId: string;
  email: string;
  userId: string;
  browserToken?: string;
};

export const hashOperationsToken = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const operationsToken = () => randomBytes(24).toString("base64url");

export function operationsBrowserToken(header: string | null, secure: boolean) {
  const name = secure ? `__Host-${COOKIE}` : COOKIE;
  return header ? parse(header, name)[name] : undefined;
}

export function operationsConfirmationCookie(token: string, secure: boolean) {
  const options = { httpOnly: true, sameSite: "Strict", maxAge: MAX_MS / 1000, path: "/" } as const;
  return secure
    ? serialize(`__Host-${COOKIE}`, token, { ...options, secure: true })
    : serialize(COOKIE, token, options);
}

function operationsAccessLock(tx: Prisma.TransactionClient) {
  return tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock_shared(hashtextextended(${ACCESS_LOCK}, 0))`;
}

export async function operationsIdentityLock(tx: Prisma.TransactionClient, email: string) {
  await operationsAccessLock(tx);
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`cloud-operations-identity:${email}`}, 0))`;
}

export function closeCloudOperations(prisma: PrismaClient) {
  return runAsSystem("server command revokes Cloud operations access devices and sessions", () =>
    prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${ACCESS_LOCK}, 0))`;
      await tx.cloudOperationsIdentity.deleteMany();
      await tx.cloudOperationsEvent.create({
        data: { actorEmail: "server-cli", action: "operationsClosed", target: "cloud-operations" },
      });
    }),
  );
}

export async function replaceOperationsCode(
  tx: Prisma.TransactionClient,
  email: string,
  now = new Date(),
) {
  await operationsIdentityLock(tx, email);
  const code = operationsToken();
  const values = {
    codeHash: hashOperationsToken(code),
    codeExpiresAt: new Date(+now + CODE_MS),
    codeFailures: 0,
  };
  await tx.cloudOperationsIdentity.upsert({
    where: { email },
    create: { email, ...values },
    update: values,
  });
  await tx.cloudOperationsChallenge.deleteMany({ where: { email } });
  await tx.cloudOperationsKey.deleteMany({ where: { email } });
  return code;
}

export function readOperationsConfirmation(
  db: Pick<PrismaClient, "$queryRaw">,
  browser: OperationsBrowser,
  now: Date,
  touch = false,
) {
  if (!browser.browserToken) return Promise.resolve(null);
  const hash = hashOperationsToken(browser.browserToken);
  const idleSince = new Date(+now - IDLE_MS);
  const maximumSince = new Date(+now - MAX_MS);
  const idleExpiry = new Date(+now + IDLE_MS);
  return runAsSystem(
    "verify a Cloud operations confirmation bound to this browser and session",
    async () => {
      const rows = touch
        ? await db.$queryRaw<{ expiresAt: Date }[]>`
          UPDATE cloud_operations_confirmations c
          SET "lastUsedAt" = GREATEST(c."lastUsedAt", ${now})
          FROM cloud_operations_keys k
          WHERE c."keyId" = k.id AND c."sessionId" = ${browser.sessionId} AND c."browserHash" = ${hash}
            AND k.email = ${browser.email} AND k."userId" = ${browser.userId}
            AND c."confirmedAt" > ${maximumSince} AND c."lastUsedAt" > ${idleSince}
          RETURNING LEAST(c."confirmedAt" + interval '8 hours', ${idleExpiry}) AS "expiresAt"`
        : await db.$queryRaw<{ expiresAt: Date }[]>`
          SELECT LEAST(c."confirmedAt" + interval '8 hours', c."lastUsedAt" + interval '30 minutes') AS "expiresAt"
          FROM cloud_operations_confirmations c JOIN cloud_operations_keys k ON c."keyId" = k.id
          WHERE c."sessionId" = ${browser.sessionId} AND c."browserHash" = ${hash}
            AND k.email = ${browser.email} AND k."userId" = ${browser.userId}
            AND c."confirmedAt" > ${maximumSince} AND c."lastUsedAt" > ${idleSince}`;
      return rows[0]?.expiresAt ?? null;
    },
  );
}

export function operationsPasskeyStatus(
  prisma: PrismaClient,
  browser: OperationsBrowser,
  now = new Date(),
) {
  return runAsSystem(
    "read the signed-in Cloud operator's device and confirmation status",
    async () => {
      const [key, expiry] = await Promise.all([
        prisma.cloudOperationsKey.findFirst({
          where: { email: browser.email, userId: browser.userId },
          select: { id: true },
        }),
        readOperationsConfirmation(prisma, browser, now),
      ]);
      return { hasDevice: Boolean(key), expiresAt: expiry?.toISOString() ?? null };
    },
  );
}
