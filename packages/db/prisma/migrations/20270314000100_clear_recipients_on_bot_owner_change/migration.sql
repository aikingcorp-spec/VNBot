-- Recipients are approved by the bot's owner. A bot that passes to someone else, as when its
-- owner leaves the Space, starts again without them.
CREATE FUNCTION clear_recipients_on_bot_owner_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "bot_email_addresses" SET "allowedRecipients" = ARRAY[]::TEXT[]
  WHERE "botId" = NEW."id" AND cardinality("allowedRecipients") > 0;
  RETURN NULL;
END;
$$;

CREATE TRIGGER clear_recipients_on_bot_owner_change
AFTER UPDATE OF "userId" ON "bots"
FOR EACH ROW WHEN (OLD."userId" IS DISTINCT FROM NEW."userId")
EXECUTE FUNCTION clear_recipients_on_bot_owner_change();
