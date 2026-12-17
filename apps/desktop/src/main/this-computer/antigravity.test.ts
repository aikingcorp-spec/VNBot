import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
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
    const exe = await installAntigravity(dir, "x64", request);
    expect(await readFile(exe, "utf8")).toBe("installer");
    expect(await installAntigravity(dir, "x64", request)).toBe(exe);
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
    await expect(installAntigravity(dir, "x64", request)).rejects.toThrow("Invalid manifest");
    await expect(installAntigravity(dir, "x64", request)).rejects.toThrow("Checksum");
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
