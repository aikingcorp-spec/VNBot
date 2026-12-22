CREATE TABLE "meeting_connections" (
    "id" TEXT PRIMARY KEY,
    "spaceId" TEXT NOT NULL UNIQUE REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "provider" TEXT NOT NULL,
    "region" TEXT NOT NULL,
    "keyCiphertext" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "disconnecting" BOOLEAN NOT NULL DEFAULT false
);

ALTER TABLE "meeting_connections" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "meeting_connections_system" ON "meeting_connections"
    USING ((SELECT app_rls_bypass()));

ALTER TABLE "meeting_sessions" ADD COLUMN "connectionId" TEXT;
CREATE INDEX "meeting_sessions_connectionId_idx" ON "meeting_sessions"("connectionId");

CREATE TABLE "meeting_retirements" (
    "sessionId" TEXT PRIMARY KEY,
    "connectionId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "region" TEXT NOT NULL,
    "keyCiphertext" TEXT NOT NULL,
    "externalId" TEXT,
    "recordingId" TEXT,
    "findParticipant" BOOLEAN NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL
);

ALTER TABLE "meeting_retirements" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "meeting_retirements_system" ON "meeting_retirements"
    USING ((SELECT app_rls_bypass()));
