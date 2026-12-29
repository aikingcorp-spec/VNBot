CREATE INDEX CONCURRENTLY "runs_helper_parent_idx"
ON "runs" ("delegatedFromRunId") WHERE "delegatedFromRunId" IS NOT NULL;
