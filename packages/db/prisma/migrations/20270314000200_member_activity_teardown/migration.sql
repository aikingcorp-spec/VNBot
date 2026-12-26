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
