import type { ChildProcess, SpawnOptions } from "node:child_process";
import { spawn } from "node:child_process";
import { createRequire as createNodeRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";

// The bundle already declares `createRequire` and `require`.
const requireNative = createNodeRequire(import.meta.url);

const LAUNCH = `
  const { spawn } = require("node:child_process");
  let child;
  process.on("message", (message) => {
    if (message === "cancel") return child?.kill();
    if (message !== "start" || child) return;
    const [command, ...args] = process.argv.slice(1);
    child = spawn(command, args, { stdio: "inherit", windowsHide: true });
    child.on("error", () => process.exit(1));
    child.on("exit", (code) => process.exit(code ?? 1));
  });
  process.on("disconnect", () => process.exit(1));
`;

function createJob() {
  const koffi = requireNative("koffi") as typeof import("koffi").default;
  const kernel = koffi.load("kernel32.dll");
  const create = kernel.func("void * __stdcall CreateJobObjectW(void *, void *)");
  const set = kernel.func("int __stdcall SetInformationJobObject(void *, int, void *, uint32_t)");
  const query = kernel.func(
    "int __stdcall QueryInformationJobObject(void *, int, void *, uint32_t, void *)",
  );
  const open = kernel.func("void * __stdcall OpenProcess(uint32_t, int, uint32_t)");
  const assign = kernel.func("int __stdcall AssignProcessToJobObject(void *, void *)");
  const terminate = kernel.func("int __stdcall TerminateJobObject(void *, uint32_t)");
  const close = kernel.func("int __stdcall CloseHandle(void *)");
  const handle = create(null, null);
  if (!handle) throw new Error("Could not create a Windows process job.");
  // JOBOBJECT_EXTENDED_LIMIT_INFORMATION on Windows x64/arm64. Close the job on app exit.
  const limits = Buffer.alloc(144);
  limits.writeUInt32LE(0x2000, 16); // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
  if (!set(handle, 9, limits, limits.length)) {
    close(handle);
    throw new Error("Could not configure a Windows process job.");
  }
  const accounting = Buffer.alloc(48); // JOBOBJECT_BASIC_ACCOUNTING_INFORMATION
  const active = () => {
    if (!query(handle, 1, accounting, accounting.length, null))
      throw new Error("Could not check a Windows process job.");
    return accounting.readUInt32LE(40); // ActiveProcesses
  };
  return {
    assign(pid: number) {
      const processHandle = open(0x0101, 0, pid); // PROCESS_SET_QUOTA | PROCESS_TERMINATE
      if (!processHandle) throw new Error("Could not open a Windows process.");
      try {
        if (!assign(handle, processHandle))
          throw new Error("Could not own a Windows process tree.");
      } finally {
        close(processHandle);
      }
    },
    async wait(signal: AbortSignal) {
      while (active() > 0) await sleep(50, undefined, { signal });
    },
    async terminate(signal: AbortSignal) {
      if (active() > 0 && !terminate(handle, 1))
        throw new Error("Could not end a Windows process tree.");
      await this.wait(signal);
    },
    close() {
      close(handle);
    },
  };
}

/** The launcher cannot spawn descendants until Windows assigns it to the job. */
export function spawnInWindowsJob(
  node: string,
  command: string,
  args: string[],
  options: SpawnOptions & {
    stdio: ["ignore", "pipe" | "ignore" | number, "pipe" | "ignore" | number];
  },
): { child: ChildProcess; job: ReturnType<typeof createJob> } {
  const job = createJob();
  let child: ChildProcess | undefined;
  try {
    child = spawn(node, ["-e", LAUNCH, "--", command, ...args], {
      ...options,
      stdio: [...options.stdio, "ipc"],
    });
    child.on("error", () => {});
    if (!child.pid) throw new Error("Could not launch a Windows process.");
    job.assign(child.pid);
    child.send("start", (error) => {
      if (error) child?.kill();
    });
    return { child, job };
  } catch (error) {
    child?.kill();
    job.close();
    throw error;
  }
}
