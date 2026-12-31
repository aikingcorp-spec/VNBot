import { mkdir } from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";
import { desktopBuildDefines } from "../src/main/public-distribution.ts";

const desktop = path.resolve(import.meta.dirname, "..");
const out = path.join(desktop, "build/native-host");
await mkdir(out, { recursive: true });
await build({
  define: desktopBuildDefines(process.env),
  entryPoints: [path.join(desktop, "src/main/this-computer/companion/main.ts")],
  outfile: path.join(out, "host.cjs"),
  platform: "node",
  target: "node24",
  format: "cjs",
  bundle: true,
  conditions: ["development"],
});
