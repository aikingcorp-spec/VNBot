-- A journal entry follows the chat's current bot, even when a past action was sealed for another.
-- Keep the account holder's existing policies and installation credentials unchanged.
CREATE POLICY customer_actions_bot ON customer_actions USING (
  "spaceId" = NULLIF(current_setting('app.space_id', true), '')
  AND EXISTS (
    SELECT 1 FROM external_conversations c
    JOIN bots b ON b.id = c."botId" AND b."spaceId" = c."spaceId"
    JOIN space_members s ON s."spaceId" = b."spaceId"
      AND s."userId" = NULLIF(current_setting('app.user_id', true), '')
    WHERE c.id = customer_actions."externalConversationId"
      AND c."spaceId" = customer_actions."spaceId" AND c."userId" = customer_actions."userId"
      AND c."channelPaused" IS NOT NULL AND b."archivedAt" IS NULL
      AND (s.role ~ '(^|,)\s*owner\s*(,|$)' OR b."userId" = s."userId"
        OR (b."conversationMode" <> 'private' AND (b.access = 'space' OR EXISTS (
          SELECT 1 FROM bot_members m WHERE m."botId" = b.id
            AND m."spaceId" = b."spaceId" AND m."userId" = s."userId"
        ))))
  )
);

ALTER TABLE customer_actions ADD COLUMN "replyAuthorUserId" TEXT;
