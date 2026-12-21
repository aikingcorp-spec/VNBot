import { spawn } from "node:child_process";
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
  await page.setContent(
    "<title>VNBot selection test</title><main style='font: bold 64px Arial'>Pineapple</main>",
  );
  await page.bringToFront();
  const child = spawn(electron, [entry, `--user-data-dir=${profile}`], {
    cwd: root,
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 45000,
  });
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    for (const line of chunk.split(/\r?\n/)) {
      if (/^point-test (?:[a-z-]+|first-frame-ms \d+)$/.test(line)) console.log(line);
    }
  });
  const [code] = await once(child, "close");
  if (code !== 0) throw new Error("Windows Point and Ask did not capture the Chrome selection");
} finally {
  await browser.close();
}
