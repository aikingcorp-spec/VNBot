// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import { createHmac, randomUUID } from "node:crypto";
import { resolveAuthSecret } from "@rakazo/core/node/secrets-guard";
import { advisoryLock, trialEmailLock } from "../../database/advisory-locks.js";
import type { Prisma, PrismaClient } from "../../database/client.js";
import { rowLockClause } from "../../database/row-locks.js";
import { runAsSystem, runAsSystemInTransaction } from "../../database/row-security.js";
import { byokFreeUntil, organizationOwnerHadTrial } from "../billing.js";

/** The key trial history is hashed with. It must outlive every other secret, so nothing stands in. */
export function hasTrialHashKey() {
  return Boolean(process.env.PHONE_TRIAL_HASH_KEY);
}

export function trialKey(
  scope: "phone" | "email" | "device" | "network" | "mark" | "recognized" | "event",
  value: string,
) {
  const key = process.env.PHONE_TRIAL_HASH_KEY || resolveAuthSecret();
  return createHmac("sha256", key).update(`trial:${scope}:${value}`).digest("hex");
}

const identityKey = (scope: "phone" | "email", value: string) => `h:${trialKey(scope, value)}`;

function trialGrant(
  tx: Prisma.TransactionClient,
  organizationId: string,
  email: string,
  phone?: string,
) {
  return tx.phoneTrialGrant.findFirst({
    where: {
      OR: [
        { normalizedEmail: { in: [email, identityKey("email", email)] } },
        { organizationId },
        ...(phone ? [{ phoneNumber: { in: [phone, identityKey("phone", phone)] } }] : []),
      ],
    },
    select: { grantedAt: true },
  });
}

function trialEmail(tx: Prisma.TransactionClient, userId: string) {
  return tx.$queryRaw<
    { email: string }[]
  >`SELECT trial_email_key(email) AS email FROM "user" WHERE id=${userId}`;
}

/** Before a phone number is entered, only the owner and organization can be checked. */
export function canOfferPhoneTrial(prisma: PrismaClient, userId: string, organizationId: string) {
  return runAsSystem("check the requesting owner's trial history", async () => {
    const [identity] = await trialEmail(prisma, userId);
    return !!identity && !(await trialGrant(prisma, organizationId, identity.email));
  });
}

export async function eligibleTrialIdentity(
  tx: Prisma.TransactionClient,
  input: { userId: string; organizationId: string },
  phone: string,
  now: Date,
  lock: boolean,
) {
  const { userId, organizationId } = input;
  const [identity] = lock
    ? await tx.$queryRaw<
        { email: string }[]
      >`SELECT trial_email_key(email) AS email FROM "user" WHERE id=${userId} ${rowLockClause("update")}`
    : await trialEmail(tx, userId);
  if (!identity) return null;
  const { email } = identity;
  const hashedEmail = identityKey("email", email);
  const hashedPhone = identityKey("phone", phone);
  if (lock) {
    // The previous API takes this same lock when it writes in the legacy format.
    await advisoryLock(tx, trialEmailLock(email));
  }
  const [account, credits, ownerHadTrial, grant] = await Promise.all([
    tx.billingAccount.findUnique({ where: { organizationId }, select: { subscribedAt: true } }),
    tx.modelCreditAccount.findUnique({
      where: { organizationId },
      select: { byokFreeUntil: true },
    }),
    organizationOwnerHadTrial(tx, organizationId, "byok"),
    trialGrant(tx, organizationId, email, phone),
  ]);
  if (ownerHadTrial || account?.subscribedAt || (credits && byokFreeUntil(credits, now)) || grant)
    return null;
  return { email, hashedEmail, hashedPhone };
}

export async function trialGrantHashesEnabled(tx: Prisma.TransactionClient) {
  // Hashes made with the sign-in secret would stop matching when that secret is rotated.
  if (!hasTrialHashKey()) return false;
  const [row] = await tx.$queryRaw<
    { enabled: boolean }[]
  >`SELECT trial_grant_hashes_enabled() AS enabled`;
  return row?.enabled === true;
}

export async function scrubLegacyTrialGrants(prisma: PrismaClient) {
  await prisma.$transaction((tx) =>
    runAsSystemInTransaction(tx, "convert legacy trial grants", async () => {
      if (!(await trialGrantHashesEnabled(tx))) return;
      const rows = await tx.$queryRaw<{ phoneNumber: string; normalizedEmail: string | null }[]>`
        SELECT "phoneNumber", "normalizedEmail" FROM phone_trial_grants
        WHERE "phoneNumber" LIKE '+%' ORDER BY "phoneNumber" LIMIT 200 ${rowLockClause("update", { wait: "skipLocked" })}
      `;
      for (const { phoneNumber, normalizedEmail } of rows) {
        const hashed = identityKey("phone", phoneNumber);
        // Without its key for a while, a deployment can hold one phone in both formats. The second
        // row still counts its device and reward, so it stays under a key of its own.
        const taken = await tx.phoneTrialGrant.count({ where: { phoneNumber: hashed } });
        await tx.phoneTrialGrant.update({
          where: { phoneNumber },
          data: {
            phoneNumber: taken ? `${hashed}:${randomUUID()}` : hashed,
            normalizedEmail: normalizedEmail && identityKey("email", normalizedEmail),
          },
        });
      }
    }),
  );
}
