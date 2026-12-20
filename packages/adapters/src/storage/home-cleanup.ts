import type { AgentHomeStore } from "@rakazo/adapter-kit";
import { getLogger } from "@rakazo/logging";
import { LocalAgentHomeStore } from "./home.js";
import { ObjectAgentHomeStore } from "./home-object-store.js";
import { RemoteDiskAgentHomeStore } from "./home-remote-disk.js";

const SWEEP_INTERVAL_MS = 60 * 60_000;
/** Leftover staging and idle cached copies are cleared this often. */
const CACHE_SWEEP_INTERVAL_MS = 10 * 60_000;

/** Returns the deployment's `ObjectAgentHomeStore`, including when wrapped by remote disks. */
export function unwrapObjectAgentHomeStore(home: AgentHomeStore): ObjectAgentHomeStore | undefined {
  if (home instanceof ObjectAgentHomeStore) return home;
  if (
    home instanceof RemoteDiskAgentHomeStore &&
    home.migrationSource instanceof ObjectAgentHomeStore
  ) {
    return home.migrationSource;
  }
  return undefined;
}

/**
 * Home cleanup for the worker's reconciler: staging left by killed processes and idle cached
 * copies every ten minutes, and unowned objects or remote disks hourly.
 */
export function homeStorageSweeper(home: AgentHomeStore): (() => Promise<void>) | undefined {
  if (!(home instanceof LocalAgentHomeStore)) return undefined;
  const objectStore = unwrapObjectAgentHomeStore(home);
  let lastCache: number | undefined;
  let lastDisks: number | undefined;
  let lastObjects: number | undefined;
  return async () => {
    const now = Date.now();
    if (lastCache === undefined || now - lastCache >= CACHE_SWEEP_INTERVAL_MS) {
      lastCache = now;
      const staging = await home.removeStaleStaging(now);
      const cached = objectStore ? await objectStore.evictIdleCaches(now) : 0;
      if (staging || cached)
        getLogger().info("home.cache.swept", {
          "home.staging.removed": staging,
          "home.cache.evicted": cached,
        });
    }
    let firstError: unknown;
    if (
      home instanceof RemoteDiskAgentHomeStore &&
      (lastDisks === undefined || now - lastDisks >= SWEEP_INTERVAL_MS)
    ) {
      try {
        const removedDisks = await home.sweep(now);
        lastDisks = now;
        if (removedDisks)
          getLogger().info("home.storage.swept", { "home.disks.removed": removedDisks });
      } catch (error) {
        firstError = error;
      }
    }
    if (objectStore && (lastObjects === undefined || now - lastObjects >= SWEEP_INTERVAL_MS)) {
      try {
        const removedObjects = await objectStore.sweep(now);
        lastObjects = now;
        if (removedObjects)
          getLogger().info("home.storage.swept", { "home.objects.removed": removedObjects });
      } catch (error) {
        firstError ??= error;
      }
    }
    if (firstError !== undefined) throw firstError;
  };
}
