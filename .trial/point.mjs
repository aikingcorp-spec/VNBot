// Times the screen helper's start with different module settings. Prints names and
// milliseconds only, never a value.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const script = path.join(import.meta.dirname, "../apps/desktop/native/point/point-windows.ps1");
const eager = path.join(import.meta.dirname, "eager.ps1");
fs.writeFileSync(
  eager,
  fs
    .readFileSync(script, "utf8")
    .replace(
      '$ErrorActionPreference = "Stop"',
      '$ErrorActionPreference = "Stop"\n$PSModuleAutoLoadingPreference = "None"\nImport-Module "$PSHOME\\Modules\\Microsoft.PowerShell.Utility\\Microsoft.PowerShell.Utility.psd1"',
    ),
);
const passed = ["SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA", "HOME", "PATH", "PSModulePath"];
const pick = (names) => {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => wanted.has(name.toLowerCase())),
  );
};
const builtIn = path.join(pick(["SystemRoot"]).SystemRoot ?? "C:\\Windows", "System32\\WindowsPowerShell\\v1.0\\Modules");
const own = Object.fromEntries(
  Object.entries(pick(passed)).filter(([name]) => name.toLowerCase() !== "psmodulepath"),
);

function time(file, env) {
  return new Promise((done) => {
    const started = Date.now();
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file, String(process.pid)],
      { env, windowsHide: true },
    );
    const finish = (ms) => {
      clearTimeout(limit);
      child.kill();
      done(ms);
    };
    const limit = setTimeout(() => finish(-1), 60_000);
    child.stderr.resume();
    child.stdout.once("data", () => finish(Date.now() - started));
    child.stdin.write('{"op":"front","id":1}\n');
  });
}

for (let round = 1; round <= 2; round++) {
  console.log("point", round, "built-in modules only", await time(script, { ...own, PSModulePath: builtIn }));
  console.log("point", round, "no module search", await time(eager, pick(passed)));
  console.log("point", round, "passed today", await time(script, pick(passed)));
  console.log("point", round, "passed today plus cache location", await time(script, pick([...passed, "PSModuleAnalysisCachePath"])));
}
process.exit(0);
