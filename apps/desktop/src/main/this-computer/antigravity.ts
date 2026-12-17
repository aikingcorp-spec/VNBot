import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { link, lstat, mkdir, unlink } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { bestEffort } from "@rakazo/logging";
import { nativeEnvironment } from "./native-environment.js";

const manifests =
  "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/";

export async function installAntigravity(dir: string, arch: string, request = fetch) {
  const target = path.join(dir, "agy.exe");
  const existing = await lstat(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (existing?.isFile()) return target;
  if (existing || (arch !== "x64" && arch !== "arm64")) throw new Error("Unsupported installation");
  const options = { redirect: "error" as const, signal: AbortSignal.timeout(120000) };
  const manifest = await request(
    manifests + (arch === "x64" ? "windows_amd64.json" : "windows_arm64.json"),
    options,
  );
  if (!manifest.ok) throw new Error("Manifest unavailable");
  const { url, sha512 } = (await manifest.json()) as { url: string; sha512: string };
  const suffix =
    arch === "x64" ? "/windows-x64/cli_windows_x64.exe" : "/windows-arm/cli_windows_arm64.exe";
  if (
    typeof url !== "string" ||
    !url.startsWith("https://storage.googleapis.com/antigravity-public/antigravity-cli/") ||
    !new URL(url).pathname.startsWith("/antigravity-public/antigravity-cli/") ||
    !url.endsWith(suffix) ||
    typeof sha512 !== "string" ||
    !/^[a-f0-9]{128}$/i.test(sha512)
  )
    throw new Error("Invalid manifest");
  const binary = await request(url, options);
  if (!binary.ok || !binary.body) throw new Error("Download failed");
  await mkdir(dir, { recursive: true });
  const temp = path.join(dir, `${randomUUID()}.tmp`);
  const hash = createHash("sha512");
  try {
    let size = 0;
    await pipeline(
      binary.body,
      async function* (source) {
        for await (const chunk of source) {
          size += chunk.byteLength;
          if (size > 512 * 1024 * 1024) throw new Error("Download too large");
          hash.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(temp, { flags: "wx" }),
    );
    if (!size || hash.digest("hex") !== sha512.toLowerCase()) throw new Error("Checksum mismatch");
    await link(temp, target);
    return target;
  } finally {
    await bestEffort("clean up temporary CLI download", unlink(temp));
  }
}

export function loginAntigravity(
  executable: string,
  home: string,
  open: (url: string) => Promise<unknown>,
) {
  const profile = path.join(home, ".vnbot-antigravity");
  const child = spawn(executable, ["acp", "--gemini-dir", profile, "--login"], {
    windowsHide: true,
    cwd: home,
    timeout: 180000,
    env: { ...nativeEnvironment(process.env), HOME: home, USERPROFILE: home },
  });
  type Result = "done" | "failed";
  let prompt!: (value: "code" | Result) => void;
  let complete!: (value: Result) => void;
  const ready = new Promise<"code" | Result>((resolve) => {
    prompt = resolve;
  });
  const done = new Promise<Result>((resolve) => {
    complete = resolve;
  });
  const finish = (result: "done" | "failed") => {
    prompt(result);
    complete(result);
  };
  const cancel = () => {
    child.kill();
    finish("failed");
  };
  child.once("error", () => finish("failed"));
  child.stdin.on("error", cancel);
  child.once("close", (code) => finish(code === 0 ? "done" : "failed"));
  let output = "";
  let opened = false;
  const read = (data: Buffer) => {
    if (opened) return;
    output = (output + data.toString()).slice(-32768);
    const match = output.match(
      /https:\/\/accounts\.google\.com\/o\/oauth2\/auth\?[\w%&=.+~:/?-]+(?=\s)/,
    );
    if (!match || !/paste the authorization code/i.test(output)) return;
    opened = true;
    void open(match[0]).then(() => prompt("code"), cancel);
  };
  child.stdout.on("data", read);
  child.stderr.on("data", read);
  return {
    ready,
    done,
    cancel,
    submit(code: string) {
      if (!opened || !/^\S{1,4096}$/.test(code)) {
        cancel();
        return done;
      }
      child.stdin.end(`${code}\n`);
      return done;
    },
  };
}
