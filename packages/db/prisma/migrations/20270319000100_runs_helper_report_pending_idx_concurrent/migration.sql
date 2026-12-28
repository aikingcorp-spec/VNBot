CREATE INDEX CONCURRENTLY "runs_helper_report_pending_idx"
ON "runs" ("updatedAt", "id") WHERE "helperReport" = 'pending';
