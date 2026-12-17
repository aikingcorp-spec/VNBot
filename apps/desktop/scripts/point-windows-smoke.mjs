import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import electron from "electron";
import { build } from "esbuild";

const root = path.resolve(import.meta.dirname, "..");
const profile = await mkdtemp(path.join(tmpdir(), "vnbot-point-"));
await cp(
  path.join(root, "native/point/point-windows.ps1"),
  path.join(profile, "native/point/point-windows.ps1"),
);
const script = path.join(profile, "native/point/point-windows.ps1");
const original = await readFile(script, "utf8");
const instrumented = original
  .replace(
    "$ErrorActionPreference =",
    `function Write-Stage([string]$stage) { [System.IO.File]::AppendAllText((Join-Path $PSScriptRoot "stages.txt"),$stage + [Environment]::NewLine) }
Write-Stage "boot"
$ErrorActionPreference =`,
  )
  .replace("Add-Type -AssemblyName", 'Write-Stage "assemblies"\nAdd-Type -AssemblyName')
  .replace(
    "Add-Type -ReferencedAssemblies",
    'Write-Stage "compile"\nAdd-Type -ReferencedAssemblies',
  )
  .replace("while ($null", 'Write-Stage "reading"\nwhile ($null')
  .replace("  if ($line.Length", '  Write-Stage "received"\n  if ($line.Length')
  .replace("  if ($null -ne $reply)", '  Write-Stage "handled"\n  if ($null -ne $reply)')
  .replace("[Console]::Out.Flush()", '[Console]::Out.Flush(); Write-Stage "sent"');
await writeFile(script, instrumented);
const entry = path.join(profile, "probe.mjs");
await build({
  absWorkingDir: root,
  entryPoints: ["scripts/point-windows-probe.ts"],
  outfile: entry,
  bundle: true,
  platform: "node",
  format: "esm",
  external: ["electron"],
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
});
const browser = await chromium.launch({
  channel: "chrome",
  headless: false,
  args: ["--start-maximized"],
});
try {
  const page = await browser.newPage({ viewport: null });
  await page.setContent("<title>VNBot selection test</title><main>Test page</main>");
  await page.bringToFront();
  const child = spawn(electron, [entry, `--user-data-dir=${profile}`], {
    cwd: root,
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 45000,
  });
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    for (const line of chunk.split(/\r?\n/)) {
      if (/^point-test [a-z-]+$/.test(line)) console.log(line);
    }
  });
  const [code] = await once(child, "close");
  if (code !== 0) {
    const stages = path.join(profile, "native/point/stages.txt");
    async function report() {
      const lines = (await readFile(stages, "utf8").catch(() => "")).split(/\r?\n/);
      for (const stage of lines)
        if (
          ["boot", "assemblies", "compile", "reading", "received", "handled", "sent"].includes(
            stage,
          )
        )
          console.log(`point-test ${stage}`);
      await writeFile(stages, "");
    }
    await report();
    const home = path.join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0");
    const base = Object.fromEntries(
      [
        "SystemRoot",
        "WINDIR",
        "TEMP",
        "TMP",
        "USERPROFILE",
        "LOCALAPPDATA",
        "HOME",
        "PATH",
        "LANG",
        "LC_ALL",
      ]
        .filter((k) => process.env[k])
        .map((k) => [k, process.env[k]]),
    );
    for (const [name, env] of Object.entries({
      builtin: { ...base, PSModulePath: path.join(home, "Modules") },
      inherited: { ...base, PSModulePath: process.env.PSModulePath },
      standard: {
        ...base,
        PSModulePath: path.join(home, "Modules"),
        ProgramFiles: process.env.ProgramFiles,
        ProgramData: process.env.ProgramData,
        APPDATA: process.env.APPDATA,
        SystemDrive: process.env.SystemDrive,
      },
      original: base,
    })) {
      console.log(`point-test ${name}`);
      const p = spawn(
        path.join(home, "powershell.exe"),
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          script,
          String(process.pid),
        ],
        { env, windowsHide: true, stdio: "pipe", timeout: 15000 },
      );
      p.stderr.on("data", () => console.log("point-test stderr"));
      p.stdout.on("data", (data) => {
        console.log(
          data.toString().includes('"status":"ok"') ? "point-test ok" : "point-test unexpected",
        );
        p.stdin.end();
      });
      p.stdin.on("error", () => {});
      p.stdin.write('{"op":"front","id":1}\n');
      const timer = setTimeout(() => {
        console.log("point-test eof");
        p.stdin.end();
      }, 7000);
      await once(p, "close");
      clearTimeout(timer);
      await report();
    }
    throw new Error("Windows Point and Ask did not capture the Chrome selection");
  }
} finally {
  await browser.close();
}
