CREATE INDEX CONCURRENTLY cloud_operations_live_computers ON computers (id) WHERE state = 'running';
