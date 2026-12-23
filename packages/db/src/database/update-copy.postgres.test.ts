import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { deployMigrations } from "./deferred-migrations.js";
import { withUpdateCopy } from "./update-copy.js";

// Creating databases needs the owner login.
const databaseUrl = process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL;
const dbTests = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;
const dbPackageDir = fileURLToPath(new URL("../..", import.meta.url));

dbTests("updating beside a copy of the data", () => {
  const name = `update_copy_${process.pid}_${Date.now()}`;
  const copy = `${name}_before_update`;
  const add = "20000101000000_add";
  const change = "20000101000001_change";
  let dir: string;
  let admin: Client;
  let migrationUrl: string;

  function migration(folder: string, sql: string) {
    mkdirSync(path.join(dir, folder), { recursive: true });
    writeFileSync(path.join(dir, folder, "migration.sql"), sql);
  }
  const update = () =>
    withUpdateCopy({ migrationUrl, migrationsDir: dir }, () =>
      deployMigrations({ migrationUrl, dbPackageDir, migrationsDir: dir }),
    );
  async function sql(query: string) {
    const client = new Client({ connectionString: migrationUrl });
    await client.connect();
    try {
      return (await client.query(query)).rows;
    } finally {
      await client.end();
    }
  }
  const copies = async () =>
    (await admin.query("SELECT 1 FROM pg_database WHERE datname LIKE $1", [`${copy}%`])).rowCount;
  /** What a computer switched off in the middle of `change` leaves behind. */
  async function stopPartway() {
    await admin.query(`CREATE DATABASE "${copy}" TEMPLATE "${name}"`);
    await sql("ALTER TABLE orders ADD COLUMN paid BOOLEAN");
    await sql(
      `INSERT INTO _prisma_migrations (id, checksum, migration_name) VALUES ('stopped', '', '${change}')`,
    );
  }

  beforeAll(async () => {
    admin = new Client({ connectionString: databaseUrl });
    await admin.connect();
  });
  beforeEach(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "update-copy-"));
    writeFileSync(path.join(dir, "migration_lock.toml"), 'provider = "postgresql"\n');
    await admin.query(`CREATE DATABASE "${name}"`);
    await admin.query(`ALTER DATABASE "${name}" SET timezone TO 'UTC'`);
    const url = new URL(databaseUrl!);
    url.pathname = `/${name}`;
    migrationUrl = url.toString();
    migration(add, "CREATE TABLE orders (id INT);\n");
    await update();
    await sql("INSERT INTO orders VALUES (1), (2)");
    migration(
      change,
      "ALTER TABLE orders ADD COLUMN paid BOOLEAN;\nUPDATE orders SET paid = false;\n",
    );
  });
  afterEach(async () => {
    await admin.query(`DROP DATABASE IF EXISTS "${copy}" WITH (FORCE)`);
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    rmSync(dir, { recursive: true, force: true });
  });
  afterAll(async () => {
    await admin.end();
  });

  const updated = [
    { id: 1, paid: false },
    { id: 2, paid: false },
  ];

  it("updates and leaves no copy behind", async () => {
    await update();
    expect(await sql("SELECT * FROM orders ORDER BY id")).toEqual(updated);
    expect(await copies()).toBe(0);
  });

  it("finishes an update the computer was switched off during", async () => {
    await stopPartway();
    await expect(
      deployMigrations({ migrationUrl, dbPackageDir, migrationsDir: dir }),
    ).rejects.toThrow();
    await update();
    expect(await sql("SELECT * FROM orders ORDER BY id")).toEqual(updated);
    expect(await copies()).toBe(0);
  });

  it("recovers once when two runs start together", async () => {
    await stopPartway();
    await Promise.all([update(), update()]);
    expect(await sql("SELECT * FROM orders ORDER BY id")).toEqual(updated);
    expect(await copies()).toBe(0);
  });

  it("continues when it stopped between dropping the data and putting the copy back", async () => {
    await stopPartway();
    await admin.query(`DROP DATABASE "${name}"`);
    await update();
    expect(await sql("SELECT * FROM orders ORDER BY id")).toEqual(updated);
  });

  it("puts the data and its settings back when an update fails", async () => {
    migration(change, "ALTER TABLE orders ADD COLUMN paid BOOLEAN;\nSELECT * FROM missing;\n");
    await expect(update()).rejects.toThrow();
    expect(await sql("SELECT * FROM orders ORDER BY id")).toEqual([{ id: 1 }, { id: 2 }]);
    const settings = await admin.query(
      "SELECT setconfig FROM pg_db_role_setting JOIN pg_database ON oid = setdatabase WHERE datname = $1",
      [name],
    );
    expect(settings.rows).toEqual([{ setconfig: ["TimeZone=UTC"] }]);
  });

  it("never puts an old copy back over a database that has been used since", async () => {
    await admin.query(`CREATE DATABASE "${copy}" TEMPLATE "${name}"`);
    await sql("INSERT INTO orders VALUES (3)");
    await update();
    expect(await sql("SELECT id FROM orders ORDER BY id")).toEqual([
      { id: 1 },
      { id: 2 },
      { id: 3 },
    ]);
    expect(await copies()).toBe(0);
  });
});
