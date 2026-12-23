CREATE INDEX CONCURRENTLY cloud_operations_customer_name ON "user" (lower(name) text_pattern_ops);
