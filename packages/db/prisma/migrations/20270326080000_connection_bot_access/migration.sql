ALTER TABLE "connections" ADD COLUMN "allBots" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "bot_connections" (
  "connectionId" TEXT NOT NULL,
  "spaceId" TEXT NOT NULL,
  "botId" TEXT NOT NULL,
  CONSTRAINT "bot_connections_pkey" PRIMARY KEY ("connectionId", "botId"),
  CONSTRAINT "bot_connections_connectionId_fkey" FOREIGN KEY ("connectionId")
    REFERENCES "connections"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "bot_connections_botId_spaceId_fkey" FOREIGN KEY ("botId", "spaceId")
    REFERENCES "bots"("id", "spaceId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "bot_connections_spaceId_botId_idx" ON "bot_connections"("spaceId", "botId");

ALTER TABLE "bot_connections" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "bot_connections_personal" ON "bot_connections"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), '')
    AND EXISTS (SELECT 1 FROM "connections" c WHERE c.id = "connectionId"
      AND c."spaceId" = "bot_connections"."spaceId"
      AND c."userId" = NULLIF(current_setting('app.user_id', true), '')));
CREATE POLICY "bot_connections_organization_read" ON "bot_connections" FOR SELECT
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), '')
    AND EXISTS (SELECT 1 FROM "connections" c WHERE c.id = "connectionId"
      AND c."organizationId" IS NOT NULL AND app_organization_item(c."organizationId")));
CREATE POLICY "bot_connections_organization_manage" ON "bot_connections"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), '')
    AND EXISTS (SELECT 1 FROM "connections" c WHERE c.id = "connectionId"
      AND c."organizationId" IS NOT NULL AND app_manage_organization_item(c."organizationId")));
CREATE POLICY "bot_connections_system" ON "bot_connections" USING ((SELECT app_rls_bypass()));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rakazo_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "bot_connections" TO rakazo_app;
  END IF;
END $$;
