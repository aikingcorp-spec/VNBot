CREATE INDEX CONCURRENTLY cloud_operations_waiting_invoices ON billing_accounting_records ("orderCode") WHERE "issuedAt" IS NULL;
