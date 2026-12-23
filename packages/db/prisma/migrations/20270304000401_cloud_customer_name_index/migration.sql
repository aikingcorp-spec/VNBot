CREATE INDEX CONCURRENTLY cloud_operations_customer_name ON "user" (lower(left(name, 254)) text_pattern_ops);
