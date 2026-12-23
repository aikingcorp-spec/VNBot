CREATE TABLE billing_accounting_notices (
  key text PRIMARY KEY,
  "orderId" text REFERENCES billing_accounting_records ("orderId") ON DELETE CASCADE,
  subject text NOT NULL,
  body text,
  recipient text,
  "firstDeliveryAt" timestamp(3),
  "sentAt" timestamp(3)
);
CREATE INDEX "billing_accounting_notices_orderId_idx" ON billing_accounting_notices ("orderId");
ALTER TABLE billing_accounting_notices ENABLE ROW LEVEL SECURITY;
CREATE POLICY billing_accounting_notices_system ON billing_accounting_notices
  USING ((SELECT app_rls_bypass()));
