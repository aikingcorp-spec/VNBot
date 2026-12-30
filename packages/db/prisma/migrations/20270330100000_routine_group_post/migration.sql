ALTER TABLE routines ADD COLUMN "groupPost" JSONB;

-- A timer advancing its cursor keeps permission. Any edit, including one by an older writer,
-- revokes it, even if a later edit puts the original words back.
CREATE FUNCTION revoke_routine_group_post() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."groupPost" IS NOT NULL AND
     ROW(NEW."spaceId", NEW."userId", NEW."botId", NEW."threadId", NEW."memberUserId",
         NEW.name, NEW.prompt, NEW.crons, NEW.timezone, NEW.active, NEW.notify, NEW."inChat",
         NEW."sendToMessagingApp", NEW."rememberItems", NEW.subscriptions, NEW.watch,
         NEW."endsAt", NEW."modelProvider", NEW."modelId", NEW."thinkingLevel", NEW."computerPromptHash")
     IS DISTINCT FROM
     ROW(OLD."spaceId", OLD."userId", OLD."botId", OLD."threadId", OLD."memberUserId",
         OLD.name, OLD.prompt, OLD.crons, OLD.timezone, OLD.active, OLD.notify, OLD."inChat",
         OLD."sendToMessagingApp", OLD."rememberItems", OLD.subscriptions, OLD.watch,
         OLD."endsAt", OLD."modelProvider", OLD."modelId", OLD."thinkingLevel", OLD."computerPromptHash")
  THEN NEW."groupPost" := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER routines_revoke_group_post BEFORE UPDATE ON routines
FOR EACH ROW EXECUTE FUNCTION revoke_routine_group_post();
