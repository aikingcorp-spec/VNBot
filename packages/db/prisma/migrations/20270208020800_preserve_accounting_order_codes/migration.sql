BEGIN;

-- Accounting still uses this code after the original paid order has cascaded away.

CREATE FUNCTION guard_reused_accounting_order_code() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM billing_accounting_records
    WHERE "orderCode" = NEW."orderCode" AND "orderId" <> NEW.id
  ) THEN
    RAISE unique_violation USING
      MESSAGE = 'Order code already used',
      CONSTRAINT = 'billing_accounting_records_orderCode_key';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER guard_reused_accounting_order_code
BEFORE INSERT OR UPDATE OF "orderCode" ON billing_orders
FOR EACH ROW EXECUTE FUNCTION guard_reused_accounting_order_code();

COMMIT;
