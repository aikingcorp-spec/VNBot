ALTER TABLE "user"
  ADD COLUMN "chatSuggestions" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "ignoredChatSuggestions" INTEGER NOT NULL DEFAULT 0;

-- Only the generation and feedback state survives. Suggested text never enters the database.
CREATE TABLE "chat_suggestions" (
  "messageId" TEXT PRIMARY KEY REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "spaceId" TEXT NOT NULL,
  "status" TEXT NOT NULL
);
CREATE INDEX "chat_suggestions_userId_idx" ON "chat_suggestions"("userId");
ALTER TABLE "chat_suggestions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "chat_suggestions_account" ON "chat_suggestions"
  USING (
    "userId" = NULLIF(current_setting('app.user_id', true), '')
    AND "spaceId" = NULLIF(current_setting('app.space_id', true), '')
  );
CREATE POLICY "chat_suggestions_system" ON "chat_suggestions" USING ((SELECT app_rls_bypass()));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rakazo_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "chat_suggestions" TO rakazo_app;
  END IF;
END $$;
