CREATE INDEX CONCURRENTLY IF NOT EXISTS "artifacts_spaceId_storageKey_idx" ON "artifacts"("spaceId", "storageKey");
