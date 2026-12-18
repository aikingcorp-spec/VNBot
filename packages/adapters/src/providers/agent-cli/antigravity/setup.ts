import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { chmod, link, lstat, mkdir, mkdtemp, rm } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { bestEffort } from "@rakazo/logging";
import { cliEnv, privateProfile } from "../../../cli-models/cli-process.js";

const manifests =
  "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/";

const maxBytes = 512 * 1024 * 1024;

async function* bounded(source: AsyncIterable<Uint8Array>) {
  let size = 0;
  for await (const chunk of source) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new Error("Download too large");
    yield chunk;
  }
  if (!size) throw new Error("Empty download");
}

async function unpack(archive: string, exe: string, signal: AbortSignal) {
  const tar = spawn("/usr/bin/tar", ["-xOzf", archive, "antigravity"], {
    signal,
    env: { PATH: "/usr/bin:/bin" },
    stdio: ["ignore", "pipe", "ignore"],
  });
  const exited = new Promise<void>((resolve, reject) => {
    tar.once("error", reject);
    tar.once("close", (code) =>
      code === 0 ? resolve() : reject(new Error("Invalid CLI archive")),
    );
  });
  try {
    await Promise.all([
      exited,
      pipeline(tar.stdout, bounded, createWriteStream(exe, { flags: "wx", mode: 0o600 }), {
        signal,
      }),
    ]);
    await chmod(exe, 0o700);
  } finally {
    if (tar.exitCode === null) tar.kill();
  }
}

export async function installAntigravity(
  dir: string,
  arch: string,
  request = fetch,
  platform: NodeJS.Platform = process.platform,
  cancel?: AbortSignal,
) {
  const windows = platform === "win32";
  const os = windows ? "windows" : platform;
  if (
    (!windows && platform !== "darwin" && platform !== "linux") ||
    (arch !== "x64" && arch !== "arm64")
  )
    throw new Error("Unsupported installation");
  const target = path.join(dir, windows ? "agy.exe" : "agy");
  const existing = await lstat(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (existing?.isFile() && (windows || existing.mode & 0o111)) return target;
  if (existing) throw new Error("Invalid existing installation");
  const timeout = AbortSignal.timeout(120000);
  const signal = cancel ? AbortSignal.any([timeout, cancel]) : timeout;
  const options = { redirect: "error" as const, signal };
  const manifest = await request(
    manifests + os + (arch === "x64" ? "_amd64.json" : "_arm64.json"),
    options,
  );
  if (!manifest.ok) throw new Error("Manifest unavailable");
  const { url, sha512 } = (await manifest.json()) as { url: string; sha512: string };
  const suffix = `/${os}-${arch === "x64" ? "x64" : "arm"}/cli_${platform === "darwin" ? "mac" : os}_${arch}.${windows ? "exe" : "tar.gz"}`;
  const prefix = "https://storage.googleapis.com/antigravity-public/antigravity-cli/";
  if (
    typeof url !== "string" ||
    !url.startsWith(prefix) ||
    !url.endsWith(suffix) ||
    !/^[a-z0-9][a-z0-9._-]*$/i.test(url.slice(prefix.length, -suffix.length)) ||
    typeof sha512 !== "string" ||
    !/^[a-f0-9]{128}$/i.test(sha512)
  )
    throw new Error("Invalid manifest");
  const binary = await request(url, options);
  if (!binary.ok || !binary.body) throw new Error("Download failed");
  await mkdir(dir, { recursive: true });
  const temp = await mkdtemp(path.join(dir, ".agy-"));
  const payload = path.join(temp, "payload");
  const hash = createHash("sha512");
  try {
    await pipeline(
      binary.body,
      bounded,
      async function* (source) {
        for await (const chunk of source) {
          hash.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(payload, { flags: "wx", mode: 0o600 }),
      { signal },
    );
    if (hash.digest("hex") !== sha512.toLowerCase()) throw new Error("Checksum mismatch");
    const exe = windows ? payload : path.join(temp, "agy");
    if (!windows) await unpack(payload, exe, signal);
    signal.throwIfAborted();
    await link(exe, target);
    return target;
  } finally {
    await bestEffort("clean up temporary CLI download", rm(temp, { recursive: true, force: true }));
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
    env: {
      ...cliEnv(process.env),
      HOME: home,
      USERPROFILE: home,
      BROWSER: "/bin/false",
      DISPLAY: "",
      WAYLAND_DISPLAY: "",
    },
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
  let submitted = false;
  let opened = false;
  const read = (data: Buffer) => {
    if (opened) return;
    output = (output + data.toString()).slice(-32768);
    const match = output.match(
      /https:\/\/accounts\.google\.com\/o\/oauth2\/auth\?[\w%&=.+~:/?-]+(?=\s)/,
    );
    if (!match || !/paste the authorization code/i.test(output)) return;
    const params = new URL(match[0]).searchParams;
    const callback = params.get("redirect_uri");
    if (
      !callback ||
      params.getAll("redirect_uri").length !== 1 ||
      !/^https:\/\/antigravity\.google\//.test(callback) ||
      !params.get("state") ||
      !params.get("code_challenge") ||
      params.get("code_challenge_method") !== "S256" ||
      params.get("response_type") !== "code"
    ) {
      cancel();
      return;
    }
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
      if (submitted) return done;
      submitted = true;
      if (!opened || !/^[!-~]{1,4096}$/.test(code)) {
        cancel();
        return done;
      }
      child.stdin.end(`${code}\n`);
      return done;
    },
  };
}

/** Uses the native API/worker home. Neither an executable nor a URL comes from the browser. */
export async function prepareAntigravityLogin(signal: AbortSignal) {
  const home = homedir();
  const windows = process.platform === "win32";
  if (windows && !process.env.LOCALAPPDATA) throw new Error("No user application data directory");
  const dir = windows
    ? path.join(process.env.LOCALAPPDATA!, "agy", "bin")
    : path.join(home, ".local", "bin");
  await privateProfile(".vnbot-antigravity", "Antigravity");
  const executable = await installAntigravity(dir, process.arch, fetch, process.platform, signal);
  signal.throwIfAborted();
  return (open: (url: string) => Promise<unknown>) => loginAntigravity(executable, home, open);
}
