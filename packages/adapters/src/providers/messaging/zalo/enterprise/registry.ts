// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { createHash, createPublicKey, randomUUID, verify } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readResponseWithin } from "@rakazo/core";
import * as z from "zod";
import { builtinChannel, registryKey, registryUrl } from "./builtin.js";

const version = z.string().regex(/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/);
const Manifest = z.strictObject({
  id: z.literal("zalo"),
  version,
  contractVersion: z.literal(1),
  ways: z.tuple([z.literal("bot"), z.literal("oa"), z.literal("personal")]),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  signature: z.string().max(100),
});
type Manifest = z.infer<typeof Manifest>;
export function signedFields(m: Manifest) {
  return JSON.stringify([m.id, m.version, m.contractVersion, m.ways, m.sha256]);
}
export function verified(source: string, raw: unknown, key: string) {
  const m = Manifest.parse(raw);
  const publicKey = createPublicKey(key);
  if (
    publicKey.asymmetricKeyType !== "ed25519" ||
    createHash("sha256").update(source).digest("hex") !== m.sha256 ||
    !verify(null, Buffer.from(signedFields(m)), publicKey, Buffer.from(m.signature, "base64"))
  )
    throw new Error("Invalid channel release");
  return { source, version: m.version };
}
function compare(a: string, b: string) {
  const right = b.split(".").map(Number);
  return (
    a
      .split(".")
      .map((n, i) => Number(n) - right[i]!)
      .find(Boolean) ?? 0
  );
}
export const packaged = "1.0.0";

export async function hasChannelUpdate(dir: string, version: string) {
  if (!registryKey) return false;
  for await (const release of releases(dir)) return compare(release.version, version) > 0;
  return false;
}
let bundled: Promise<string> | undefined;
export async function* releases(
  dir: string,
  key = registryKey,
  url = registryUrl,
  request = fetch,
) {
  if (key) {
    const installed = (
      await mkdir(dir, { recursive: true, mode: 0o700 })
        .then(() => readdir(dir))
        .catch(() => [] as string[])
    )
      .filter((v) => version.safeParse(v).success && compare(v, packaged) > 0)
      .sort((a, b) => compare(b, a));
    if (url.startsWith("https://")) {
      const read = async (name: string, maxBytes: number) => {
        const res = await request(new URL(name, url.endsWith("/") ? url : `${url}/`), {
          signal: AbortSignal.timeout(8000),
          redirect: "error",
        });
        if (!res.ok) throw new Error("Registry unavailable");
        return Buffer.from(
          await readResponseWithin(res, { maxBytes, tooLargeMessage: "Release too large" }),
        ).toString("utf8");
      };
      try {
        const manifest = Manifest.parse(JSON.parse(await read("manifest.json", 4096)));
        if (compare(manifest.version, installed[0] ?? packaged) > 0) {
          const source = await read(`${manifest.version}.mjs`, 8000000);
          verified(source, manifest, key);
          const temp = join(dir, `${randomUUID()}.tmp`);
          await writeFile(temp, JSON.stringify({ source, manifest }), { flag: "wx", mode: 0o600 });
          await rename(temp, join(dir, manifest.version));
          installed.unshift(manifest.version);
        }
      } catch {
        /* An offline registry or unverified download never displaces a local release. */
      }
    }
    for (const v of installed) {
      try {
        const local = JSON.parse(await readFile(join(dir, v), "utf8"));
        const release = verified(local.source, local.manifest, key);
        if (release.version === v) yield release;
      } catch {
        /* An incomplete or modified cache entry is unusable. */
      }
    }
  }
  bundled ??= builtinChannel().catch((error: unknown) => {
    bundled = undefined;
    throw error;
  });
  yield { source: await bundled, version: packaged };
}
