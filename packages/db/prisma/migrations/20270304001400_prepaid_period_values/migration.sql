-- Earlier releases always start a paid period on its original calendar date
-- and cap the upgrade deduction at its price.
ALTER TABLE billing_orders
  ADD COLUMN "regularMinutes" integer,
  ADD COLUMN "surplusCreditMinor" integer NOT NULL DEFAULT 0;
