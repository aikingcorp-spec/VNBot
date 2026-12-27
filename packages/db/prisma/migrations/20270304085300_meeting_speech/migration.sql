ALTER TABLE "bots"
  ADD COLUMN IF NOT EXISTS "speakInInternalMeetings" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "speakInExternalMeetings" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "meeting_calendar_bookings" ADD COLUMN IF NOT EXISTS "internalMeeting" BOOLEAN NOT NULL DEFAULT false;
