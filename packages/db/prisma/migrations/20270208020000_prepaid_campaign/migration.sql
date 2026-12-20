ALTER TABLE billing_orders ADD COLUMN campaign text, ADD COLUMN "listAmountMinor" integer;
CREATE INDEX "billing_orders_campaign_organizationId_idx" ON billing_orders (campaign, "organizationId");

CREATE OR REPLACE FUNCTION organization_storage_limit(org text) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    CASE WHEN b.prepaid AND b.status = 'trialing' THEN (d."storageLimits" ->> 'trial')::bigint END,
    (d."storageLimits" ->> COALESCE(b."byokTier",'standard'))::bigint)
  FROM billing_accounts b JOIN deployment_settings d ON d.id = 'default'
  WHERE b."organizationId" = org
$$;
