CREATE INDEX CONCURRENTLY cloud_operations_unpaid_orders ON billing_orders ("orderCode") WHERE status <> 'paid';
