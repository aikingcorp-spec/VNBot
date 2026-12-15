import { expect, it, vi } from "vitest";
import { createVoiceCatalogCache } from "./voice-catalog-cache.js";

it("keeps voice catalog requests separate across credential and model boundaries", async () => {
  const cache = createVoiceCatalogCache();
  const load = vi.fn(async () => ["first"]);
  const parts = ["voices", "provider", "key", "model\0suffix", "vi"];
  const other = ["voices", "provider", "key\0model", "suffix", "vi"];
  const first = cache.get(parts, load);
  const duplicate = cache.get(parts, load);
  expect(await cache.get(other, async () => ["second"])).toEqual(["second"]);
  expect(await first).toEqual(["first"]);
  expect(await duplicate).toEqual(["first"]);
  expect(await cache.get(parts, load)).toEqual(["first"]);
  expect(load).toHaveBeenCalledOnce();
});
