-- How the shop's bot looks after customers on one connected channel. Absent until the owner sets it.
CREATE TABLE "customer_channels" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "spaceId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "care" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "customer_channels_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customer_channels_spaceId_fkey" FOREIGN KEY ("spaceId")
    REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "customer_channels_userId_fkey" FOREIGN KEY ("userId")
    REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "customer_channels_provider_workspaceId_key" ON "customer_channels"("provider", "workspaceId");
CREATE INDEX "customer_channels_spaceId_userId_idx" ON "customer_channels"("spaceId", "userId");

-- What the bot did or wants to do for a customer beyond answering: the owner's shop journal.
CREATE TABLE "customer_actions" (
  "id" TEXT NOT NULL,
  "spaceId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "botId" TEXT NOT NULL,
  "externalConversationId" TEXT NOT NULL,
  "runId" TEXT,
  "kind" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "reason" TEXT,
  "summary" TEXT NOT NULL,
  "text" TEXT,
  "artifactId" TEXT,
  "messageId" TEXT,
  "dueAt" TIMESTAMP(3),
  "decidedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "customer_actions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customer_actions_spaceId_fkey" FOREIGN KEY ("spaceId")
    REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "customer_actions_userId_fkey" FOREIGN KEY ("userId")
    REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "customer_actions_botId_fkey" FOREIGN KEY ("botId")
    REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "customer_actions_externalConversationId_fkey" FOREIGN KEY ("externalConversationId")
    REFERENCES "external_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "customer_actions_spaceId_userId_createdAt_idx" ON "customer_actions"("spaceId", "userId", "createdAt");
CREATE INDEX "customer_actions_externalConversationId_status_idx" ON "customer_actions"("externalConversationId", "status");
CREATE INDEX "customer_actions_botId_idx" ON "customer_actions"("botId");

-- People who write to a Telegram Business account are customers, those from before this included.
UPDATE "external_conversations" SET "channelPaused" = false
WHERE "workspaceId" LIKE 'biz:%' AND "channelPaused" IS NULL;

ALTER TABLE "pages" ADD COLUMN "shopPinnedAt" TIMESTAMP(3);

DO $$
DECLARE
  protected text;
BEGIN
  FOREACH protected IN ARRAY ARRAY['customer_channels', 'customer_actions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', protected);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING ("spaceId" = NULLIF(current_setting(''app.space_id'', true), '''')
        AND "userId" = NULLIF(current_setting(''app.user_id'', true), ''''))',
      protected || '_owner', protected);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING ((SELECT app_rls_bypass()))',
      protected || '_system', protected);
  END LOOP;
END $$;
