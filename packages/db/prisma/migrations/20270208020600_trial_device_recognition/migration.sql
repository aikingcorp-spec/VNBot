-- Only additions: the previous API neither reads nor writes any of them.
ALTER TABLE phone_verification_challenges
  ADD COLUMN "organizationId" text,
  ADD COLUMN "recognizedKey" text;
CREATE INDEX phone_verification_challenges_device_expiry ON phone_verification_challenges ("expiresAt")
  WHERE "recognizedKey" IS NOT NULL;

ALTER TABLE phone_trial_grants ADD COLUMN "recognizedKey" text;
CREATE INDEX phone_trial_grants_recognized_key ON phone_trial_grants ("recognizedKey");
ALTER TABLE trial_limit_cases ADD COLUMN "recognizedKey" text;

ALTER TABLE trial_limit_exemptions
  DROP CONSTRAINT trial_limit_exemptions_layer_check,
  ADD CONSTRAINT trial_limit_exemptions_layer_check CHECK ("layer" IN ('device', 'network', 'recognized'));

-- Which account used each browser event, so one event cannot serve two accounts.
CREATE TABLE trial_device_events (
  "eventKey" text PRIMARY KEY,
  "userId" text NOT NULL,
  "expiresAt" timestamp(3) NOT NULL
);
CREATE INDEX trial_device_events_expiry ON trial_device_events ("expiresAt");
ALTER TABLE trial_device_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY trial_device_events_system ON trial_device_events USING ((SELECT app_rls_bypass()));
