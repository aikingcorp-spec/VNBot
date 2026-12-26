-- deferred
-- Repeat the runner's check under lock for direct Prisma upgrades and late legacy writes.
BEGIN;
LOCK TABLE "boards", "tickets", "ticket_comments" IN ACCESS EXCLUSIVE MODE;
SET LOCAL row_security = off;
DO $$
BEGIN
  IF legacy_boards_pending() THEN
    RAISE EXCEPTION 'Legacy boards still need to be copied by the VNBot worker';
  END IF;
END $$;
DROP FUNCTION legacy_boards_pending();
DROP TABLE IF EXISTS "ticket_comments";
DROP TABLE IF EXISTS "tickets";
DROP TABLE IF EXISTS "boards";
COMMIT;
