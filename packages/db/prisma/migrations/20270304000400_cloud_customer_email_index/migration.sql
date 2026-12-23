CREATE INDEX CONCURRENTLY cloud_operations_customer_email ON "user" (lower(email) text_pattern_ops);
