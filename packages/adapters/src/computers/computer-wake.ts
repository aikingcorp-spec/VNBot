import type { AdapterContext, ComputerRef } from "@rakazo/adapter-kit";
import { ComputerSizeSchema } from "@rakazo/contracts";
import { planComputerStart } from "@rakazo/db";
import { provisionComputer } from "./computer-lifecycle.js";
import type { ComputerLifecycleDeps } from "./computer-replacement.js";
import { sandboxHourlyCostMicros } from "./sandbox/sandbox-allowance.js";
import { sandboxKindCapabilities } from "./sandbox/sandbox-kind-capabilities.js";
import { toComputerRef } from "./screens/computer-support.js";

/**
 * A reference to a running computer that, if a call through it has to wake the machine, starts
 * it at its planned size. Kept out of the screen helpers, which the desktop app bundles without
 * the database.
 */
export async function wakeableComputerRef(
  deps: ComputerLifecycleDeps,
  computer: { id: string; homeKey: string; kind: string; providerRef: string | null },
  context: AdapterContext,
  /** A start asked for by hand also reads the size the machine really runs at. */
  { start = false } = {},
): Promise<ComputerRef> {
  const { size, trial, creditSizeLimit } = await planComputerStart(deps.prisma, computer.id);
  // Screens are read every few seconds, so this looks only at what is recorded. A machine the plan
  // no longer covers goes through the start checks, which pause and refuse it.
  if (
    creditSizeLimit &&
    sandboxKindCapabilities(computer.kind).sizedUsage &&
    sandboxHourlyCostMicros(deps.sandbox, computer) > 0
  ) {
    const recorded = await deps.prisma.computer.findUniqueOrThrow({
      where: { id: computer.id },
      select: { pausePending: true, runningSize: true },
    });
    const sizes = ComputerSizeSchema.options;
    const running = ComputerSizeSchema.safeParse(recorded.runningSize).data;
    if (
      start ||
      recorded.pausePending ||
      !running ||
      sizes.indexOf(running) > sizes.indexOf(creditSizeLimit)
    )
      return provisionComputer(deps, computer, context);
  }
  return { ...toComputerRef(computer), startSize: size, ...(trial ? { trial: true } : {}) };
}
