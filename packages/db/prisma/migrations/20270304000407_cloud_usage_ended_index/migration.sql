CREATE INDEX CONCURRENTLY cloud_operations_usage_ended ON computer_runs ("endedAt") WHERE "endedAt" IS NOT NULL AND NOT "ownConnection";
