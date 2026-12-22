-- The previous release saves by upsert. Take the order lock before its INSERT
-- reaches the request row, matching the lock order used by settlement and issue.
CREATE OR REPLACE FUNCTION guard_company_invoice_issued() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM 1 FROM billing_orders WHERE id = NEW."orderId" FOR NO KEY UPDATE;
  END IF;
  IF EXISTS (
    SELECT 1 FROM billing_accounting_records
    WHERE "orderId" = NEW."orderId" AND "issuedAt" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Company invoice is already issued' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
