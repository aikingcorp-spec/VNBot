-- Provider teardown normally removes the account first. Also cover a concurrent connection
-- and deletion paths outside the API. The watches already cascade from the account.
ALTER TABLE "external_trigger_accounts"
  ADD CONSTRAINT "external_trigger_accounts_spaceId_fkey"
    FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "external_trigger_accounts_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "external_trigger_accounts_userId_idx" ON "external_trigger_accounts"("userId");

-- Shared chats and their runs can outlive the author's account. Their private activity and
-- per-send grants must not pass to the remaining members with the chat.
CREATE INDEX "external_effects_approved_recipients_run_idx" ON "external_effects"("runId")
  WHERE cardinality("approvedEmailRecipients") > 0;

CREATE FUNCTION clear_deleted_user_activity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE tasks SET "codeModeActivity" = NULL
    WHERE "userId" = OLD.id AND "codeModeActivity" IS NOT NULL;
  UPDATE external_effects e SET "approvedEmailRecipients" = ARRAY[]::TEXT[]
    FROM runs r WHERE e."runId" = r.id AND r."userId" = OLD.id
      AND cardinality(e."approvedEmailRecipients") > 0;
  RETURN NULL;
END;
$$;

CREATE TRIGGER clear_deleted_user_activity AFTER DELETE ON "user"
FOR EACH ROW EXECUTE FUNCTION clear_deleted_user_activity();
