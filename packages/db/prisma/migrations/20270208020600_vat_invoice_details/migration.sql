BEGIN;

-- Nullable: the previous release writes only the four original fields.
ALTER TABLE company_invoice_requests
  ADD COLUMN "buyerName" text,
  ADD COLUMN phone text,
  ADD COLUMN "updatedAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- What accounting needs for each paid order. No foreign key: it outlives the organization.
CREATE TABLE billing_accounting_records (
  "orderId" text PRIMARY KEY,
  "organizationId" text NOT NULL,
  "orderCode" text NOT NULL,
  tier text NOT NULL,
  "interval" text NOT NULL,
  "amountMinor" integer NOT NULL,
  "receivedMinor" integer NOT NULL,
  currency text NOT NULL,
  "vatRatePercent" integer,
  "paidAt" timestamp(3) NOT NULL,
  "periodStartsAt" timestamp(3),
  "periodEndsAt" timestamp(3),
  "buyerName" text,
  "companyName" text,
  "taxId" text,
  address text,
  phone text,
  email text,
  "issuedAt" timestamp(3),
  -- Counts changes to the buyer's details; accounting was last told about "notifiedRevision".
  revision integer NOT NULL DEFAULT 0,
  "notifiedRevision" integer,
  "erasedAt" timestamp(3)
);
CREATE INDEX "billing_accounting_records_orderCode_idx" ON billing_accounting_records ("orderCode");
CREATE INDEX "billing_accounting_records_issuedAt_paidAt_idx" ON billing_accounting_records ("issuedAt", "paidAt");

ALTER TABLE billing_accounting_records ENABLE ROW LEVEL SECURITY;
CREATE POLICY billing_accounting_records_system ON billing_accounting_records
  USING ((SELECT app_rls_bypass()));

-- Triggers keep the record in step whichever release settles the order or saves the details.
CREATE FUNCTION record_accounting_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO billing_accounting_records (
    "orderId", "organizationId", "orderCode", tier, "interval", "amountMinor", "receivedMinor",
    currency, "vatRatePercent", "paidAt", "periodStartsAt", "periodEndsAt",
    "buyerName", "companyName", "taxId", address, phone, email, "issuedAt")
  SELECT NEW.id, NEW."organizationId", NEW."orderCode", NEW.tier, NEW."interval",
    NEW."amountMinor", NEW."receivedMinor", NEW.currency, NEW."vatRatePercent",
    COALESCE(NEW."paidAt", CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
    NEW."periodStartsAt", NEW."periodEndsAt",
    i."buyerName", NULLIF(i."companyName", ''), i."taxId", i.address, i.phone, i.email, i."issuedAt"
  FROM (SELECT 1) AS one
  LEFT JOIN company_invoice_requests i ON i."orderId" = NEW.id
  ON CONFLICT ("orderId") DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER record_accounting_order
AFTER INSERT OR UPDATE OF status ON billing_orders
FOR EACH ROW WHEN (NEW.status = 'paid')
EXECUTE FUNCTION record_accounting_order();

-- A previous release can still try to add or edit invoice details after accounting issued the
-- invoice. Its own guard checks the request row, which may not exist yet; this closes that gap.
CREATE FUNCTION guard_company_invoice_issued() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM billing_accounting_records
    WHERE "orderId" = NEW."orderId" AND "issuedAt" IS NOT NULL
  ) AND (
    TG_OP = 'INSERT' OR (OLD."issuedAt" IS NULL AND NEW."issuedAt" IS NULL)
  ) THEN
    RAISE EXCEPTION 'Company invoice is already issued' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER guard_company_invoice_issued
BEFORE INSERT OR UPDATE ON company_invoice_requests
FOR EACH ROW EXECUTE FUNCTION guard_company_invoice_issued();

-- An issued record never changes again.
CREATE FUNCTION record_accounting_invoice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE billing_accounting_records r SET
    "buyerName" = NEW."buyerName",
    "companyName" = NULLIF(NEW."companyName", ''),
    "taxId" = NEW."taxId",
    address = NEW.address,
    phone = NEW.phone,
    email = NEW.email,
    "issuedAt" = NEW."issuedAt",
    revision = r.revision + CASE WHEN
      ROW(r."buyerName", r."companyName", r."taxId", r.address, r.phone, r.email)
        IS DISTINCT FROM
      ROW(NEW."buyerName", NULLIF(NEW."companyName", ''), NEW."taxId", NEW.address, NEW.phone, NEW.email)
      THEN 1 ELSE 0 END
  WHERE r."orderId" = NEW."orderId" AND r."issuedAt" IS NULL;
  RETURN NEW;
END;
$$;

CREATE TRIGGER record_accounting_invoice
AFTER INSERT OR UPDATE ON company_invoice_requests
FOR EACH ROW EXECUTE FUNCTION record_accounting_invoice();

-- Orders paid before this release count as already told, so none is mailed one by one.
INSERT INTO billing_accounting_records (
  "orderId", "organizationId", "orderCode", tier, "interval", "amountMinor", "receivedMinor",
  currency, "vatRatePercent", "paidAt", "periodStartsAt", "periodEndsAt",
  "buyerName", "companyName", "taxId", address, phone, email, "issuedAt", "notifiedRevision")
SELECT o.id, o."organizationId", o."orderCode", o.tier, o."interval", o."amountMinor",
  o."receivedMinor", o.currency, o."vatRatePercent", COALESCE(o."paidAt", o."updatedAt"),
  o."periodStartsAt", o."periodEndsAt",
  i."buyerName", NULLIF(i."companyName", ''), i."taxId", i.address, i.phone, i.email, i."issuedAt", 0
FROM billing_orders o
LEFT JOIN company_invoice_requests i ON i."orderId" = o.id
WHERE o.status = 'paid';

COMMIT;
