ALTER TABLE "external_triggers"
  ADD COLUMN "cursorAt" TIMESTAMP(3),
  ADD COLUMN "reviewFrom" TIMESTAMP(3),
  ADD COLUMN "reviewUntil" TIMESTAMP(3);
