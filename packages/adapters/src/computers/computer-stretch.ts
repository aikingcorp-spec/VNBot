import type { ComputerRef } from "@rakazo/adapter-kit";
import { sandboxKindCapabilities } from "./sandbox/sandbox-kind-capabilities.js";

/** When the stretch a computer is now in began, and the size to meter it at if it is new. */
export function computerStretch(
  existing: { state: string; runningSince: Date | null; runningSize: string | null },
  ref: ComputerRef,
  {
    replacement,
    observedStopped,
    meterActualSize,
  }: { replacement: boolean; observedStopped: boolean; meterActualSize: boolean },
) {
  // A confirmed size change proves a credit-metered computer resumed even if its status probe
  // failed. Legacy metering needs a separate observation that the provider stopped it.
  const resized =
    ref.size &&
    ref.size !== existing.runningSize &&
    (meterActualSize || (observedStopped && existing.runningSize));
  const continued =
    existing.state === "running" &&
    existing.runningSince &&
    !ref.started &&
    !replacement &&
    !resized;
  const runningSince = continued
    ? existing.runningSince!
    : new Date(
        meterActualSize && existing.runningSince
          ? Math.max(Date.now(), existing.runningSince.getTime() + 1)
          : Date.now(),
      );
  // Set the rate at the start of a stretch. If the provider cannot confirm size then, use
  // Standard for that stretch. Reconnects preserve both the rate and the active-lifetime clock.
  const usageSize = ref.size ?? (sandboxKindCapabilities(ref.kind).sizedUsage ? "standard" : null);
  const sizing =
    !continued && usageSize ? { runningSize: usageSize, runningSizeSince: runningSince } : {};
  return { runningSince, sizing };
}
