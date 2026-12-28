import { promisify } from "node:util";

type Send = (message: string, done: (error: Error | null) => void) => void;

export function workerShutdown(deps: {
  stop: (withComputers: boolean) => Promise<void>;
  send?: Send;
  exit: () => void;
  failed: (error: unknown) => Promise<void>;
}) {
  let stopping: Promise<void> | undefined;
  async function finish(withComputers: boolean, reply?: Send) {
    await deps.stop(withComputers);
    if (withComputers && reply) await promisify(reply)("shutdown-with-computers-complete");
    deps.exit();
  }
  // A second signal must not exit while the first request is still flushing its reply.
  return (message: unknown, fromParent = false) => {
    if (message !== "shutdown" && message !== "shutdown-with-computers") return;
    stopping ??= finish(
      message === "shutdown-with-computers",
      fromParent ? deps.send : undefined,
    ).catch(deps.failed);
    return stopping;
  };
}
