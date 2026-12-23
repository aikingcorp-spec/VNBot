ALTER TABLE "computers"
  ADD COLUMN "lastInteractionAt" TIMESTAMP(3),
  ADD COLUMN "savedDiskRef" TEXT,
  ADD COLUMN "pendingDiskRef" TEXT,
  ADD COLUMN "pendingDiskRevision" TEXT,
  ADD COLUMN "pendingHomeFiles" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- Cascades (including account, organization and Space removal) must leave the same
-- deletion record as a successful restore or home retention. Pending saves also
-- have a write-ahead record by name in case the provider reply never arrived.
CREATE FUNCTION queue_disk_removal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  disk TEXT;
BEGIN
  FOREACH disk IN ARRAY ARRAY[OLD."savedDiskRef", OLD."pendingDiskRef"] LOOP
    IF disk IS NOT NULL AND (TG_OP = 'DELETE' OR
        (disk IS DISTINCT FROM NEW."savedDiskRef" AND disk IS DISTINCT FROM NEW."pendingDiskRef")) THEN
      PERFORM graphile_worker.add_job('computer.disk-cleanup',
        json_build_object('provider', OLD.kind, 'snapshotId', disk),
        job_key => 'computer.disk-cleanup:' || OLD.kind || ':' || disk);
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE TRIGGER computer_disk_removal
AFTER DELETE OR UPDATE OF "savedDiskRef", "pendingDiskRef" ON computers
FOR EACH ROW EXECUTE FUNCTION queue_disk_removal();
