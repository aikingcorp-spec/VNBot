BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE cloud_operations_identities (
  email text PRIMARY KEY,
  "codeHash" text,
  "codeExpiresAt" timestamp(3),
  "codeFailures" integer NOT NULL DEFAULT 0
);
CREATE TABLE cloud_operations_keys (
  id text PRIMARY KEY,
  email text NOT NULL REFERENCES cloud_operations_identities(email) ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "publicKey" bytea NOT NULL,
  counter bigint NOT NULL
);
CREATE INDEX "cloud_operations_keys_email_userId_idx" ON cloud_operations_keys (email, "userId");
CREATE INDEX "cloud_operations_keys_userId_idx" ON cloud_operations_keys ("userId");

CREATE TABLE cloud_operations_challenges (
  id text PRIMARY KEY,
  email text NOT NULL REFERENCES cloud_operations_identities(email) ON DELETE CASCADE ON UPDATE CASCADE,
  "sessionId" text NOT NULL REFERENCES session(id) ON DELETE CASCADE ON UPDATE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('enroll', 'confirm')),
  challenge text NOT NULL,
  "needsCode" boolean NOT NULL,
  "expiresAt" timestamp(3) NOT NULL,
  UNIQUE ("sessionId", purpose)
);
CREATE INDEX cloud_operations_challenges_email_idx ON cloud_operations_challenges (email);

CREATE TABLE cloud_operations_confirmations (
  "sessionId" text PRIMARY KEY REFERENCES session(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "keyId" text NOT NULL REFERENCES cloud_operations_keys(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "browserHash" text NOT NULL,
  "confirmedAt" timestamp(3) NOT NULL,
  "lastUsedAt" timestamp(3) NOT NULL
);
CREATE INDEX "cloud_operations_confirmations_keyId_idx" ON cloud_operations_confirmations ("keyId");

ALTER TABLE cloud_operations_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE cloud_operations_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE cloud_operations_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE cloud_operations_confirmations ENABLE ROW LEVEL SECURITY;

CREATE POLICY cloud_operations_identities_system ON cloud_operations_identities USING ((SELECT app_rls_bypass()));
CREATE POLICY cloud_operations_keys_system ON cloud_operations_keys USING ((SELECT app_rls_bypass()));
CREATE POLICY cloud_operations_challenges_system ON cloud_operations_challenges USING ((SELECT app_rls_bypass()));
CREATE POLICY cloud_operations_confirmations_system ON cloud_operations_confirmations USING ((SELECT app_rls_bypass()));

COMMIT;
