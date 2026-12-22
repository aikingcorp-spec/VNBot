import { deadlineSignal, withAbort } from "@rakazo/core";
import type { RpcClient } from "../query/rpc";

/** The longest a trial waits for the device check before going on without it. */
const WAIT_MS = 3_000;

type Collect = () => Promise<unknown>;
type CollectorModule = { default: () => Promise<Collect> };

const importScript = (url: string): Promise<CollectorModule> => import(/* @vite-ignore */ url);

/**
 * Loads whatever the server names for recognizing this device, and returns a function producing
 * one event id. Nothing it does may stop the trial: any failure answers undefined.
 */
export function startTrialDeviceCheck(client: RpcClient, load = importScript, waitMs = WAIT_MS) {
  const collector = (async () => {
    const { script } = await client.billing.trialDeviceCheck();
    if (script) return (await load(script)).default();
  })();
  // Each caller below handles the failure; this only keeps it from being reported as unhandled.
  void Promise.allSettled([collector]);
  return async (): Promise<string | undefined> => {
    try {
      const event = await withAbort(
        collector.then((collect) => collect?.()),
        deadlineSignal(waitMs),
      );
      return typeof event === "string" && event.length <= 128 ? event : undefined;
    } catch {
      return undefined;
    }
  };
}
