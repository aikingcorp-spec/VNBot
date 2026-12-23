CREATE INDEX CONCURRENTLY cloud_operations_usage_started ON computer_runs ("startedAt") WHERE "endedAt" IS NULL AND NOT "ownConnection";
