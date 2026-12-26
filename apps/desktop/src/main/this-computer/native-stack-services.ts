import { rm } from "node:fs/promises";
import { STOP_WITH_COMPUTERS_SIGNAL } from "@rakazo/core/node/shutdown-signals";
import type { NativeRuntimeOptions, NativeRuntimeService } from "../native-runtime.js";

/** Allow a minute to drain jobs and three to save computers, plus time to exit. */
const WORKER_SHUTDOWN_GRACE_MS = 5 * 60_000;

export function nativeStackServices(input: {
  api: NativeRuntimeService;
  web: NativeRuntimeService;
  worker: NativeRuntimeService;
  stopWorkerAndSave?(graceMs: number): Promise<void>;
  health: string;
  saveComputers: () => boolean;
}): Pick<NativeRuntimeOptions, "api" | "worker"> {
  let apiStopped = false;
  const api: NativeRuntimeService = {
    async start(signal) {
      apiStopped = false;
      await input.api.start(signal);
      await input.web.start(signal);
    },
    async stop() {
      if (apiStopped) return;
      await input.web.stop();
      await input.api.stop();
      apiStopped = true;
    },
    async forceStop() {
      await input.web.stop();
      if (input.api.forceStop) await input.api.forceStop();
      else await input.api.stop();
      apiStopped = true;
    },
  };
  return {
    api,
    worker: {
      async start(signal) {
        await rm(input.health, { force: true });
        await input.worker.start(signal);
      },
      async stop() {
        if (!input.saveComputers()) return input.worker.stop();
        // A chat turn in the API could otherwise start a computer again during its save.
        await api.stop();
        if (input.stopWorkerAndSave)
          await input.stopWorkerAndSave(WORKER_SHUTDOWN_GRACE_MS);
        else await input.worker.stop(STOP_WITH_COMPUTERS_SIGNAL, WORKER_SHUTDOWN_GRACE_MS);
      },
      forceStop: () => input.worker.forceStop?.() ?? input.worker.stop(),
    },
  };
}
