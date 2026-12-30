// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { deadlineSignal, withAbort } from "@rakazo/core";
import type { RpcClient } from "../../query/rpc";

const WAIT_MS = 3_000;

type Collect = () => Promise<unknown>;
type CollectorModule = { default: () => Promise<Collect> };

const importScript = (url: string): Promise<CollectorModule> => import(/* @vite-ignore */ url);

/** Prepares collection while the phone step is open. An unavailable check yields no event. */
export function startTrialDeviceCheck(
  client: RpcClient,
  {
    load = importScript,
    waitMs = WAIT_MS,
    open,
  }: {
    load?: typeof importScript;
    waitMs?: number;
    open?: AbortSignal;
  } = {},
) {
  const prepared = Promise.resolve().then(async () => {
    const signal = deadlineSignal(waitMs, open);
    try {
      signal.throwIfAborted();
      const { script } = await withAbort(
        client.billing.trialDeviceCheck(undefined, { signal }),
        signal,
      );
      if (!script?.startsWith("/api/")) return;
      const module = await withAbort(load(script), signal);
      return await withAbort(module.default(), signal);
    } catch {
      return undefined;
    }
  });

  return async (): Promise<string | undefined> => {
    const signal = deadlineSignal(waitMs, open);
    try {
      const collect = await withAbort(prepared, signal);
      signal.throwIfAborted();
      if (!collect) return;
      const event = await withAbort(collect(), signal);
      if (typeof event === "string" && event.length > 0 && event.length <= 128) return event;
    } catch {
      return undefined;
    }
  };
}
