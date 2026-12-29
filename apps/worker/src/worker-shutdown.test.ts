import { deferred, flush } from "@rakazo/core/test-async";
import { expect, it, vi } from "vitest";
import { workerShutdown } from "./worker-shutdown.js";

it("saves computers before replying and waits for delivery even if a signal arrives", async () => {
  const saved = deferred();
  const sent = deferred<(error: Error | null) => void>();
  const events: string[] = [];
  const shutdown = workerShutdown({
    stop: async (withComputers) => {
      events.push(withComputers ? "save" : "drain");
      await saved.promise;
    },
    send: (message, done) => {
      events.push(message);
      sent.resolve(done);
    },
    exit: () => events.push("exit"),
    failed: async (error) => {
      throw error;
    },
  });
  const done = shutdown("shutdown-with-computers", true);
  expect(events).toEqual(["save"]);
  saved.resolve();
  const delivered = await sent.promise;
  expect(shutdown("shutdown")).toBe(done);
  await flush();
  expect(events).toEqual(["save", "shutdown-with-computers-complete"]);
  delivered(null);
  await done;
  expect(events.at(-1)).toBe("exit");
});

it("reports a failed save without confirming it or exiting cleanly", async () => {
  const failure = new Error("save failed");
  const send = vi.fn();
  const exit = vi.fn();
  const failed = vi.fn(async () => {});
  const shutdown = workerShutdown({
    stop: async () => {
      throw failure;
    },
    send,
    exit,
    failed,
  });
  await shutdown("shutdown-with-computers", true);
  expect(send).not.toHaveBeenCalled();
  expect(exit).not.toHaveBeenCalled();
  expect(failed).toHaveBeenCalledWith(failure);
});

it("ignores unrelated messages and drains an ordinary shutdown without a save receipt", async () => {
  const stop = vi.fn(async () => {});
  const send = vi.fn();
  const exit = vi.fn();
  const shutdown = workerShutdown({ stop, send, exit, failed: vi.fn() });
  shutdown("other", true);
  expect(stop).not.toHaveBeenCalled();
  await shutdown("shutdown", true);
  expect(stop).toHaveBeenCalledWith(false);
  expect(send).not.toHaveBeenCalled();
  expect(exit).toHaveBeenCalledOnce();
});
