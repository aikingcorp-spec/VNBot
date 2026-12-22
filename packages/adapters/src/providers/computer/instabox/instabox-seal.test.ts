/**
 * The guest scripts against real processes and files. Root, `mount` and `findmnt` are not
 * available to a test, so a small mount table stands in for them, and `ps` lists only the
 * processes this file starts: the script stops processes by user, which here is the test's own.
 */
import type { ChildProcess } from "node:child_process";
import { execFile, spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  appendFile,
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { flush } from "@rakazo/core/test-async";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SealGuest } from "./instabox-seal.js";
import { inspectSealCommand, liftSealCommand, sealCommand } from "./instabox-seal.js";

const linux =
  process.platform === "linux" &&
  (process.getuid?.() ?? 0) >= 1000 &&
  spawnSync("find", ["--version"]).stdout?.toString().includes("GNU");

const FINDMNT = `#!/bin/sh
column=$2
flag=$3
at=$4
case "$column:$flag" in
  TARGET:) awk '{print $1}' "$MOUNTS" ;;
  MAJ:MIN:) awk '{print $2}' "$MOUNTS" ;;
  MAJ:MIN:--target) awk -v at="$at" 'index(at "/", $1 "/") == 1 && length($1) >= best { best = length($1); dev = $2 } END { print dev }' "$MOUNTS" ;;
  TARGET:--mountpoint) awk -v at="$at" '$1 == at { print $1; found = 1 } END { exit !found }' "$MOUNTS" ;;
  OPTIONS:--mountpoint) awk -v at="$at" '$1 == at { print $3; found = 1 } END { exit !found }' "$MOUNTS" ;;
  *) echo "unexpected findmnt $*" >&2; exit 2 ;;
esac
`;
const MOUNT = `#!/bin/sh
echo "mount $*" >> "$LOG"
if [ "$1" = --bind ]; then echo "$3 8:1 rw" >> "$MOUNTS"; exit 0; fi
awk -v at="$3" '$1 == at { $3 = "ro" } { print }' "$MOUNTS" > "$MOUNTS.next" && mv "$MOUNTS.next" "$MOUNTS"
`;
const UMOUNT = `#!/bin/sh
echo "umount $*" >> "$LOG"
awk -v at="$3" '$1 != at { print }' "$MOUNTS" > "$MOUNTS.next" && mv "$MOUNTS.next" "$MOUNTS"
`;
const PS = `#!/bin/sh
[ -z "$EXTRA_PROCESS" ] || echo "$EXTRA_PROCESS"
[ ! -s "$PIDS" ] || /usr/bin/ps -o pid=,ruid=,euid=,stat=,comm= -p "$(paste -sd, "$PIDS")" || true
`;

describe.skipIf(!linux)("instabox workspace seal (real shell)", () => {
  let root: string;
  let workspace: string;
  let guest: SealGuest;
  let env: NodeJS.ProcessEnv;
  const children: ChildProcess[] = [];

  const at = (...parts: string[]) => path.join(root, ...parts);
  const text = (file: string) => readFile(file, "utf8");
  const notes = () => path.join(workspace, "guest-notes.txt");

  beforeEach(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), "workspace-seal-")));
    workspace = at("home", "rakazo-home");
    const bin = at("bin");
    await mkdir(workspace, { recursive: true });
    await mkdir(bin);
    await symlink(at("home"), at("user-home"));
    for (const [name, script] of Object.entries({
      findmnt: FINDMNT,
      mount: MOUNT,
      umount: UMOUNT,
      ps: PS,
      sudo: '#!/bin/sh\nshift\nexec "$@"\n',
      systemctl: '#!/bin/sh\necho "systemctl $*" >> "$LOG"\n',
    })) {
      await writeFile(path.join(bin, name), script);
      await chmod(path.join(bin, name), 0o755);
    }
    await writeFile(at("mounts"), `${at("home")} 8:1 rw\n`);
    await writeFile(at("pids"), "");
    await writeFile(at("log"), "");
    await writeFile(path.join(workspace, "notes.txt"), "kept");
    guest = {
      // Reached through a link, as the guest's home is.
      workspace: at("user-home", "rakazo-home"),
      marker: at("seal-marker"),
      path: `${bin}:/usr/bin:/bin`,
      cgroups: at("cgroups"),
    };
    env = {
      PATH: guest.path,
      MOUNTS: at("mounts"),
      PIDS: at("pids"),
      LOG: at("log"),
      EXTRA_PROCESS: "",
    };
  });

  afterEach(async () => {
    for (const child of children.splice(0)) child.kill("SIGKILL");
    await rm(root, { recursive: true, force: true });
  });

  function run(command: string) {
    return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
      execFile("bash", ["-c", command], { env, cwd: root }, (error, stdout, stderr) =>
        resolve({ code: error ? Number(error.code) : 0, stdout: stdout.trim(), stderr }),
      );
    });
  }

  /** A guest program; `listed` puts it among the workspace user's processes. */
  async function program(script: string, { listed = true, cwd = root } = {}) {
    const child = spawn("bash", ["-c", `${script}\n`], { cwd, stdio: "ignore" });
    children.push(child);
    if (listed) await appendFile(at("pids"), `${child.pid}\n`);
    await flush();
    return child;
  }
  const stopped = (child: ChildProcess) =>
    vi.waitFor(() => expect(child.exitCode !== null || child.signalCode !== null).toBe(true));

  it("stops every writer, mounts the workspace read-only and fingerprints its files", async () => {
    const appender = await program(
      `while :; do echo line >> guest-notes.txt; sleep 0.05; done`,
      { cwd: workspace },
    );
    const stubborn = await program(`trap '' TERM; while :; do sleep 0.05; done`);
    // Another user's service holding a file open, which no process list by user would name.
    const holder = await program(`exec 7>>${workspace}/held.txt; while :; do sleep 0.05; done`, {
      listed: false,
    });
    const unrelated = await program("while :; do sleep 0.05; done", { listed: false });
    await mkdir(path.join(workspace, ".browser-profiles", "chromium-bot-1"), { recursive: true });
    const lock = path.join(workspace, ".browser-profiles", "chromium-bot-1", "SingletonLock");
    await symlink("gone-host-1", lock);
    await vi.waitFor(() => expect(existsSync(notes())).toBe(true));
    await vi.waitFor(() => expect(existsSync(path.join(workspace, "held.txt"))).toBe(true));

    const sealed = await run(sealCommand(guest));

    expect(sealed.stderr).toBe("");
    expect(sealed.code).toBe(0);
    expect(sealed.stdout).toMatch(/^[0-9a-f]{64}$/);
    await Promise.all([appender, stubborn, holder].map(stopped));
    expect(unrelated.signalCode).toBeNull();
    const written = await text(notes());
    expect(written.startsWith("line\n")).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await text(notes())).toBe(written);
    expect(existsSync(lock)).toBe(false);
    expect(await text(at("log"))).toContain(`mount -o remount,bind,ro ${workspace}`);
    expect(await run(inspectSealCommand(guest))).toMatchObject({ code: 0, stdout: sealed.stdout });
    // Sealing again is how a second save starts.
    expect(await run(sealCommand(guest))).toMatchObject({ code: 0, stdout: sealed.stdout });
    expect((await text(at("log"))).split("mount --bind")).toHaveLength(2);
  }, 60_000);

  it("changes the fingerprint for any saved file and ignores files a save leaves out", async () => {
    const sealed = (await run(sealCommand(guest))).stdout;
    const inspect = async () => (await run(inspectSealCommand(guest))).stdout;

    await writeFile(path.join(workspace, "debug.log"), "not saved");
    await mkdir(path.join(workspace, "node_modules"), { recursive: true });
    await writeFile(path.join(workspace, "node_modules", "x.js"), "not saved");
    expect(await inspect()).toBe(sealed);

    await writeFile(path.join(workspace, "notes.txt"), "KEPT");
    const rewritten = await inspect();
    expect(rewritten).not.toBe(sealed);
    await chmod(path.join(workspace, "notes.txt"), 0o755);
    const executable = await inspect();
    expect(executable).not.toBe(rewritten);
    await writeFile(path.join(workspace, "a\tname\nwith breaks"), "new");
    const added = await inspect();
    expect(added).not.toBe(executable);
    await rm(path.join(workspace, "notes.txt"));
    expect(await inspect()).not.toBe(added);
  }, 30_000);

  it("reports a broken seal once the workspace could be written again", async () => {
    expect((await run(sealCommand(guest))).code).toBe(0);
    const table = await text(at("mounts"));

    for (const broken of [
      table.replace(`${workspace} 8:1 ro`, `${workspace} 8:1 rw`),
      `${at("home")} 8:1 rw\n`,
      `${table}${at("elsewhere")} 8:1 rw\n`,
      `${table}${workspace}/inside 0:9 rw\n`,
    ]) {
      await writeFile(at("mounts"), broken);
      expect((await run(inspectSealCommand(guest))).code).toBe(75);
    }
    await writeFile(at("mounts"), table);
    expect((await run(inspectSealCommand(guest))).code).toBe(0);
    await rm(guest.marker);
    expect((await run(inspectSealCommand(guest))).code).toBe(75);
  }, 30_000);

  it.each([
    ["its disk is mounted twice", (home: string) => `${home}-other 8:1 rw\n`, "mounted twice"],
    ["something is mounted inside", (home: string) => `${home}/rakazo-home/x 0:9 rw\n`, "inside"],
    ["it is a mount of its own", (home: string) => `${home}/rakazo-home 8:2 rw\n`, "its own"],
  ])("refuses to seal when %s", async (_why, line, message) => {
    await appendFile(at("mounts"), line(at("home")));

    const result = await run(sealCommand(guest));

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(message);
    expect(await text(at("log"))).not.toContain("mount -o");
  });

  it("refuses to seal while a program keeps coming back", async () => {
    env.EXTRA_PROCESS = `99999999 ${process.getuid!()} ${process.getuid!()} S respawned`;

    const result = await run(sealCommand(guest));

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("keep restarting");
    expect(await text(at("log"))).not.toContain("mount ");
  }, 60_000);

  it("stops the service of a writer, but never one it runs under", async () => {
    const service = await program("while :; do sleep 0.05; done");
    const sibling = await program("while :; do sleep 0.05; done");
    for (const [pid, unit] of [
      [service.pid, "customer-app.service"],
      [sibling.pid, "guest-agent.service"],
      [process.pid, "guest-agent.service"],
    ] as const) {
      await mkdir(at("cgroups", String(pid)), { recursive: true });
      await writeFile(at("cgroups", String(pid), "cgroup"), `0::/system.slice/${unit}\n`);
    }

    expect((await run(sealCommand(guest))).code).toBe(0);

    const log = await text(at("log"));
    expect(log).toContain("systemctl stop -- customer-app.service");
    expect(log).not.toContain("guest-agent.service");
  }, 30_000);

  it("lifts a seal on the next start and does nothing without one", async () => {
    expect(await run(liftSealCommand(guest))).toMatchObject({ code: 0 });
    expect(await text(at("log"))).toBe("");
    expect((await run(sealCommand(guest))).code).toBe(0);

    expect(await run(liftSealCommand(guest))).toMatchObject({ code: 0, stderr: "" });

    expect(await text(at("log"))).toContain(`umount -l -- ${workspace}`);
    expect(await text(at("mounts"))).toBe(`${at("home")} 8:1 rw\n`);
    expect(existsSync(guest.marker)).toBe(false);
    // A restarted guest has lost the mount but may still hold the marker.
    await writeFile(guest.marker, "");
    await writeFile(at("log"), "");
    expect(await run(liftSealCommand(guest))).toMatchObject({ code: 0 });
    expect(await text(at("log"))).toBe("");
  }, 30_000);
});
