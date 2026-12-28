import { randomBytes } from "node:crypto";
import { getHeapStatistics } from "node:v8";
import { getLogger } from "@rakazo/logging";

// A fatal allocation can kill the process before a stall monitor gets another turn.
// Keep a baseline per boot and report pressure even while jobs are draining.
export function watchWorkerMemory(
  activeRuns: () => number,
  shutdown: AbortSignal,
  heap: () => Pick<
    ReturnType<typeof getHeapStatistics>,
    "used_heap_size" | "heap_size_limit"
  > = getHeapStatistics,
) {
  const boot = randomBytes(8).toString("hex");
  let last = -Infinity;
  let peak = 0;
  let draining = false;
  const sample = () => {
    const { used_heap_size: used, heap_size_limit: limit } = heap();
    peak = Math.max(peak, used);
    const now = performance.now();
    const interval = peak >= limit * 0.7 ? 5_000 : 60_000;
    if (now - last < interval && draining === shutdown.aborted) return;
    const memory = process.memoryUsage();
    draining = shutdown.aborted;
    getLogger().info("worker.memory", {
      "worker.boot": boot,
      "worker.draining": draining,
      "worker.active_runs": activeRuns(),
      "memory.heap_used_bytes": used,
      "memory.heap_peak_bytes": peak,
      "memory.heap_limit_bytes": limit,
      "memory.external_bytes": memory.external,
      "memory.rss_bytes": memory.rss,
    });
    last = now;
    peak = 0;
  };
  sample();
  const timer = setInterval(sample, 1000);
  timer.unref();
  return () => clearInterval(timer);
}
