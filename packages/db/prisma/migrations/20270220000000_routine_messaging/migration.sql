-- Existing routines and routines created by the previous release stay in the app.
ALTER TABLE routines ADD COLUMN "sendToMessagingApp" boolean NOT NULL DEFAULT false;

-- Record the backup with the final message, even when the run's one-shot routine is deleted.
CREATE FUNCTION schedule_routine_reply_delivery() RETURNS trigger
LANGUAGE plpgsql AS $reply$
BEGIN
  IF to_regnamespace('graphile_worker') IS NOT NULL THEN
    PERFORM graphile_worker.add_job(
      'messaging.reply',
      json_build_object('runId', NEW."runId"),
      run_at => now() + interval '90 seconds',
      job_key => 'messaging.reply:' || NEW."runId"
    );
  END IF;
  RETURN NEW;
END;
$reply$;

CREATE TRIGGER messages_schedule_routine_reply AFTER INSERT ON messages
FOR EACH ROW WHEN (
  NEW.role = 'bot' AND NEW."runId" IS NOT NULL AND NEW."clientNonce" LIKE 'routine-reply:%'
)
EXECUTE FUNCTION schedule_routine_reply_delivery();
