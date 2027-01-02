-- Optional per-bot skill scoping. Existing bots keep all visible skills.
ALTER TABLE "bots"
  ADD COLUMN "allSkills" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "allowedSkillIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
