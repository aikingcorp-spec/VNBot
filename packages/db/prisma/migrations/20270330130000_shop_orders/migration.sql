-- Kept apart so a care save from the previous release cannot erase the destination.
ALTER TABLE customer_channels ADD COLUMN "receivingAccount" JSONB;
ALTER TABLE customer_actions ADD COLUMN "orderCode" TEXT;

CREATE TABLE shop_orders (
  id TEXT PRIMARY KEY,
  "spaceId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "externalConversationId" TEXT NOT NULL REFERENCES external_conversations(id) ON DELETE CASCADE ON UPDATE CASCADE,
  details JSONB NOT NULL,
  total INTEGER NOT NULL CHECK (total BETWEEN 1 AND 999999999),
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'paid', 'cancelled')),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "shop_orders_externalConversationId_state_idx" ON shop_orders("externalConversationId", state);
CREATE INDEX "shop_orders_spaceId_createdAt_idx" ON shop_orders("spaceId", "createdAt");
ALTER TABLE shop_orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY shop_orders_system ON shop_orders USING ((SELECT app_rls_bypass()));
CREATE POLICY shop_orders_bot ON shop_orders USING (
  "spaceId" = NULLIF(current_setting('app.space_id', true), '')
  AND EXISTS (
    SELECT 1 FROM external_conversations c
    JOIN bots b ON b.id = c."botId" AND b."spaceId" = c."spaceId"
    JOIN space_members s ON s."spaceId" = b."spaceId"
      AND s."userId" = NULLIF(current_setting('app.user_id', true), '')
    WHERE c.id = shop_orders."externalConversationId"
      AND c."spaceId" = shop_orders."spaceId" AND c."userId" = shop_orders."userId"
      AND c."channelPaused" IS NOT NULL AND b."archivedAt" IS NULL
      AND (s.role ~ '(^|,)\s*owner\s*(,|$)' OR b."userId" = s."userId"
        OR (b."conversationMode" <> 'private' AND (b.access = 'space' OR EXISTS (
          SELECT 1 FROM bot_members m WHERE m."botId" = b.id
            AND m."spaceId" = b."spaceId" AND m."userId" = s."userId"
        ))))
  )
);
