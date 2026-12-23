-- Additive: the previous release neither reads nor writes any of these.
-- Whole credits a top-up order buys; null for a plan.
ALTER TABLE billing_orders ADD COLUMN credits integer;
-- The computer allowance a plan was paid with, so a later price list never changes it.
ALTER TABLE billing_orders ADD COLUMN "allowanceMicros" bigint;
-- When the gift for the first plan an invited friend bought was decided.
ALTER TABLE referrals ADD COLUMN "purchaseRewardedAt" timestamp(3);

-- Gifted or bought credits, spent after the plan's own. What is left is worked out from use.
CREATE TABLE computer_credit_lots (
  id text PRIMARY KEY,
  "organizationId" text NOT NULL REFERENCES organization (id) ON DELETE CASCADE ON UPDATE CASCADE,
  kind text NOT NULL,
  "amountMicros" bigint NOT NULL,
  "expiresAt" timestamp(3),
  "revokedAt" timestamp(3),
  -- What granted it; unique so a retry grants once.
  source text NOT NULL,
  -- The payment behind it, so a refund can withdraw it.
  "orderId" text,
  "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT computer_credit_lots_kind CHECK (kind IN ('gift', 'bought')),
  CONSTRAINT computer_credit_lots_amount CHECK ("amountMicros" > 0)
);
CREATE UNIQUE INDEX "computer_credit_lots_source_key" ON computer_credit_lots (source);
CREATE INDEX "computer_credit_lots_organizationId_idx" ON computer_credit_lots ("organizationId");
CREATE INDEX "computer_credit_lots_orderId_idx" ON computer_credit_lots ("orderId");

-- Each period without a paid order, such as a trial, and its own allowance.
CREATE TABLE computer_credit_periods (
  "organizationId" text NOT NULL REFERENCES organization (id) ON DELETE CASCADE ON UPDATE CASCADE,
  since timestamp(3) NOT NULL,
  "endsAt" timestamp(3) NOT NULL,
  "limitMicros" bigint NOT NULL,
  -- A yearly plan's start: its allowance renews on every monthly anniversary of it.
  "monthlyFrom" timestamp(3),
  PRIMARY KEY ("organizationId", since)
);

-- System-only: members see balances through billing.
ALTER TABLE computer_credit_lots ENABLE ROW LEVEL SECURITY;
CREATE POLICY computer_credit_lots_system ON computer_credit_lots USING ((SELECT app_rls_bypass()));
ALTER TABLE computer_credit_periods ENABLE ROW LEVEL SECURITY;
CREATE POLICY computer_credit_periods_system ON computer_credit_periods USING ((SELECT app_rls_bypass()));

-- Deleting a Space clears the Space of its computers' runs. Their organization stays known, so
-- what they used does not come back as unspent, and one whose end went unrecorded ends here.
ALTER TABLE computer_runs ADD COLUMN "organizationId" text;
CREATE INDEX "computer_runs_organizationId_startedAt_idx" ON computer_runs ("organizationId", "startedAt");
CREATE FUNCTION keep_run_organization() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM organization WHERE id = OLD."organizationId") THEN
    UPDATE computer_runs SET "organizationId" = OLD."organizationId",
      "endReason" = CASE WHEN "endedAt" IS NULL THEN 'deleted' ELSE "endReason" END,
      "endedAt" = COALESCE("endedAt", GREATEST("startedAt", statement_timestamp() AT TIME ZONE 'UTC'))
    WHERE "spaceId" = OLD.id;
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER keep_run_organization BEFORE DELETE ON spaces
FOR EACH ROW EXECUTE FUNCTION keep_run_organization();
