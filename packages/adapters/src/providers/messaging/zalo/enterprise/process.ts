// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { deadlineSignal, withAbort } from "@rakazo/core";
import { deferred } from "./deferred.js";
import type { Command, Emit, Result } from "./protocol.js";
import { ChannelFailure, FromChild, MAX_WAITING, PERSONAL_LIMIT } from "./protocol.js";

export type Channel = {
  call(command: Command, timeout?: number): Promise<Result>;
  stop(): void;
  exited: Promise<void>;
};

// A failed renewal aborts six seconds before expiry. Leave time to kill a hung child and observe exit.
const STOP_MS = 3000;

/** Feed the bytes that were verified directly to Node. The child needs no filesystem permissions. */
export function startProgram(source: string) {
  const child = spawn(
    process.execPath,
    [
      "--permission",
      ...(process.allowedNodeEnvironmentFlags.has("--allow-net") ? ["--allow-net"] : []),
      "--max-old-space-size=384",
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
  const accounts = new Map<
    number | undefined,
    {
      receive(frame: FromChild): void;
      stop(): void;
      end(): void;
    }
  >();
  let latest = 0;
  let shared: boolean | undefined;
  const known = deferred<void>();
  let ending = false;
  const kill = () => {
    ending = true;
    child.kill("SIGKILL");
  };
  const exited = () => {
    ending = true;
    known.resolve();
    for (const owner of accounts.values()) owner.end();
  };
  child.once("error", () => {
    if (child.pid === undefined) exited();
    else kill();
  });
  child.once("exit", exited);
  child.stdin!.on("error", kill).end(source);
  const send = (frame: object) => {
    if (child.connected)
      child.send(frame, (error) => {
        if (error) kill();
      });
    else kill();
  };

  child.on("message", (raw) => {
    const parsed = FromChild.safeParse(raw);
    if (!parsed.success) {
      if (!latest) return kill();
      const account = raw && typeof raw === "object" && "account" in raw ? raw.account : undefined;
      if (typeof account === "number") accounts.get(account)?.stop();
      return;
    }
    const frame = parsed.data;
    const owner = accounts.get(shared === false && frame.account === undefined ? 1 : frame.account);
    if (owner) owner.receive(frame);
    else if (
      latest === 1 &&
      shared === undefined &&
      frame.account === undefined &&
      "result" in frame
    ) {
      // A signed release predating account handles may run only on a pipe of its own.
      accounts.get(1)?.receive(frame);
    } else if ("event" in frame) send({ v: 1, account: frame.account, id: frame.id, saved: false });
  });

  function open(emit: Emit, signal: AbortSignal, personal = true, crashed?: () => void): Channel {
    signal.throwIfAborted();
    if (ending || (accounts.size && (!personal || !available())))
      throw new ChannelFailure("unavailable");
    const account = personal ? ++latest : undefined;
    const done = deferred<void>();
    const requests = new Map<string, (result: Result) => void>();
    let events = 0;
    let stopping = false;
    let described = false;
    const end = () => {
      if (!accounts.delete(account)) return;
      signal.removeEventListener("abort", stop);
      if (!stopping) crashed?.();
      stopping = true;
      for (const resolve of requests.values()) resolve({ error: "unavailable" });
      requests.clear();
      done.resolve();
    };
    const stop = () => {
      if (stopping) return;
      stopping = true;
      if (accounts.size === 1 || !shared) return kill();
      // An abort can land before the caller has had a turn to send the handshake.
      if (!described) send({ v: 1, account, id: randomUUID(), command: { type: "describe" } });
      void request({ type: "stop" }, STOP_MS).then((result) => {
        if (result.error) kill();
        else {
          end();
          if (!accounts.size) kill();
        }
      }, kill);
    };
    const receive = (frame: FromChild) => {
      if ("result" in frame) {
        const resolve = requests.get(frame.id);
        if (resolve && personal && shared === undefined) {
          shared = frame.account === account;
          known.resolve();
        }
        resolve?.(frame.result);
        return;
      }
      if (stopping || ++events > MAX_WAITING) return stop();
      const ack = (saved: boolean) => {
        events--;
        if (!stopping && child.connected && accounts.has(account))
          send({ v: 1, account, id: frame.id, saved });
      };
      void Promise.resolve()
        .then(() => emit(frame.event))
        .then(
          () => ack(true),
          () => ack(false),
        );
    };
    async function request(command: Command, timeout: number, cancel?: AbortSignal) {
      const id = randomUUID();
      const answer = deferred<Result>();
      requests.set(id, answer.resolve);
      try {
        if (command.type === "describe") described = true;
        send({ v: 1, account, id, command });
        return await withAbort(answer.promise, deadlineSignal(timeout, cancel));
      } finally {
        requests.delete(id);
      }
    }
    accounts.set(account, { receive, stop, end });
    signal.addEventListener("abort", stop, { once: true });
    return {
      exited: done.promise,
      stop,
      async call(command, timeout = 25000) {
        if (ending || stopping || !child.connected || signal.aborted)
          throw new ChannelFailure("unavailable");
        try {
          return await request(command, timeout, signal);
        } catch {
          stop();
          throw new ChannelFailure("unavailable");
        }
      },
    };
  }
  function available() {
    return !ending && shared === true && accounts.size < PERSONAL_LIMIT;
  }
  /** `known` settles once it answered whether it takes several accounts, or ended before. */
  return { open, available, known: known.promise };
}

export function startChannel(source: string, emit: Emit, signal: AbortSignal): Channel {
  signal.throwIfAborted();
  return startProgram(source).open(emit, signal, false);
}
