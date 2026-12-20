import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { describe, expect, it } from "vitest";

const databaseUrl = process.env.DATABASE_URL;
const suite = process.env.VERIFY_DATABASE === "1" && databaseUrl ? describe : describe.skip;

suite("machine ownership upgrade", () => {
  it("preserves verified account order across reversed Space creation and later sign-ins", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`
        CREATE TEMP TABLE "user" (id text PRIMARY KEY, "emailVerified" boolean, "createdAt" int);
        CREATE TEMP TABLE "member" ("userId" text, role text, "createdAt" int);
        INSERT INTO "user" VALUES ('guest', true, 0), ('pending', false, 1),
          ('removed', true, 2), ('a', true, 3), ('b', true, 4);
        INSERT INTO "member" VALUES ('guest', 'guest, guest', 0), ('pending', 'owner', 1),
          ('b', 'owner', 5), ('a', 'owner', 6);
      `);
      await client.query(
        await readFile(
          new URL(
            "../prisma/migrations/20270208010000_preserve_machine_owner/migration.sql",
            import.meta.url,
          ),
          "utf8",
        ),
      );
      await client.query(`INSERT INTO "member" VALUES ('removed', 'owner', 7);
        INSERT INTO "user" (id, "emailVerified", "createdAt") VALUES ('new', true, 8)`);
      expect(
        (await client.query('SELECT id FROM "user" WHERE "machineOwnerAtUpgrade"')).rows,
      ).toEqual([{ id: "a" }]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
      await pool.end();
    }
  });
});
