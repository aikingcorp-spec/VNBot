-- The new API can read both grant formats. Keep writing the legacy format during rollout.
CREATE FUNCTION trial_grant_hashes_enabled() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;

CREATE OR REPLACE FUNCTION record_trial_email() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT trial_grant_hashes_enabled() THEN
    SELECT trial_email_key(email) INTO NEW."normalizedEmail" FROM "user" WHERE id = NEW."userId";
  END IF;
  RETURN NEW;
END $$;

ALTER TABLE phone_trial_grants
  ADD COLUMN "deviceKey" text,
  ADD COLUMN "networkKey" text,
  ADD COLUMN "networkExpiresAt" timestamp(3),
  ADD COLUMN "rewardedInviterId" text;
CREATE INDEX phone_trial_grants_device_key ON phone_trial_grants ("deviceKey", "grantedAt");
CREATE INDEX phone_trial_grants_network_key ON phone_trial_grants ("networkKey", "grantedAt");
CREATE INDEX phone_trial_grants_network_expiry ON phone_trial_grants ("networkExpiresAt");

CREATE TABLE trial_limit_cases (
  "reference" text PRIMARY KEY,
  "userId" text NOT NULL,
  "deviceKey" text,
  "networkKey" text,
  "refusedAt" timestamp(3) NOT NULL,
  "expiresAt" timestamp(3) NOT NULL,
  "cleared" boolean NOT NULL DEFAULT false
);
CREATE INDEX trial_limit_cases_user ON trial_limit_cases ("userId", "expiresAt");
CREATE INDEX trial_limit_cases_expiry ON trial_limit_cases ("expiresAt");

CREATE TABLE trial_limit_exemptions (
  "id" text PRIMARY KEY,
  "layer" text NOT NULL CHECK ("layer" IN ('device', 'network')),
  "subjectKey" text NOT NULL,
  "expiresAt" timestamp(3) NOT NULL,
  "remaining" integer NOT NULL CHECK ("remaining" >= 0)
);
CREATE INDEX trial_limit_exemptions_subject ON trial_limit_exemptions ("layer", "subjectKey", "expiresAt");
CREATE INDEX trial_limit_exemptions_expiry ON trial_limit_exemptions ("expiresAt");

ALTER TABLE trial_limit_cases ENABLE ROW LEVEL SECURITY;
CREATE POLICY trial_limit_cases_system ON trial_limit_cases USING ((SELECT app_rls_bypass()));
ALTER TABLE trial_limit_exemptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY trial_limit_exemptions_system ON trial_limit_exemptions USING ((SELECT app_rls_bypass()));

-- Anonymous events are drained into daily counts by the existing maintenance sweep.
CREATE TABLE trial_limit_outcomes (
  "id" bigserial PRIMARY KEY,
  "day" date NOT NULL,
  "layer" text NOT NULL,
  "outcome" text NOT NULL,
  "unknown" boolean NOT NULL
);
CREATE INDEX trial_limit_outcomes_day ON trial_limit_outcomes ("day");
ALTER TABLE trial_limit_outcomes ENABLE ROW LEVEL SECURITY;
CREATE POLICY trial_limit_outcomes_system ON trial_limit_outcomes USING ((SELECT app_rls_bypass()));
