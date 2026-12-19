ALTER TABLE "user" ADD COLUMN "machineOwnerAtUpgrade" BOOLEAN NOT NULL DEFAULT false;

-- Preserve 0.6 account order for existing verified, non-guest members only.
UPDATE "user" SET "machineOwnerAtUpgrade" = true
WHERE id = (
  SELECT u.id FROM "user" u
  WHERE u."emailVerified" AND EXISTS (
    SELECT 1 FROM "member" m, unnest(string_to_array(m.role, ',')) AS roles(part)
    WHERE m."userId" = u.id AND btrim(part) NOT IN ('', 'guest')
  )
  ORDER BY u."createdAt", u.id LIMIT 1
);

CREATE UNIQUE INDEX "user_machine_owner_at_upgrade_idx"
  ON "user" ("machineOwnerAtUpgrade") WHERE "machineOwnerAtUpgrade";
