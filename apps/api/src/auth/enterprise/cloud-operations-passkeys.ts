// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { randomUUID } from "node:crypto";
import type { passkeyRelyingParty } from "@rakazo/auth";
import type { RpcInput } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { runAsSystem } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { OperationsBrowser } from "./cloud-operations-security.js";
import {
  CLOUD_CODE_FAILURES,
  hashOperationsToken,
  operationsIdentityLock,
  operationsToken,
  readOperationsConfirmation,
} from "./cloud-operations-security.js";

type PasskeyRelyingParty = NonNullable<ReturnType<typeof passkeyRelyingParty>>;

const CHALLENGE_MS = 5 * 60_000;
const MAX_DEVICES = 10;
type Enrollment = RpcInput<"cloudOperations/finishEnrollment">;
type Confirmation = RpcInput<"cloudOperations/finishConfirmation">;

const invalidCode = () =>
  new ClientError(
    "FORBIDDEN",
    "Mã đăng ký thiết bị không hợp lệ hoặc đã hết hạn.",
    "CLOUD_ENROLLMENT_CODE_INVALID",
  );
const invalidPasskey = () =>
  new ClientError(
    "FORBIDDEN",
    "Không xác nhận được khóa truy cập. Hãy thử lại.",
    "CLOUD_PASSKEY_INVALID",
  );

function verificationResult<T>(response: Promise<T>): Promise<T | null> {
  return response.catch(() => {
    getLogger().debug("Cloud operations passkey proof rejected");
    return null;
  });
}

function withIdentity<T>(
  prisma: PrismaClient,
  browser: OperationsBrowser,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  return runAsSystem("verify a Cloud operations passkey for the authorized account", () =>
    prisma.$transaction(async (tx) => {
      await operationsIdentityLock(tx, browser.email);
      return fn(tx);
    }),
  );
}

function challengeFor(browser: OperationsBrowser, purpose: "enroll" | "confirm") {
  return { sessionId: browser.sessionId, purpose };
}

async function rememberChallenge(
  tx: Prisma.TransactionClient,
  browser: OperationsBrowser,
  purpose: "enroll" | "confirm",
  options: { challenge: string },
  needsCode: boolean,
  now: Date,
) {
  const key = challengeFor(browser, purpose);
  const id = randomUUID();
  const data = {
    id,
    email: browser.email,
    challenge: options.challenge,
    needsCode,
    expiresAt: new Date(+now + CHALLENGE_MS),
  };
  await tx.cloudOperationsChallenge.upsert({
    where: { sessionId_purpose: key },
    create: { ...key, ...data },
    update: data,
  });
  return { challengeId: id, options: JSON.stringify(options) };
}

async function takeChallenge(
  tx: Prisma.TransactionClient,
  browser: OperationsBrowser,
  purpose: "enroll" | "confirm",
  id: string,
  now: Date,
) {
  const where = { id, ...challengeFor(browser, purpose), email: browser.email };
  const record = await tx.cloudOperationsChallenge.findFirst({ where });
  if (!record) return null;
  await tx.cloudOperationsChallenge.deleteMany({ where });
  return record.expiresAt > now ? record : null;
}

function identityCodeIsUsable(
  identity: { codeHash: string | null; codeExpiresAt: Date | null; codeFailures: number } | null,
  now: Date,
) {
  return Boolean(
    identity?.codeHash &&
      identity.codeExpiresAt &&
      identity.codeExpiresAt > now &&
      identity.codeFailures < CLOUD_CODE_FAILURES,
  );
}

export async function beginOperationsEnrollment(
  prisma: PrismaClient,
  browser: OperationsBrowser,
  party: PasskeyRelyingParty,
  code?: string,
  now = new Date(),
) {
  const challenge = await withIdentity(prisma, browser, async (tx) => {
    const identity = await tx.cloudOperationsIdentity.findUnique({
      where: { email: browser.email },
      select: { codeHash: true, codeExpiresAt: true, codeFailures: true },
    });
    if (!identity) return null;
    const needsCode = !(await readOperationsConfirmation(tx, browser, now));
    if (needsCode) {
      if (!identityCodeIsUsable(identity, now) || !code) return null;
      if (hashOperationsToken(code) !== identity.codeHash) {
        await tx.cloudOperationsIdentity.update({
          where: { email: browser.email },
          data: { codeFailures: { increment: 1 } },
        });
        return null;
      }
    }
    const keys = await tx.cloudOperationsKey.findMany({
      where: { email: browser.email, userId: browser.userId },
      select: { id: true },
      take: MAX_DEVICES,
    });
    if (keys.length >= MAX_DEVICES)
      throw new ClientError("CONFLICT", "Bạn đã thêm đủ thiết bị cho mục vận hành.");
    const options = await generateRegistrationOptions({
      rpName: "VNBot",
      rpID: party.rpID,
      userName: browser.email,
      userDisplayName: "VNBot Cloud",
      attestationType: "none",
      authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
      excludeCredentials: keys,
      timeout: CHALLENGE_MS,
    });
    return rememberChallenge(tx, browser, "enroll", options, needsCode, now);
  });
  if (!challenge) throw invalidCode();
  return challenge;
}

export async function finishOperationsEnrollment(
  prisma: PrismaClient,
  browser: OperationsBrowser,
  party: PasskeyRelyingParty,
  input: Enrollment,
  now = new Date(),
) {
  const enrolled = await withIdentity(prisma, browser, async (tx) => {
    const challenge = await takeChallenge(tx, browser, "enroll", input.challengeId, now);
    if (!challenge) return false;
    const authorized = challenge.needsCode
      ? identityCodeIsUsable(
          await tx.cloudOperationsIdentity.findUnique({ where: { email: browser.email } }),
          now,
        )
      : await readOperationsConfirmation(tx, browser, now);
    if (!authorized) return false;
    const result = await verificationResult(
      verifyRegistrationResponse({
        response: input.credential,
        expectedChallenge: challenge.challenge,
        expectedOrigin: party.origins,
        expectedRPID: party.rpID,
        requireUserVerification: true,
      }),
    );
    if (!result?.verified || !result.registrationInfo) return false;
    const { credential } = result.registrationInfo;
    if (
      (await tx.cloudOperationsKey.count({
        where: { email: browser.email, userId: browser.userId },
      })) >= MAX_DEVICES
    )
      return false;
    const { count } = await tx.cloudOperationsKey.createMany({
      data: {
        id: credential.id,
        email: browser.email,
        userId: browser.userId,
        publicKey: credential.publicKey,
        counter: credential.counter,
      },
      skipDuplicates: true,
    });
    if (!count) return false;
    if (challenge.needsCode)
      await tx.cloudOperationsIdentity.update({
        where: { email: browser.email },
        data: { codeHash: null, codeExpiresAt: null },
      });
    await tx.cloudOperationsEvent.create({
      data: { actorEmail: browser.email, action: "passkeyEnrolled", target: browser.email },
    });
    return true;
  });
  if (!enrolled) throw invalidPasskey();
}

export async function beginOperationsConfirmation(
  prisma: PrismaClient,
  browser: OperationsBrowser,
  party: PasskeyRelyingParty,
  now = new Date(),
) {
  return withIdentity(prisma, browser, async (tx) => {
    const keys = await tx.cloudOperationsKey.findMany({
      where: { email: browser.email, userId: browser.userId },
      select: { id: true },
      take: MAX_DEVICES,
    });
    if (!keys.length) throw invalidPasskey();
    const options = await generateAuthenticationOptions({
      rpID: party.rpID,
      allowCredentials: keys,
      userVerification: "required",
      timeout: CHALLENGE_MS,
    });
    return rememberChallenge(tx, browser, "confirm", options, false, now);
  });
}

export async function finishOperationsConfirmation(
  prisma: PrismaClient,
  browser: OperationsBrowser,
  party: PasskeyRelyingParty,
  input: Confirmation,
  now = new Date(),
) {
  const token = await withIdentity(prisma, browser, async (tx) => {
    const challenge = await takeChallenge(tx, browser, "confirm", input.challengeId, now);
    const key =
      challenge &&
      (await tx.cloudOperationsKey.findFirst({
        where: { id: input.credential.id, email: browser.email, userId: browser.userId },
        select: { id: true, publicKey: true, counter: true },
      }));
    const result =
      challenge &&
      key &&
      (await verificationResult(
        verifyAuthenticationResponse({
          response: input.credential,
          expectedChallenge: challenge.challenge,
          expectedOrigin: party.origins,
          expectedRPID: party.rpID,
          requireUserVerification: true,
          credential: { id: key.id, publicKey: key.publicKey, counter: Number(key.counter) },
        }),
      ));
    if (!key || !result?.verified) {
      await tx.cloudOperationsEvent.create({
        data: { actorEmail: browser.email, action: "passkeyFailed", target: browser.email },
      });
      return null;
    }
    await tx.cloudOperationsKey.update({
      where: { id: key.id },
      data: { counter: result.authenticationInfo.newCounter },
    });
    const token = operationsToken();
    const data = {
      keyId: key.id,
      browserHash: hashOperationsToken(token),
      confirmedAt: now,
      lastUsedAt: now,
    };
    await tx.cloudOperationsConfirmation.upsert({
      where: { sessionId: browser.sessionId },
      create: { sessionId: browser.sessionId, ...data },
      update: data,
    });
    return token;
  });
  if (!token) throw invalidPasskey();
  return token;
}
