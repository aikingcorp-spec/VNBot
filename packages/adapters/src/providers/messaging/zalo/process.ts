import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { deadlineSignal, withAbort } from "@rakazo/core";
import { deferred } from "./deferred.js";
import type { Command, Emit, Result } from "./protocol.js";
import { ChannelFailure, FromChild } from "./protocol.js";

/** Feed the bytes that were verified directly to Node. The child needs no filesystem permissions. */
export function startChannel(source: string, emit: Emit, signal: AbortSignal) {
  signal.throwIfAborted();
  const child = spawn(
    process.execPath,
    [
      "--permission",
      ...(process.allowedNodeEnvironmentFlags.has("--allow-net") ? ["--allow-net"] : []),
      "--max-old-space-size=384",
      // One of these runs per account and mostly waits, so it trades speed for memory.
      "--max-semi-space-size=1",
      "--optimize-for-size",
      "--input-type=module",
      "-",
    ],
    {
      env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {},
      stdio: ["pipe", "ignore", "ignore", "ipc"],
      windowsHide: true,
    },
  );
  const done = deferred<void>();
  const requests = new Map<string, (result: Result) => void>();
  const stop = () => {
    child.kill("SIGKILL");
  };
  const exited = () => {
    signal.removeEventListener("abort", stop);
    for (const resolve of requests.values()) resolve({ error: "unavailable" });
    requests.clear();
    done.resolve();
  };
  child.once("error", exited);
  child.once("exit", exited);
  signal.addEventListener("abort", stop, { once: true });
  child.stdin!.on("error", stop).end(source);
  let events = 0;
  child.on("message", (raw) => {
    const parsed = FromChild.safeParse(raw);
    if (!parsed.success) return stop();
    const frame = parsed.data;
    if ("result" in frame) {
      requests.get(frame.id)?.(frame.result);
      return;
    }
    // Messages wait here while the server is away for a moment; more than this is a fault.
    if (++events > 256) return stop();
    const ack = (saved: boolean) => {
      events--;
      if (child.connected)
        child.send({ v: 1, id: frame.id, saved }, (error) => {
          if (error) stop();
        });
    };
    void emit(frame.event).then(
      () => ack(true),
      () => ack(false),
    );
  });
  async function call(command: Command, timeout = 25000) {
    if (!child.connected || signal.aborted) throw new ChannelFailure("unavailable");
    const id = randomUUID();
    const answer = deferred<Result>();
    requests.set(id, answer.resolve);
    try {
      child.send({ v: 1, id, command }, (error) => {
        if (error) stop();
      });
      return await withAbort(answer.promise, deadlineSignal(timeout, signal));
    } catch {
      stop();
      throw new ChannelFailure("unavailable");
    } finally {
      requests.delete(id);
    }
  }
  return { call, stop, exited: done.promise };
}
