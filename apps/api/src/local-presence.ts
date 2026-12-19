import type { PrismaClient } from "@rakazo/db";
import { isGuestOnlyMembership, machineOwnerUserId } from "@rakazo/db";

/**
 * Keeps the local computer present while the host process is up.
 * A closed window does not stop it. Signing out the owner does.
 */
export function startLocalPresence(input: {
  intervalMs: number;
  /** Report once as soon as the process starts, before the first interval. */
  leading?: boolean;
  signedInAccount: () => Promise<string | null>;
  accountStillSignedIn: (accountId: string) => Promise<boolean>;
  present: (accountId: string) => Promise<unknown>;
  /** The signed-in account is gone, so a running connector must stop. */
  onSignedOut?: () => void;
  onError?: (error: unknown) => void;
}): { note(accountId: string): void; stop(): Promise<void> } {
  let noted: string | undefined;
  let running: Promise<void> | undefined;
  let stopped = false;

  const tick = () => {
    if (stopped) return;
    running ??= (async () => {
      if (noted && !(await input.accountStillSignedIn(noted))) {
        noted = undefined;
        input.onSignedOut?.();
      }
      if (!noted) noted = (await input.signedInAccount()) ?? undefined;
      if (noted) await input.present(noted);
    })()
      .catch((error: unknown) => input.onError?.(error))
      .finally(() => {
        running = undefined;
      });
  };

  const timer = setInterval(tick, input.intervalMs);
  timer.unref?.();
  if (input.leading) tick();

  return {
    note(accountId: string) {
      noted = accountId;
    },
    async stop() {
      stopped = true;
      clearInterval(timer);
      await running;
    },
  };
}

export async function remoteOwnerId(prisma: PrismaClient) {
  const ownerId = await machineOwnerUserId(prisma);
  if (!ownerId || (await isGuestOnlyUser(prisma, ownerId))) return null;
  return ownerId;
}

export async function soleSignedInAccount(prisma: PrismaClient, now = new Date()) {
  const ownerId = await remoteOwnerId(prisma);
  return ownerId && (await accountHasSession(prisma, ownerId, now)) ? ownerId : null;
}

export async function isGuestOnlyUser(prisma: PrismaClient, userId: string) {
  const memberships = await prisma.member.findMany({
    where: { userId },
    select: { role: true },
  });
  return isGuestOnlyMembership(memberships.map((row) => row.role));
}

async function accountHasSession(prisma: PrismaClient, accountId: string, now = new Date()) {
  const row = await prisma.session.findFirst({
    where: { userId: accountId, expiresAt: { gt: now } },
    select: { id: true },
  });
  return row !== null;
}
