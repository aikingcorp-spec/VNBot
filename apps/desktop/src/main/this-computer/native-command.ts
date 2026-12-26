import { execFile, spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { withAbort } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";
import { redactProcessLogChunk } from "../native-process.js";
import type { NativeRuntimeService } from "../native-runtime.js";
import { smokeLog } from "../native-smoke.js";
import { spawnInWindowsJob } from "../windows/process-job.js";

async function endProcessGroup(pid: number, signal: AbortSignal) {
  try {
    process.kill(-pid, "SIGKILL");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ESRCH") return;
    throw error;
  }
  // An orphan may remain as a zombie until the system reaps it. Wait only for living members.
  for (;;) {
    const members = await runNativeCommand(
      "/bin/ps",
      ["-A", "-o", "pgid=", "-o", "stat="],
      "/",
      { LC_ALL: "C" },
      signal,
    );
    const alive = members.split("\n").some((line) => {
      const [group, state] = line.trim().split(/\s+/);
      return Number(group) === pid && !state?.startsWith("Z");
    });
    if (!alive) return;
    await sleep(50, undefined, { signal });
  }
}

export function runNativeCommand(
  executable: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  options: { timeoutMs?: number; logFile?: string } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      executable,
      args,
      {
        cwd,
        env,
        signal,
        timeout: options.timeoutMs ?? 120_000,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          smokeLog(
            `RAKAZO_DESKTOP_SMOKE command=${path.basename(args[0] ?? executable)} ${redactProcessLogChunk(String(stderr || stdout || error.code || error.name)).slice(-8000)}`,
          );
        }
        const settle = () =>
          error
            ? reject(new Error("Native command failed.", { cause: error }))
            : resolve(stdout.trim());
        if (!options.logFile) return settle();
        // Without this file a customer's failed first start leaves nothing to diagnose.
        const outcome = error
          ? `\n[exit code=${error.code ?? "-"} signal=${error.signal ?? "-"} killed=${error.killed === true}]\n`
          : "\n[exit code=0]\n";
        writeFile(options.logFile, redactProcessLogChunk(`${stdout}${stderr}${outcome}`))
          .catch((logError: unknown) => {
            smokeLog(
              `RAKAZO_DESKTOP_SMOKE command-log=${logError instanceof Error ? logError.name : "unknown"}`,
            );
          })
          .finally(settle);
      },
    );
  });
}

/** A migration can start Prisma and other children while keeping the database open. */
export function ownedNativeCommand(input: {
  node: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  logFile: string;
  onOutput(stdout: string): void;
}): NativeRuntimeService {
  let owned:
    | {
        pid: number | undefined;
        closed: Promise<number | null>;
        job?: ReturnType<typeof spawnInWindowsJob>["job"];
      }
    | undefined;
  return {
    async start(signal) {
      signal.throwIfAborted();
      await mkdir(path.dirname(input.logFile), { recursive: true });
      signal.throwIfAborted();
      const options = { cwd: input.cwd, env: input.env, windowsHide: true };
      const launch =
        process.platform === "win32"
          ? spawnInWindowsJob(input.node, input.node, input.args, {
              ...options,
              stdio: ["ignore", "pipe", "pipe"],
            })
          : { child: spawn(input.node, input.args, { ...options, detached: true }) };
      const { child } = launch;
      child.stdin?.end();
      const closed = new Promise<number | null>((resolve) => child.once("close", resolve));
      child.on("error", () => {});
      const job = "job" in launch ? launch.job : undefined;
      owned = { pid: child.pid, closed, job };
      let stdout = "";
      let stderr = "";
      const limit = 1024 * 1024;
      child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
        stdout = (stdout + chunk).slice(0, limit);
      });
      child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
        stderr = (stderr + chunk).slice(0, limit);
      });
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(input.timeoutMs)]);
      let code: number | null = null;
      try {
        code = await withAbort(closed, deadline);
        await job?.wait(deadline);
        deadline.throwIfAborted();
        if (code !== 0)
          throw new Error("Native command failed.", {
            cause: Object.assign(new Error("Migration exited."), { code }),
          });
        input.onOutput(stdout);
      } finally {
        await bestEffort(
          "write native command log",
          writeFile(
            input.logFile,
            redactProcessLogChunk(`${stdout}${stderr}\n[exit code=${code ?? "-"}]\n`),
          ),
        );
      }
    },
    async stop() {
      const current = owned;
      if (!current) return;
      const deadline = AbortSignal.timeout(5_000);
      if (current.job) {
        await current.job.terminate(deadline);
      } else if (current.pid) await endProcessGroup(current.pid, deadline);
      await withAbort(current.closed, deadline);
      current.job?.close();
      owned = undefined;
    },
  };
}

export function nativeDatabaseMigration(input: {
  node: string;
  bundle: string;
  env: NodeJS.ProcessEnv;
  logFile: string;
  onDockerSelected(): void;
}): NativeRuntimeService {
  const command = ownedNativeCommand({
    node: input.node,
    args: [
      path.join(input.bundle, "apps", "api", "dist", "cli", "migrate-database.js"),
      "--keep-update-copy",
      ...(process.platform === "linux" ? [] : ["--desktop-computer-host"]),
    ],
    cwd: input.bundle,
    env: {
      ...input.env,
      // Keep the verified Windows runtime free of files generated by the config loader.
      ...(process.platform === "win32" ? { JITI_FS_CACHE: "0" } : {}),
    },
    // Antivirus can slow a first Windows migration while it scans the bundle.
    timeoutMs: 10 * 60_000,
    logFile: input.logFile,
    onOutput: (output) => {
      if (output.split(/\r?\n/).includes("desktop-computer-host=docker")) input.onDockerSelected();
    },
  });
  return {
    ...command,
    async start(signal) {
      try {
        await command.start(signal);
      } catch (error) {
        throw updateFailure(error);
      }
    },
  };
}

/** The migrate command's exit code when the disk has no room for its copy of the data. */
const UPDATE_NEEDS_DISK_SPACE_EXIT_CODE = 28;

/** Gives that exit the system code the setup window and diagnostics already recognize. */
export function updateFailure(error: unknown) {
  const cause = error instanceof Error ? error.cause : undefined;
  return cause instanceof Error && Reflect.get(cause, "code") === UPDATE_NEEDS_DISK_SPACE_EXIT_CODE
    ? Object.assign(new Error("Not enough disk space to update."), { code: "ENOSPC" })
    : error;
}
