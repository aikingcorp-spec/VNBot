import { expect, it, vi } from "vitest";

it("detects rotation within a cache and keeps only persistent identifiers stable across restarts", async () => {
  const first = await import("./credential-digest.js");
  const value = "test-only-secret";
  const cached = first.credentialCacheDigest(value);
  expect(first.credentialCacheDigest(value)).toBe(cached);
  expect(first.credentialCacheDigest("rotated")).not.toBe(cached);
  expect(first.credentialDigest(value)).not.toBe(cached);

  vi.resetModules();
  const restarted = await import("./credential-digest.js");
  expect(restarted.credentialCacheDigest(value)).not.toBe(cached);
  expect(restarted.credentialDigest("record-id")).toBe(first.credentialDigest("record-id"));
});
