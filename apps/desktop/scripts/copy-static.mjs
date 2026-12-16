import { copyFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { pointOverlayHtml } from "../src/point-overlay-renderer/point-overlay-page.ts";

// tsc only emits the TypeScript sources; the preload bridges and the setup
// window's static assets have to be copied into dist alongside them.
const STATIC_FILES = [
  "preload/preload.cjs",
  "preload/setup-preload.cjs",
  "preload/page-app-preload.cjs",
  "preload/point-overlay-preload.cjs",
  "point-overlay-renderer/point-overlay.css",
  "point-overlay-renderer/point-overlay.js",
  "page-app-renderer/page-app-shell.css",
  "page-app-renderer/page-app-shell.js",
  "setup-renderer/setup.html",
  "setup-renderer/setup.css",
  "setup-renderer/setup.js",
  "splash.html",
  "splash.css",
  "splash-renderer.js",
  "vnbot-rounded-256.png",
  "vnbot-wordmark-v4-light.svg",
  "vnbot-wordmark-dark.svg",
];
const TOKENS_FILE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../packages/ui-tokens/src/tokens.css",
);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");

await mkdir(dist, { recursive: true });
await Promise.all([
  ...STATIC_FILES.map((file) =>
    copyFile(path.join(root, "src", file), path.join(dist, path.basename(file))),
  ),
  writeFile(path.join(dist, "point-overlay.html"), pointOverlayHtml),
  copyFile(TOKENS_FILE, path.join(dist, "tokens.css")),
]);
