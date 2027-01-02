ALTER TABLE routines ADD COLUMN "groupPostRevoked" BOOLEAN NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION revoke_routine_group_post() RETURNS trigger LANGUAGE plpgsql AS $$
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
  THEN
    -- An explicit removal already supplies NULL.
    IF NEW."groupPost" IS NOT NULL THEN
      NEW."groupPostRevoked" := true;
    END IF;
    NEW."groupPost" := NULL;
  END IF;
  RETURN NEW;
END;
$$;
