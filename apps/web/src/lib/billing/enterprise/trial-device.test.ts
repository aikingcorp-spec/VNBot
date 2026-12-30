// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { deferred } from "@rakazo/core/test-async";
import { describe, expect, it, vi } from "vitest";
import type { RpcClient } from "../../query/rpc";
import { startTrialDeviceCheck } from "./trial-device";

function client(script: string | null) {
  return { billing: { trialDeviceCheck: vi.fn(async () => ({ script })) } } as unknown as RpcClient;
}

type Load = NonNullable<NonNullable<Parameters<typeof startTrialDeviceCheck>[1]>["load"]>;

const module = (collect: () => Promise<unknown>) => async () => ({
  default: async () => collect,
});

describe("trial device check", () => {
  it("loads the script the server names and produces a new event each time", async () => {
    let count = 0;
    const load = vi.fn(module(async () => `event-${++count}`));
    const check = startTrialDeviceCheck(client("/api/check.js"), { load });
    await expect(check()).resolves.toBe("event-1");
    await expect(check()).resolves.toBe("event-2");
    expect(load).toHaveBeenCalledExactlyOnceWith("/api/check.js");
  });

  it("loads nothing when the server names no script", async () => {
    const load = vi.fn(module(async () => "event"));
    await expect(startTrialDeviceCheck(client(null), { load })()).resolves.toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  });

  it.each([
    ["a blocked script", () => Promise.reject(new Error("blocked"))],
    ["a failing collection", module(() => Promise.reject(new Error("quota")))],
    ["an answer that is not an id", module(async () => ({ id: "event" }))],
    ["an empty id", module(async () => "")],
    ["an oversized id", module(async () => "x".repeat(129))],
  ])("goes on without an event after %s", async (_name, load) => {
    await expect(
      startTrialDeviceCheck(client("/api/check.js"), { load })(),
    ).resolves.toBeUndefined();
  });

  it("goes on when the server cannot say what to load", async () => {
    await expect(startTrialDeviceCheck({ billing: {} } as never)()).resolves.toBeUndefined();
  });

  it("does not prepare a script that arrives after the dialog closes", async () => {
    const response = deferred<Awaited<ReturnType<Load>>>();
    const load: Load = () => response.promise;
    const prepare = vi.fn(async () => async () => "late-event");
    const open = new AbortController();
    const start = vi.fn(load);
    const check = startTrialDeviceCheck(client("/api/check.js"), {
      load: start,
      open: open.signal,
    });
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    open.abort();
    response.resolve({ default: prepare });
    await expect(check()).resolves.toBeUndefined();
    expect(prepare).not.toHaveBeenCalled();
  });

  it("stops waiting for a script that never answers", async () => {
    const never = deferred<never>();
    const check = startTrialDeviceCheck(client("/api/check.js"), {
      load: () => never.promise,
      waitMs: 10,
    });
    await expect(check()).resolves.toBeUndefined();
  });
});
