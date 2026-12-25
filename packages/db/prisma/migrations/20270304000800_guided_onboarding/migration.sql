ALTER TABLE "user" ADD COLUMN "guidedOnboarding" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "signup_surveys" ADD COLUMN "role" TEXT;
