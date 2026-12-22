-- Additive: the previous release neither reads nor writes any of these.
-- Whole credits a top-up order buys; null for a plan.
ALTER TABLE billing_orders ADD COLUMN credits integer;
-- The first plan an invited friend bought, once its gift was decided.
ALTER TABLE referrals
  ADD COLUMN "purchaseOrderId" text,
  ADD COLUMN "purchaseRewardedAt" timestamp(3);

-- Gifted or bought credits, spent after the plan's own.
CREATE TABLE computer_credit_lots (
  id text PRIMARY KEY,
  "organizationId" text NOT NULL REFERENCES organization (id) ON DELETE CASCADE ON UPDATE CASCADE,
  kind text NOT NULL,
  "amountMicros" bigint NOT NULL,
  "usedMicros" bigint NOT NULL DEFAULT 0,
  "expiresAt" timestamp(3),
  "revokedAt" timestamp(3),
  -- What granted it; unique so a retry grants once.
  source text NOT NULL,
  -- The payment behind it, so a refund can withdraw it.
  "orderId" text,
  "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT computer_credit_lots_kind CHECK (kind IN ('gift', 'bought')),
  CONSTRAINT computer_credit_lots_used CHECK ("usedMicros" >= 0 AND "usedMicros" <= "amountMicros")
);
CREATE UNIQUE INDEX "computer_credit_lots_source_key" ON computer_credit_lots (source);
CREATE INDEX "computer_credit_lots_organizationId_idx" ON computer_credit_lots ("organizationId");
CREATE INDEX "computer_credit_lots_orderId_idx" ON computer_credit_lots ("orderId");

-- How much of the current plan period's use beyond the plan was already taken from lots.
CREATE TABLE computer_credit_windows (
  "organizationId" text PRIMARY KEY REFERENCES organization (id) ON DELETE CASCADE ON UPDATE CASCADE,
  since timestamp(3) NOT NULL,
  -- When the plan that paid for this period ended, so a later plan never settles use after it.
  "endsAt" timestamp(3) NOT NULL,
  "limitMicros" bigint NOT NULL,
  "settledMicros" bigint NOT NULL,
  "settledAt" timestamp(3) NOT NULL
);

-- System-only: members see balances through billing.
ALTER TABLE computer_credit_lots ENABLE ROW LEVEL SECURITY;
CREATE POLICY computer_credit_lots_system ON computer_credit_lots USING ((SELECT app_rls_bypass()));
ALTER TABLE computer_credit_windows ENABLE ROW LEVEL SECURITY;
CREATE POLICY computer_credit_windows_system ON computer_credit_windows USING ((SELECT app_rls_bypass()));
