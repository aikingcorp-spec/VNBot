// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// Production builds replace this module with the packaged plugin and pinned verification key.
export const registryKey = "";
export const registryUrl = "";
export async function builtinChannel() {
  const { build } = createRequire(import.meta.url)("esbuild");
  const result = await build(
    channelBuildOptions(fileURLToPath(new URL("./child.ts", import.meta.url))),
  );
  return String(result.outputFiles[0].text);
}
export function channelBuildOptions(entry: string) {
  return {
    entryPoints: [entry],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node24",
    minify: true,
    write: false,
    banner: {
      js: 'import { createRequire as requireForChannel } from "node:module";const require=requireForChannel(import.meta.url);',
    },
  };
}
