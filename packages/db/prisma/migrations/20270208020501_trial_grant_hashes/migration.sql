-- deferred
-- The previous API matches cleartext phone numbers and email addresses. Switch writes and
-- allow the maintenance sweep to convert legacy rows only after that API has retired.
DROP TRIGGER phone_trial_grant_email ON phone_trial_grants;
DROP FUNCTION record_trial_email();
CREATE OR REPLACE FUNCTION trial_grant_hashes_enabled() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
