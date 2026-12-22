-- deferred
-- The previous API matches cleartext phone numbers and email addresses. Switch writes and
-- allow the maintenance sweep to convert legacy rows only after that API has retired.
CREATE OR REPLACE FUNCTION trial_grant_hashes_enabled() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
