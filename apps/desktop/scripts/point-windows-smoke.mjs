import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp } from "node:fs/promises";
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
    const base = [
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
    ];
    const extra = [
      "ProgramFiles",
      "SystemDrive",
      "APPDATA",
      "ProgramData",
      "PSModulePath",
      "ComSpec",
      "PROCESSOR_ARCHITECTURE",
      "PATHEXT",
      "HOMEDRIVE",
      "HOMEPATH",
      "ProgramFiles(x86)",
      "ALLUSERSPROFILE",
      "ProgramW6432",
      "USERNAME",
      "OS",
      "NUMBER_OF_PROCESSORS",
    ];
    function check(keys) {
      const probe = spawnSync(
        path.join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe"),
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          path.join(profile, "native/point/point-windows.ps1"),
          String(process.pid),
        ],
        {
          input: '{"op":"front","id":1}\n',
          encoding: "utf8",
          timeout: 10000,
          windowsHide: true,
          env: Object.fromEntries(
            [...base, ...keys].filter((k) => process.env[k]).map((k) => [k, process.env[k]]),
          ),
        },
      );
      const ok = probe.status === 0 && probe.stdout?.includes('"status":"ok"');
      console.log(
        "point-test trial",
        keys.map((k) => extra.indexOf(k)).join("-") || "base",
        Boolean(ok),
      );
      if (!ok)
        for (const tag of new Set(
          probe.stderr?.match(
            /CS[0-9]{4}|[A-Za-z]+Exception|[A-Z_]{5,}|ProgramFiles|PSModulePath|APPDATA|ProgramData|SystemDrive|ComSpec/g,
          ),
        ))
          if (
            /Exception$|^CS[0-9]{4}$|^(ProgramFiles|PSModulePath|APPDATA|ProgramData|SystemDrive|ComSpec)$/.test(
              tag,
            )
          )
            console.log("point-test diagnostic", tag);
      return ok;
    }
    check([]);
    let keys = extra;
    if (check(keys)) {
      for (const key of extra)
        if (check([key])) {
          keys = [key];
          break;
        }
      if (keys.length > 1)
        for (const key of extra) {
          const rest = keys.filter((k) => k !== key);
          if (check(rest)) keys = rest;
        }
      console.log("point-test minimum", keys.map((k) => extra.indexOf(k)).join("-"));
    }
    throw new Error("Windows Point and Ask did not capture the Chrome selection");
  }
} finally {
  await browser.close();
}
