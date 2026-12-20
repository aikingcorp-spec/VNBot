BEGIN;

CREATE TABLE billing_campaign_redemptions (
    campaign text NOT NULL,
    "organizationId" text NOT NULL,
    PRIMARY KEY (campaign, "organizationId")
);

ALTER TABLE billing_campaign_redemptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY billing_campaign_redemptions_system ON billing_campaign_redemptions
    USING ((SELECT app_rls_bypass()));

CREATE FUNCTION record_campaign_redemption() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO billing_campaign_redemptions (campaign, "organizationId")
    VALUES (NEW.campaign, NEW."organizationId")
    ON CONFLICT DO NOTHING;
    RETURN NEW;
END;
$$;

CREATE TRIGGER record_campaign_redemption
AFTER INSERT OR UPDATE OF status, campaign ON billing_orders
FOR EACH ROW WHEN (NEW.status = 'paid' AND NEW.campaign IS NOT NULL)
EXECUTE FUNCTION record_campaign_redemption();

INSERT INTO billing_campaign_redemptions (campaign, "organizationId")
SELECT DISTINCT campaign, "organizationId" FROM billing_orders
WHERE status = 'paid' AND campaign IS NOT NULL;

COMMIT;
