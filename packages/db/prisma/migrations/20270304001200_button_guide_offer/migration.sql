ALTER TABLE "user" ADD COLUMN "buttonGuideDismissed" BOOLEAN;
ALTER TABLE "user" ALTER COLUMN "buttonGuideDismissed" SET DEFAULT false;
