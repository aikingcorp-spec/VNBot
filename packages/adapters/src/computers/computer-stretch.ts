import type { ComputerRef } from "@rakazo/adapter-kit";
import { sandboxKindCapabilities } from "./sandbox/sandbox-kind-capabilities.js";

/** A credit-metered resize proves a restart even if the provider never reported the stop. */
export function computerStretch(
  existing: { state: string; runningSince: Date | null; runningSize: string | null },
  ref: ComputerRef,
  metered: boolean,
  restarted = false,
) {
  const continued =
    existing.state === "running" &&
    existing.runningSince &&
    !ref.started &&
    !restarted &&
    !(metered && ref.size && ref.size !== existing.runningSize);
  if (continued) return { runningSince: existing.runningSince!, sizing: {} };

  const runningSince = new Date(
    metered && existing.runningSince
      ? Math.max(Date.now(), existing.runningSince.getTime() + 1)
      : Date.now(),
  );
  const runningSize =
    ref.size ?? (sandboxKindCapabilities(ref.kind).sizedUsage ? "standard" : null);
  return {
    runningSince,
    sizing: runningSize ? { runningSize, runningSizeSince: runningSince } : {},
  };
}
