ALTER TABLE "user" ADD COLUMN "guidedOnboarding" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "user" ALTER COLUMN "guidedOnboarding" SET DEFAULT true;
ALTER TABLE "signup_surveys" ADD COLUMN "role" TEXT;
