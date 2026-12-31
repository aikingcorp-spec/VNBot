-- deferred
BEGIN;
SET LOCAL row_security = off;
-- A legacy skill test committed its task before creating the run. Only after
-- those writers drain can we distinguish an interruption from a live write.
-- The insert bridge copies the original instructions under their original key.
INSERT INTO runs (id, "taskId", "spaceId", "threadId", "botId", "userId", status,
                  trigger, "createdAt", "updatedAt", "completedAt")
SELECT gen_random_uuid()::text, t.id, t."spaceId", t."threadId", t."botId", t."userId",
       'cancelled', 'skill', t."createdAt", t."updatedAt", t."updatedAt"
FROM tasks t WHERE NOT EXISTS (SELECT FROM runs r WHERE r."taskId" = t.id);
ALTER TABLE task_callbacks VALIDATE CONSTRAINT "task_callbacks_run_fkey";
ALTER TABLE runs ALTER COLUMN prompt SET NOT NULL;
DROP TRIGGER bridge_run_delete ON runs;
DROP FUNCTION remove_run_task();
DROP TRIGGER bridge_run_insert ON runs;
DROP TRIGGER bridge_run_edit ON runs;
DROP TRIGGER bridge_task_edit ON tasks;
DROP FUNCTION bridge_run_instructions();
DROP FUNCTION mirror_run_instructions();
ALTER TABLE task_callbacks DROP CONSTRAINT "task_callbacks_taskId_fkey";
ALTER TABLE task_callbacks RENAME CONSTRAINT "task_callbacks_run_fkey" TO "task_callbacks_taskId_fkey";
ALTER TABLE runs DROP CONSTRAINT "runs_taskId_fkey";
-- Shared chats and their runs can outlive the author's account. Their private activity and
-- per-send grants must not pass to the remaining members with the chat.
CREATE OR REPLACE FUNCTION clear_deleted_user_activity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE runs SET "codeModeActivity" = NULL
    WHERE "userId" = OLD.id AND "codeModeActivity" IS NOT NULL;
  UPDATE external_effects e SET "approvedEmailRecipients" = ARRAY[]::TEXT[]
    FROM runs r WHERE e."runId" = r.id AND r."userId" = OLD.id
      AND cardinality(e."approvedEmailRecipients") > 0;
  RETURN NULL;
END;
$$;

DROP TABLE tasks;
DROP INDEX "runs_taskId_idx";
COMMIT;
