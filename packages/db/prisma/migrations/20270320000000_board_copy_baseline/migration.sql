-- During a rolling upgrade, distinguish changes to individual fields from
-- unrelated edits on the same row. Fresh databases have already dropped these tables.
ALTER TABLE IF EXISTS "boards" ADD COLUMN "copiedName" TEXT, ADD COLUMN "copiedArchivedAt" TIMESTAMP(3);
ALTER TABLE IF EXISTS "tickets"
  ADD COLUMN "copiedTicketId" TEXT,
  ADD COLUMN "copiedTitle" TEXT,
  ADD COLUMN "copiedDescription" TEXT,
  ADD COLUMN "copiedStatus" TEXT,
  ADD COLUMN "copiedPriority" TEXT,
  ADD COLUMN "copiedAssignee" TEXT,
  ADD COLUMN "copiedArchivedAt" TIMESTAMP(3);
