-- Which account of the chat app a channel's care was written for, so that connecting the same one
-- again brings it back and another shop's account never gets it.
ALTER TABLE "customer_channels" ADD COLUMN "account" TEXT;
UPDATE "customer_channels" AS channel SET "account" = installation."workspaceId"
FROM "messaging_installations" AS installation
WHERE channel."workspaceId" = 'biz:' || installation.id
  AND installation."workspaceId" NOT LIKE 'pending:%';
