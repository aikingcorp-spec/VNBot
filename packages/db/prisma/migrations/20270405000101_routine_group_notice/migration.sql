ALTER TABLE routines ADD COLUMN "groupPostRevoked" BOOLEAN NOT NULL DEFAULT false;

-- PostgreSQL runs these triggers in name order. Observe the result of routines_revoke_group_post.
CREATE FUNCTION track_routine_group_post() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."groupPost" IS NOT NULL THEN
    NEW."groupPostRevoked" := false;
  ELSIF OLD."groupPost" IS NOT NULL THEN
    NEW."groupPostRevoked" := true;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER routines_track_group_post BEFORE UPDATE ON routines
FOR EACH ROW EXECUTE FUNCTION track_routine_group_post();
