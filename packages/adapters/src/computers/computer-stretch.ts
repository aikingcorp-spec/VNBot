import type { ComputerRef } from "@rakazo/adapter-kit";
import { sandboxKindCapabilities } from "./sandbox/sandbox-kind-capabilities.js";

/** When the stretch a computer is now in began, and the size to meter it at if it is new. */
export function computerStretch(
  existing: { state: string; runningSince: Date | null; runningSize: string | null },
  ref: ComputerRef,
  { replacement, observedStopped }: { replacement: boolean; observedStopped: boolean },
) {
  // A reconnect to a computer that stayed up continues its stretch; any start begins one. A
  // machine seen stopped that answers at another size was started again, and is metered at it.
  const resized =
    observedStopped && ref.size && existing.runningSize && ref.size !== existing.runningSize;
  const continued =
    existing.state === "running" &&
    existing.runningSince &&
    !ref.started &&
    !replacement &&
    !resized;
  const runningSince = continued ? existing.runningSince! : new Date();
  // Set the rate at the start of a stretch. If the provider cannot confirm size then, use
  // Standard for that stretch. Reconnects preserve both the rate and the active-lifetime clock.
  const usageSize = ref.size ?? (sandboxKindCapabilities(ref.kind).sizedUsage ? "standard" : null);
  const sizing =
    !continued && usageSize ? { runningSize: usageSize, runningSizeSince: runningSince } : {};
  return { runningSince, sizing };
}
