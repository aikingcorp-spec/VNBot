import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const load = createRequire(import.meta.url);
const { verifyPackagedResources } = load("../../scripts/verify-packaged-bundle.cjs") as {
  verifyPackagedResources(resourcesDir: string): Promise<void>;
};
const beforePack = load("../../scripts/inspectable-unsigned-build.cjs") as {
  (context: Record<string, unknown>): Promise<void>;
  foreignKoffiExcludes(platform: string, arch: number | string): string[];
};
const { foreignKoffiExcludes } = beforePack;

function syntheticAsar(header: Record<string, unknown>) {
  const json = Buffer.from(JSON.stringify(header), "utf8");
  const alignedLength = Math.ceil(json.length / 4) * 4;
  const headerBuf = Buffer.alloc(16 + alignedLength);
  headerBuf.writeUInt32LE(4, 0);
  headerBuf.writeUInt32LE(8 + alignedLength, 4);
  headerBuf.writeUInt32LE(4 + alignedLength, 8);
  headerBuf.writeUInt32LE(json.length, 12);
  json.copy(headerBuf, 16);
  return headerBuf;
}

describe("verifyPackagedResources", () => {
  it("accepts packaged resources free of source maps and debug or declaration files", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "vnbot-pack-ok-"));
    try {
      await mkdir(path.join(dir, "web/assets"), { recursive: true });
      await mkdir(path.join(dir, "native/apps/api/dist"), { recursive: true });
      await writeFile(path.join(dir, "web/assets/index.js"), "export {};\n");
      await writeFile(path.join(dir, "native/apps/api/dist/index.js"), "export {};\n");
      await writeFile(
        path.join(dir, "app.asar"),
        syntheticAsar({
          files: {
            dist: { files: { "main.js": { size: 10, offset: "0" } } },
          },
        }),
      );
      await expect(verifyPackagedResources(dir)).resolves.toBeUndefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("rejects source maps, type declarations, and debug files in web, native, or app.asar", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "vnbot-pack-bad-"));
    try {
      await mkdir(path.join(dir, "web/assets"), { recursive: true });
      await mkdir(path.join(dir, "native/pg/lib"), { recursive: true });
      await writeFile(path.join(dir, "web/assets/index.js.map"), "{}");
      await writeFile(path.join(dir, "native/pg/lib/postgres.pdb"), "pdb");
      await writeFile(
        path.join(dir, "app.asar"),
        syntheticAsar({
          files: {
            dist: { files: { "main.js.map": { size: 2, offset: "0" } } },
            node_modules: { files: { pkg: { files: { "index.d.ts": { size: 2, offset: "2" } } } } },
          },
        }),
      );
      await expect(verifyPackagedResources(dir)).rejects.toThrow(
        /web\/assets\/index\.js\.map[\s\S]*native\/pg\/lib\/postgres\.pdb[\s\S]*app\.asar\/dist\/main\.js\.map/,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("excludes foreign koffi architectures per target while keeping both macOS architectures", () => {
    const linuxX64 = foreignKoffiExcludes("linux", "x64");
    expect(linuxX64).toContain("!node_modules/@koromix/koffi-linux-arm64/**");
    expect(linuxX64).not.toContain("!node_modules/@koromix/koffi-linux-x64/**");

    const macUniversal = foreignKoffiExcludes("darwin", "universal");
    expect(macUniversal).not.toContain("!node_modules/@koromix/koffi-darwin-x64/**");
    expect(macUniversal).not.toContain("!node_modules/@koromix/koffi-darwin-arm64/**");
    expect(macUniversal).toContain("!node_modules/@koromix/koffi-linux-x64/**");
  });

  it("packs one file set, the same for both halves of a universal Mac app", async () => {
    const packager = { config: { files: [{ filter: ["dist/**", "!**/*.map"] }] } };
    const pack = (arch: number) =>
      beforePack({ packager, electronPlatformName: "darwin", arch, targets: [{}] });
    await pack(1);
    const [set, ...others] = packager.config.files;
    expect(others).toEqual([]);
    expect(set?.filter.slice(0, 2)).toEqual(["dist/**", "!**/*.map"]);
    expect(set?.filter.some((pattern) => pattern.includes("koffi-darwin"))).toBe(false);
    await pack(3);
    expect(packager.config.files).toHaveLength(1);
    expect(new Set(packager.config.files[0]?.filter)).toEqual(new Set(set?.filter));
  });
});
