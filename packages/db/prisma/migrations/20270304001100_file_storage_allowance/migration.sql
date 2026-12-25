-- The storage allowance is for files. What a bot computer keeps is counted beside it, not in it.
CREATE OR REPLACE FUNCTION account_stored_bytes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  org text;
  delta bigint;
  computer_delta bigint := 0;
  total bigint;
  allowance bigint;
  notice text;
BEGIN
  IF TG_TABLE_NAME = 'spaces' THEN
    -- FK cascades run after the Space disappears, when children can no longer resolve their owner.
    org := OLD."organizationId";
    SELECT -COALESCE(sum("homeArchiveBytes"),0) INTO computer_delta FROM computers WHERE "spaceId" = OLD.id;
    SELECT computer_delta - COALESCE(sum(size),0) INTO delta FROM artifacts WHERE "spaceId" = OLD.id;
  ELSE
    SELECT "organizationId" INTO org FROM spaces WHERE id = COALESCE(NEW."spaceId", OLD."spaceId");
    IF TG_TABLE_NAME = 'artifacts' THEN
      delta := COALESCE(NEW.size,0)::bigint - COALESCE(OLD.size,0);
    ELSE
      delta := COALESCE(NEW."homeArchiveBytes",0) - COALESCE(OLD."homeArchiveBytes",0);
      computer_delta := delta;
    END IF;
  END IF;
  IF org IS NOT NULL AND delta <> 0 AND EXISTS (SELECT FROM organization WHERE id = org) THEN
    INSERT INTO organization_storage VALUES (org, delta, computer_delta)
      ON CONFLICT ("organizationId") DO UPDATE SET "usedBytes" = organization_storage."usedBytes" + EXCLUDED."usedBytes",
        "computerBytes" = organization_storage."computerBytes" + EXCLUDED."computerBytes"
      RETURNING "usedBytes" - "computerBytes" INTO total;
    IF delta > computer_delta THEN
      allowance := organization_storage_limit(org);
      IF total >= allowance * 4 / 5 AND total - delta < allowance * 4 / 5 THEN
        notice := gen_random_uuid()::text;
        INSERT INTO storage_warnings (id,"organizationId") VALUES (notice, org);
        PERFORM pg_notify('rakazo_events', json_build_object('topic','storage.warning','payload',notice)::text);
        IF to_regnamespace('graphile_worker') IS NOT NULL THEN
          PERFORM graphile_worker.add_job('storage.warning', json_build_object('id',notice),
             job_key => 'storage.warning:' || notice, run_at => now() + interval '2 minutes');
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN COALESCE(NEW,OLD);
END $$;
