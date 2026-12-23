CREATE INDEX CONCURRENTLY billing_payments_unlinked_code ON billing_payments ("matchedCode") WHERE "orderId" IS NULL;
