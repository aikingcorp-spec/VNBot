CREATE INDEX CONCURRENTLY "runs_helper_parent_idx"
ON "runs" ("delegatedFromRunId") WHERE "trigger" = 'helper';
