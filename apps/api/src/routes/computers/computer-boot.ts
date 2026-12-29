import { randomUUID } from "node:crypto";
import {
  ComputerBusyError,
  provisionComputer,
  releaseComputerExecutionLease,
  scheduleComputerSleep,
  screenLeaseIdForRun,
  wakeableComputerRef,
} from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { IsolationError, isRecordNotFound } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import {
  acquireBootLease,
  computerStatus,
  getComputerBot,
} from "../../computers/computer-control.js";
import { hydrateComputerBrowserSync } from "../browser-sync.js";
import type { RouterContext } from "../context.js";
import { computerContext } from "../shared.js";

/** Boots (or reuses) the bot's computer under a fresh manual boot lease. */
export async function bootNow(
  deps: RouterContext["deps"],
  actor: Actor,
  bot: Awaited<ReturnType<typeof getComputerBot>>,
  operation: "boot" | "restart",
  signal?: AbortSignal,
) {
  if (!bot.computer) throw new IsolationError();
  const ctx = computerContext(actor, bot.id, "boot");
  const manualRunId = `${operation}:${randomUUID()}`;
  const acquired = await acquireBootLease(deps, {
    signal,
    computerId: bot.computer.id,
    runId: manualRunId,
    botId: bot.id,
  });
  const computerId = bot.computer.id;
  if (acquired === "joined") {
    const fresh = await getComputerBot(deps, actor, bot.id);
    if (
      fresh.computerSwitching ||
      fresh.computer?.id !== computerId ||
      fresh.computer.maintenanceId ||
      fresh.computer.state !== "running" ||
      !fresh.computer.providerRef
    )
      throw new ComputerBusyError();
    return computerStatus(deps, actor, bot.id);
  }
  const { lease, owned } = acquired;
  try {
    await getLogger().withContext({ reason: "manual" }, () =>
      provisionComputer(deps, computerId, {
        ...ctx,
        screenLeaseId: screenLeaseIdForRun(lease, manualRunId),
      }),
    );
    const freshComputer = (await getComputerBot(deps, actor, bot.id)).computer;
    if (freshComputer?.providerRef) {
      const bootCtx = { ...ctx, screenLeaseId: screenLeaseIdForRun(lease, manualRunId) };
      const ref = await wakeableComputerRef(deps, freshComputer, bootCtx);
      await hydrateComputerBrowserSync(deps, ref, bootCtx, bot.id);
    }
    scheduleComputerSleep(deps.jobs, bot.computer.id);
  } catch (error) {
    // The bot was deleted or moved to another computer while this boot waited.
    if (isRecordNotFound(error)) {
      throw new ClientError("NOT_FOUND", "Computer no longer exists");
    }
    throw error;
  } finally {
    if (owned) await releaseComputerExecutionLease(deps.prisma, lease);
    await deps.events.publishSpaceChange?.(actor.spaceId, "computerUpdates");
  }
  return computerStatus(deps, actor, bot.id);
}
