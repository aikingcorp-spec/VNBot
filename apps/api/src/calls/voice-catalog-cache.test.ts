import { expect, it, vi } from "vitest";
import { createVoiceCatalogCache } from "./voice-catalog-cache.js";

const actor = { userId: "user", spaceId: "space" };

it("coalesces identical catalogs while separating the backing record, actor, Space and deployment", async () => {
  const cache = createVoiceCatalogCache();
  const load = vi.fn(async () => ["first"]);
  const other = vi.fn(async () => ["second"]);
  const models: ["models", string] = ["models", "provider"];
  const first = cache.get(actor, "record", models, load);
  const duplicate = cache.get(actor, "record", models, load);
  expect(await cache.get(actor, "replacement", models, other)).toEqual(["second"]);
  expect(await cache.get({ ...actor, userId: "guest" }, "record", models, other)).toEqual([
    "second",
  ]);
  expect(await cache.get({ ...actor, spaceId: "another" }, "record", models, other)).toEqual([
    "second",
  ]);
  expect(await cache.get(actor, null, models, other)).toEqual(["second"]);
  expect(other).toHaveBeenCalledTimes(4);
  expect(await first).toEqual(["first"]);
  expect(await duplicate).toEqual(["first"]);
  expect(await cache.get(actor, "record", models, load)).toEqual(["first"]);
  expect(load).toHaveBeenCalledOnce();
});

it("keeps voice catalog requests separate across model and language boundaries", async () => {
  const cache = createVoiceCatalogCache();
  const load = vi.fn(async () => ["voices"]);
  await cache.get(actor, "record", ["voices", "provider", "model\0suffix", "vi"], load);
  await cache.get(actor, "record", ["voices", "provider", "model", "suffix\0vi"], load);
  expect(load).toHaveBeenCalledTimes(2);
});
