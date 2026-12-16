import { createHash, createHmac, generateKeySync } from "node:crypto";

/** Stable for stored identifiers, ciphertext versions and cross-process lookups. */
export function credentialDigest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

const cacheKey = generateKeySync("hmac", { length: 256 });

/** Compare credentials held in memory without keeping a reusable, unkeyed hash. Never persist this value. */
export function credentialCacheDigest(value: string): string {
  return createHmac("sha256", cacheKey).update(value).digest("hex");
}
