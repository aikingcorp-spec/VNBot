-- Old servers can still write during the rollout. Record the exact version copied
-- on each source row, in the same transaction as its destination.
ALTER TABLE "boards" ADD COLUMN "copiedCollectionId" TEXT, ADD COLUMN "copiedVersion" TIMESTAMP(3);
ALTER TABLE "tickets" ADD COLUMN "copiedRecordId" TEXT, ADD COLUMN "copiedVersion" TIMESTAMP(3);
ALTER TABLE "ticket_comments" ADD COLUMN "copiedVersion" TIMESTAMP(3);

CREATE FUNCTION legacy_boards_pending() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT FROM boards WHERE "copiedCollectionId" IS NULL OR "copiedVersion" IS DISTINCT FROM "updatedAt")
      OR EXISTS (SELECT FROM tickets WHERE "copiedRecordId" IS NULL OR "copiedVersion" IS DISTINCT FROM "updatedAt")
      OR EXISTS (SELECT FROM ticket_comments WHERE "copiedVersion" IS DISTINCT FROM "updatedAt")
$$;
