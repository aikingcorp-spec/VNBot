import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { installAntigravity } from "./antigravity.js";
import { workerEnvironment } from "./native-environment.js";

const url =
  "https://storage.googleapis.com/antigravity-public/antigravity-cli/1/windows-x64/cli_windows_x64.exe";
const sha512 = createHash("sha512").update("installer").digest("hex");
it("only publishes a verified executable and preserves an existing installation", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "agy test "));
  try {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ url, sha512 }))
      .mockResolvedValueOnce(new Response("installer"));
    const exe = await installAntigravity(dir, "x64", request, "win32");
    expect(await readFile(exe, "utf8")).toBe("installer");
    expect(await installAntigravity(dir, "x64", request, "win32")).toBe(exe);
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
it("refuses another host and removes a corrupt download", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "agy test "));
  try {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ url: "https://example.org/agy.exe", sha512 }))
      .mockResolvedValueOnce(Response.json({ url, sha512 }))
      .mockResolvedValueOnce(new Response("wrong"));
    await expect(installAntigravity(dir, "x64", request, "win32")).rejects.toThrow(
      "Invalid manifest",
    );
    await expect(installAntigravity(dir, "x64", request, "win32")).rejects.toThrow("Checksum");
    expect(await readdir(dir)).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it.each(["darwin", "linux", "win32"] as const)(
  "finds a user-installed agy only on supported native worker paths (%s)",
  async (platform) => {
    const home = await mkdtemp(path.join(tmpdir(), "agy-home-"));
    try {
      const env = { PATH: "existing" };
      const bin = path.join(home, ".local", "bin");
      expect(workerEnvironment(env, home, platform)).toBe(env);
      await mkdir(bin, { recursive: true });
      await writeFile(path.join(bin, "agy"), "");
      const result = workerEnvironment(env, home, platform);
      expect(result.PATH).toBe(
        platform === "win32" ? "existing" : ["existing", bin].join(path.delimiter),
      );
      expect(workerEnvironment(result, home, platform)).toBe(result);
      expect(env.PATH).toBe("existing");
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  },
);

it.skipIf(process.platform === "win32").each([
  ["darwin", "arm64", "darwin-arm/cli_mac_arm64.tar.gz"],
  ["darwin", "x64", "darwin-x64/cli_mac_x64.tar.gz"],
  ["linux", "arm64", "linux-arm/cli_linux_arm64.tar.gz"],
  ["linux", "x64", "linux-x64/cli_linux_x64.tar.gz"],
] as const)("installs a verified %s %s CLI without a terminal", async (platform, arch, suffix) => {
  const home = await mkdtemp(path.join(tmpdir(), "agy fresh "));
  const dir = path.join(home, "bin");
  try {
    await writeFile(path.join(home, "antigravity"), "#!/bin/sh\necho ready\n");
    await writeFile(path.join(home, "unrelated"), "ignore");
    const payload = execFileSync("/usr/bin/tar", [
      "-czf",
      "-",
      "-C",
      home,
      "antigravity",
      "unrelated",
    ]);
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          url: `https://storage.googleapis.com/antigravity-public/antigravity-cli/1/${suffix}`,
          sha512: createHash("sha512").update(payload).digest("hex"),
        }),
      )
      .mockResolvedValueOnce(new Response(new Uint8Array(payload)));
    const exe = await installAntigravity(dir, arch, request, platform);
    expect(request.mock.calls[0]?.[0]).toContain(
      `/${platform}_${arch === "x64" ? "amd64" : arch}.json`,
    );
    expect(await readdir(dir)).toEqual(["agy"]);
    expect((await stat(exe)).mode & 0o111).toBeTruthy();
    expect(execFileSync(exe, { encoding: "utf8" }).trim()).toBe("ready");
    expect(await installAntigravity(dir, arch, request, platform)).toBe(exe);
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
