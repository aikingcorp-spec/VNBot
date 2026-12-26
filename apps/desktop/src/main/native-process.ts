import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { settleWithTimeout, withAbort } from "@rakazo/core";
import type { NativeRuntimeService } from "./native-runtime.js";
import { spawnInWindowsJob } from "./windows/process-job.js";

const PROCESS_LOG_MAX_BYTES = 2 * 1024 * 1024;
const PROCESS_LOG_MAX_LINE_CHARS = 64 * 1024;
const SENSITIVE_LOG_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [
    /((?:authorization|cookie)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"(?!\s*;)|'(?:\\.|[^'\\])*'(?!\s*;)|(?:Basic|Bearer)\s+[^\s,;]+|[^\n]+)/gi,
    "$1[REDACTED]",
  ],
  [/\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]"],
  [
    /((?:token|secret|password|otp)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$))/gi,
    '$1"[REDACTED]"',
  ],
  // Error codes (`code: 'ECONNREFUSED'`, `P3009`) stay readable: they are what the log is for.
  [/((?:token|secret|password|otp)["']?\s*[:=]\s*)[^\s"',;}{]+/gi, "$1[REDACTED]"],
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^:/@\s]+:)[^@\s]+@/gi, "$1[REDACTED]@"],
  [/\bsk-[A-Za-z0-9_-]{12,}\b/g, "[REDACTED_KEY]"],
];

/** Strips tokens, cookies, and OTP secrets before persisting native child logs. */
export function redactProcessLogChunk(chunk: string): string {
  let redacted = chunk;
  for (const [pattern, replacement] of SENSITIVE_LOG_PATTERNS) {
    redacted = redacted.replace(pattern, replacement);
  }
  return redacted;
}

function attachRedactedLogWriter(child: ChildProcess, requestedFile: string): void {
  try {
    mkdirSync(path.dirname(requestedFile), { recursive: true });
    const activeFile = serverLog(requestedFile);
    let size = statSync(activeFile, { throwIfNoEntry: false })?.size ?? 0;
    const writeChunk = (text: string) => {
      try {
        if (size >= PROCESS_LOG_MAX_BYTES) {
          const rotated = `${activeFile}.1`;
          rmSync(rotated, { force: true });
          renameSync(activeFile, rotated);
          size = 0;
        }
        appendFileSync(activeFile, text, "utf8");
        size += Buffer.byteLength(text);
      } catch {
        // Logging failures must never crash or block desktop startup.
      }
    };
    for (const stream of [child.stdout, child.stderr]) {
      if (!stream) continue;
      // null discards the entire oversized line, including any secret split across writes.
      let pending: string | null = "";
      stream.setEncoding("utf8");
      stream.on("data", (chunk: string) => {
        let text = "";
        let start = 0;
        while (start < chunk.length) {
          const newline = chunk.indexOf("\n", start);
          const end = newline === -1 ? chunk.length : newline;
          if (pending !== null) {
            pending =
              pending.length + end - start > PROCESS_LOG_MAX_LINE_CHARS
                ? null
                : pending + chunk.slice(start, end);
          }
          if (newline === -1) break;
          text += pending === null ? "[REDACTED]\n" : `${redactProcessLogChunk(pending)}\n`;
          pending = "";
          start = newline + 1;
        }
        if (text) writeChunk(text);
      });
      stream.once("end", () => {
        if (pending) writeChunk(`${redactProcessLogChunk(pending)}\n`);
      });
    }
  } catch {
    // A full pipe can block the child before it signals readiness.
    child.stdout?.resume();
    child.stderr?.resume();
  }
}

/** Executables and environment come from the desktop composition root, never chat input. */
export function createNativeProcess(input: {
  executable: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  ready(signal: AbortSignal): Promise<void>;
  onMessage?: (value: unknown) => void;
  workerIpcShutdown?: boolean;
  onUnexpectedExit?: () => void;
  /** Optional rotating redacted log destination for stdout/stderr (MB-05). */
  logFile?: string;
  startupTimeoutMs?: number;
  stopTimeoutMs?: number;
}): NativeRuntimeService & { stopAndSaveComputers(graceMs: number): Promise<void> } {
  let owned:
    | {
        child: ChildProcess;
        exited: Promise<void>;
        done: boolean;
        ready: boolean;
        stopping: boolean;
        savedComputers: boolean;
        requestedSave: boolean;
      }
    | undefined;
  async function finishStop(
    graceMs: number,
    send?: (child: ChildProcess) => void | Promise<void>,
    force = false,
  ) {
    const current = owned;
    if (!current) return;
    current.stopping = true;
    try {
      const sent = !current.done ? send?.(current.child) : undefined;
      await withAbort(
        Promise.resolve(sent).then(() => current.exited),
        AbortSignal.timeout(graceMs),
      );
    } catch (error) {
      if (force || current.requestedSave) throw error;
      current.child.kill("SIGKILL");
      await withAbort(current.exited, AbortSignal.timeout(Math.min(graceMs, 5_000)));
    }
    if (
      !force &&
      current.requestedSave &&
      (!current.savedComputers || current.child.exitCode !== 0)
    )
      throw new Error("The worker did not finish saving computers.");
    if (owned === current) owned = undefined;
  }
  return {
    async start(signal) {
      if (owned) throw new Error("Native process already exists.");
      signal.throwIfAborted();
      const output = input.logFile ? ("pipe-log" as const) : smokeOutput(input);
      const baseStdio =
        output === "pipe-log"
          ? (["ignore", "pipe", "pipe"] as const)
          : output === "ignore"
            ? (["ignore", "ignore", "ignore"] as const)
            : output;
      const child = spawn(input.executable, input.args, {
        cwd: input.cwd,
        env: input.env,
        shell: false,
        windowsHide: true,
        stdio:
          input.onMessage || input.workerIpcShutdown
            ? [...baseStdio, "ipc"]
            : output === "ignore"
              ? "ignore"
              : [...baseStdio],
      });
      if (output !== "ignore" && output !== "pipe-log") closeSync(output[1]);
      if (input.logFile) attachRedactedLogWriter(child, input.logFile);
      if (input.onMessage) child.on("message", input.onMessage);
      let resolveExit: () => void = () => {};
      const exited = new Promise<void>((resolve) => {
        resolveExit = resolve;
      });
      const current = {
        child,
        exited,
        done: false,
        ready: false,
        stopping: false,
        savedComputers: false,
        requestedSave: false,
      };
      owned = current;
      if (input.workerIpcShutdown) {
        child.on("message", (message) => {
          if (message === "shutdown-with-computers-complete" && current.requestedSave)
            current.savedComputers = true;
        });
      }
      const startup = new AbortController();
      let spawnError: Error | undefined;
      const finish = () => {
        if (current.done) return;
        current.done = true;
        startup.abort();
        resolveExit();
        if (current.ready && !current.stopping) input.onUnexpectedExit?.();
      };
      child.once("error", (error) => {
        spawnError = error;
        startup.abort();
        // A failed signal does not prove the process exited.
        if (child.pid === undefined) finish();
      });
      child.once(input.workerIpcShutdown ? "close" : "exit", finish);
      const combined = AbortSignal.any([
        signal,
        startup.signal,
        AbortSignal.timeout(input.startupTimeoutMs ?? 30_000),
      ]);
      try {
        // A readiness implementation must honor cancellation, including its network I/O.
        await input.ready(combined);
        combined.throwIfAborted();
        if (current.done) throw new Error("Native process exited.");
        current.ready = true;
      } catch (error) {
        throw new Error("Native process did not become ready.", { cause: spawnError ?? error });
      }
    },
    async stop(signal: NodeJS.Signals = "SIGTERM", graceMs = input.stopTimeoutMs ?? 5_000) {
      await finishStop(graceMs, (child) => {
        if ((input.onMessage || input.workerIpcShutdown) && child.connected) {
          child.send("shutdown", (error) => {
            if (error && child.exitCode === null && child.signalCode === null) child.kill(signal);
          });
        } else child.kill(signal);
      });
    },
    async stopAndSaveComputers(graceMs) {
      const current = owned;
      if (!current || (current.done && !current.requestedSave)) return this.stop();
      if (!current.requestedSave) {
        if (!current.child.connected)
          throw new Error("The worker is not accepting shutdown messages.");
        current.requestedSave = true;
        await finishStop(
          graceMs,
          (child) =>
            new Promise<void>((resolve, reject) => {
              child.send("shutdown-with-computers", (error) => {
                if (error) reject(error);
                else resolve();
              });
            }),
        );
      } else {
        await finishStop(Math.min(graceMs, 5_000));
      }
    },
    async forceStop() {
      await finishStop(
        input.stopTimeoutMs ?? 5_000,
        (child) => {
          child.kill("SIGKILL");
        },
        true,
      );
    },
  };
}

/** A packaged smoke run keeps each child's output in the temporary profile; otherwise none. */
function smokeOutput(input: {
  executable: string;
  args: string[];
}): "ignore" | ["ignore", number, number] {
  const profile = process.env.RAKAZO_PERFORMANCE_USER_DATA;
  if (process.env.RAKAZO_DESKTOP_SMOKE !== "1" || !profile) return "ignore";
  const name = path.basename(input.args[0] ?? input.executable).replace(/[^\w.-]/g, "_");
  try {
    const fd = openSync(
      path.join(profile, `native-${path.basename(input.executable)}-${name}.log`),
      "a",
    );
    return ["ignore", fd, fd];
  } catch {
    return "ignore";
  }
}

/**
 * A previously elevated launch may leave a log this account cannot append to. Log beside it
 * if the app cannot replace it.
 */
export function serverLog(file: string): string {
  for (const attempt of [() => undefined, () => rmSync(file, { force: true })]) {
    try {
      attempt();
      closeSync(openSync(file, "a"));
      return file;
    } catch {}
  }
  return file.replace(/\.log$/, `-${process.pid}.log`);
}

/**
 * PostgreSQL refuses to start from a process with administrator rights, which a Windows account
 * with UAC off (or an elevated launch) has. `pg_ctl` starts the server under a restricted token,
 * as 0.3.9 did, so Windows runs it through `pg_ctl`; other platforms keep the owned child.
 */
export function createPostgresProcess(input: {
  /** Bundled Node launches Windows pg_ctl only after assignment to the process job. */
  node?: string;
  /** The bin directory holding postgres and pg_ctl. */
  bin: string;
  dataDir: string;
  /** Server options after -D, such as -h, -p and -c settings. */
  options: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  ready(signal: AbortSignal): Promise<void>;
  startupTimeoutMs?: number;
  stopTimeoutMs?: number;
  platform?: NodeJS.Platform;
}): NativeRuntimeService {
  const platform = input.platform ?? process.platform;
  if (platform !== "win32") {
    const postgres = createNativeProcess({
      executable: path.join(input.bin, "postgres"),
      args: ["-D", input.dataDir, ...input.options],
      cwd: input.cwd,
      env: input.env,
      ready: input.ready,
      startupTimeoutMs: input.startupTimeoutMs,
      stopTimeoutMs: input.stopTimeoutMs,
    });
    const stop = () => postgres.stop("SIGINT");
    return { ...postgres, stop, forceStop: stop };
  }
  const pgCtl = path.join(input.bin, "pg_ctl.exe");
  let started = false;
  let startupInterrupted = false;
  let clusterJob: ReturnType<typeof spawnInWindowsJob>["job"] | undefined;
  const control = async (args: string[], timeoutMs: number, signal?: AbortSignal) => {
    signal?.throwIfAborted();
    let cancel = () => {};
    const exited = new Promise<number>((resolve, reject) => {
      const starting = args[0] === "start";
      // pg_ctl forwards these handles to its restricted child. Its -l option instead
      // makes cmd.exe reopen the log under the restricted token, which can be denied.
      const output = starting
        ? openSync(serverLog(path.join(input.dataDir, "..", "postgres-server.log")), "a")
        : smokeOutput({ executable: pgCtl, args: [args[0] ?? ""] });
      let child: ChildProcess;
      try {
        const options = {
          cwd: input.cwd,
          env: input.env,
          shell: false,
          windowsHide: true,
          stdio: typeof output === "number" ? (["ignore", output, output] as const) : output,
        };
        if (typeof output === "number" && input.node && process.platform === "win32") {
          const launch = spawnInWindowsJob(input.node, pgCtl, args, {
            ...options,
            stdio: ["ignore", output, output],
          });
          child = launch.child;
          clusterJob = launch.job;
          cancel = () => {
            if (child.connected) child.send("cancel", () => {});
          };
        } else {
          child = spawn(pgCtl, args, {
            ...options,
            stdio: options.stdio === "ignore" ? "ignore" : [...options.stdio],
          });
          cancel = () => {
            child.kill();
          };
        }
      } finally {
        if (output !== "ignore") closeSync(typeof output === "number" ? output : output[1]);
      }
      if (starting) started = true;
      child.once("error", (error) => {
        if (starting && child.pid === undefined) started = false;
        if (child.pid === undefined) reject(error);
      });
      child.once("exit", (code) => {
        if (code === 0 || (args[0] === "status" && code === 3)) resolve(code);
        else reject(new Error("PostgreSQL control failed."));
      });
    });
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      return await withAbort(exited, signal ? AbortSignal.any([signal, timeout]) : timeout);
    } catch (error) {
      if (signal?.aborted || timeout.aborted) {
        if (args[0] === "start") startupInterrupted = true;
        cancel();
        await settleWithTimeout(exited, 2_000);
      }
      throw error;
    }
  };
  const release = () => {
    clusterJob?.close();
    clusterJob = undefined;
    startupInterrupted = false;
    started = false;
  };
  return {
    async start(signal) {
      if (started) throw new Error("Native process already exists.");
      signal.throwIfAborted();
      const timeoutMs = input.startupTimeoutMs ?? 30_000;
      try {
        await control(
          [
            "start",
            "-D",
            input.dataDir,
            "-w",
            "-t",
            String(Math.ceil(timeoutMs / 1000)),
            "-s",
            "-o",
            windowsCommandLine(input.options),
          ],
          timeoutMs + 10_000,
          signal,
        );
        const readySignal = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
        await input.ready(readySignal);
        readySignal.throwIfAborted();
      } catch (error) {
        throw new Error("Native process did not become ready.", { cause: error });
      }
    },
    async stop() {
      if (!started) return;
      const timeout = input.stopTimeoutMs ?? 5_000;
      await control(
        ["stop", "-D", input.dataDir, "-m", "fast", "-w", "-t", String(Math.ceil(timeout / 1000))],
        timeout + 10_000,
      ).catch(async () => {
        // pg_ctl status returns 3 when the cluster is already stopped.
        if ((await control(["status", "-D", input.dataDir], timeout)) === 3) return;
        await control(["stop", "-D", input.dataDir, "-m", "immediate", "-w"], 30_000);
      });
      if (startupInterrupted) {
        // A canceled pg_ctl can leave a launcher that has yet to publish postmaster.pid.
        await clusterJob?.terminate(AbortSignal.timeout(timeout));
      } else {
        await clusterJob?.wait(AbortSignal.timeout(timeout));
      }
      release();
    },
    async forceStop() {
      try {
        await this.stop();
      } catch (error) {
        if (!clusterJob) throw error;
        await clusterJob.terminate(AbortSignal.timeout(input.stopTimeoutMs ?? 5_000));
        if ((await control(["status", "-D", input.dataDir], input.stopTimeoutMs ?? 5_000)) !== 3)
          throw error;
        release();
      }
    },
  };
}

const WINDOWS_CMD_SPECIAL = /[\s"&|<>^()%;,!=]/;

/**
 * Quotes each option for the Windows command line `pg_ctl` passes through `cmd.exe /c` to `postgres`.
 * Unquoted `cmd.exe` metacharacters such as `&` in a user profile path (e.g. `C:\Users\A&B\...`)
 * would otherwise split the command line before `postgres` starts.
 */
export function windowsCommandLine(args: string[]): string {
  return args
    .map((arg) =>
      arg === "" || WINDOWS_CMD_SPECIAL.test(arg)
        ? `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`
        : arg,
    )
    .join(" ");
}
