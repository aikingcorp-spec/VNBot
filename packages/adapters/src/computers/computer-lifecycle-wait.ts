import type { AdapterContext } from "@rakazo/adapter-kit";
import { pollUntil } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { BOOT_CLAIM_STALE_MS } from "@rakazo/db";

const BOOT_WAIT_TIMEOUT_MS = 10_000;
const BOOT_WAIT_MS = 250;
const SUSPEND_WAIT_MS = 500;

export async function waitForComputerReady(
  prisma: PrismaClient,
  computerId: string,
  context: AdapterContext,
) {
  const load = () => prisma.computer.findUniqueOrThrow({ where: { id: computerId } });
  return pollUntil(
    async () => {
      context.signal.throwIfAborted();
      const current = await load();
      if (current.state !== "booting" && current.state !== "suspending") return current;
    },
    {
      intervalMs: BOOT_WAIT_MS,
      timeoutMs: BOOT_WAIT_TIMEOUT_MS,
      signal: context.signal,
      onTimeout: load,
    },
  );
}

/**
 * The row once a live suspend has finished or turned back, or null when its claim is abandoned
 * first. Writes that leave the claim in place, such as recording a save's revision or renewing
 * control, also move updatedAt, so only a state change ends the wait.
 */
export async function waitForSuspendToSettle(
  prisma: PrismaClient,
  suspending: { id: string; updatedAt: Date },
  context: AdapterContext,
) {
  return pollUntil(
    async () => {
      const current = await prisma.computer.findUniqueOrThrow({ where: { id: suspending.id } });
      return current.state === "suspending" ? undefined : current;
    },
    {
      intervalMs: SUSPEND_WAIT_MS,
      timeoutMs: suspending.updatedAt.getTime() + BOOT_CLAIM_STALE_MS - Date.now(),
      signal: context.signal,
      onTimeout: () => null,
    },
  );
}
