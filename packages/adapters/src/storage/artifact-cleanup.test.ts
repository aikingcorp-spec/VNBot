import type { ArtifactStore, JobPublisher } from "@rakazo/adapter-kit";
import { createAdapterContext } from "@rakazo/adapter-kit";
import { deferred } from "@rakazo/core/test-async";
import { expect, it, vi } from "vitest";
import { removeStoredArtifacts } from "./artifact-cleanup.js";

it("bounds simultaneous deletes and retires every successful backup once", async () => {
  const ctx = createAdapterContext({ spaceId: "space", userId: "user" }, "bot", "cleanup");
  const keys = Array.from({ length: 1000 }, (_, i) => "key-" + i);
  const release = deferred();
  const remove = vi.fn(async () => release.promise);
  const cancel = vi.fn();
  const done = removeStoredArtifacts(
    { remove } as unknown as ArtifactStore,
    { cancel } as unknown as JobPublisher,
    [...keys, keys[0]!],
    ctx,
  );
  const outstanding = remove.mock.calls.length;
  release.resolve();
  await done;
  expect(outstanding).toBeGreaterThan(0);
  expect(outstanding).toBeLessThanOrEqual(8);
  expect(remove).toHaveBeenCalledTimes(keys.length);
  expect(cancel).toHaveBeenCalledTimes(keys.length);
});
