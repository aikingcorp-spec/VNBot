import { readdirSync } from "node:fs";
import { errorMessage } from "@rakazo/core";
import { Client, escapeIdentifier, escapeLiteral } from "pg";
import { appliedMigrations } from "./deferred-migrations.js";

function inDatabase(url: string, name: string) {
  const parsed = new URL(url);
  parsed.pathname = `/${encodeURIComponent(name)}`;
  return parsed.toString();
}

async function withClient<T>(url: string, use: (client: Client) => Promise<T>) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await use(client);
  } finally {
    await client.end();
  }
}

const DISK_FULL = "53100";

/** The disk has no room for the copy. An update there would likely stop partway, with no way back. */
export class UpdateNeedsDiskSpaceError extends Error {
  constructor(options?: ErrorOptions) {
    super("Not enough disk space to keep a copy of the data while updating.", options);
  }
}

/**
 * Runs `apply` (the schema update) with a copy of the database kept beside it, for a server that
 * nobody administers. Prisma commits most migrations statement by statement and refuses to
 * continue after one that did not finish, so a computer switched off mid-update would otherwise
 * never start again. The next run finds the unfinished migration, puts the copy back and updates
 * from there.
 *
 * The copy is only put back while a migration is unfinished. No release serves such a database, so
 * nothing can have been written since the copy was made. Needs a role that may create databases,
 * and nothing else connected to this one.
 */
export async function withUpdateCopy(
  input: { migrationUrl: string; migrationsDir: string },
  apply: () => Promise<void>,
) {
  const main = decodeURIComponent(new URL(input.migrationUrl).pathname.slice(1));
  const copy = `${main}_before_update`;
  const partial = `${copy}_partial`;
  await withClient(inDatabase(input.migrationUrl, "template1"), async (admin) => {
    const exists = async (name: string) =>
      (await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [name])).rowCount === 1;
    const drop = (name: string) =>
      admin.query(`DROP DATABASE IF EXISTS ${escapeIdentifier(name)} WITH (FORCE)`);
    const rename = (from: string, to: string) =>
      admin.query(`ALTER DATABASE ${escapeIdentifier(from)} RENAME TO ${escapeIdentifier(to)}`);

    /** Puts the copy back if an update stopped partway. Safe to be interrupted itself. */
    async function recover() {
      if (!(await exists(copy))) return;
      if (await exists(main)) {
        const unfinished = await withClient(input.migrationUrl, hasUnfinishedMigration);
        if (!unfinished) return;
        await drop(main);
      }
      await rename(copy, main);
      process.stdout.write("The last update did not finish; its data was put back.\n");
    }

    async function keepCopy() {
      try {
        await admin.query(
          `CREATE DATABASE ${escapeIdentifier(partial)} TEMPLATE ${escapeIdentifier(main)} STRATEGY FILE_COPY`,
        );
        // A template carries everything inside a database, but not the settings attached to it.
        const { rows } = await admin.query<{ name: string; value: string }>(
          `SELECT split_part(setting, '=', 1) AS name, substr(setting, strpos(setting, '=') + 1) AS value
           FROM pg_db_role_setting, unnest(setconfig) AS setting
           WHERE setrole = 0 AND setdatabase = (SELECT oid FROM pg_database WHERE datname = $1)`,
          [main],
        );
        for (const { name, value } of rows)
          await admin.query(
            `ALTER DATABASE ${escapeIdentifier(partial)} SET ${escapeIdentifier(name)} TO ${escapeLiteral(value)}`,
          );
        await rename(partial, copy);
      } catch (error) {
        await drop(partial);
        if (error instanceof Error && Reflect.get(error, "code") === DISK_FULL)
          throw new UpdateNeedsDiskSpaceError({ cause: error });
        // Nothing a person could fix, so refusing would lock them out: update without the copy.
        const reason = errorMessage(error, "unknown error");
        process.stderr.write(`WARNING: updating without a copy of the data: ${reason}\n`);
      }
    }

    // Held until this connection closes: two runs recovering at once could drop the restored data.
    await admin.query("SELECT pg_advisory_lock(hashtext($1))", [copy]);
    await recover();
    await drop(partial);
    await drop(copy);
    const pending = await withClient(input.migrationUrl, async (client) => {
      const done = await appliedMigrations(client);
      return readdirSync(input.migrationsDir, { withFileTypes: true }).some(
        (entry) => entry.isDirectory() && !done?.has(entry.name),
      );
    });
    if (pending) await keepCopy();
    try {
      await apply();
    } catch (error) {
      await recover();
      throw error;
    }
    await drop(copy);
  });
}

async function hasUnfinishedMigration(client: Client) {
  if (!(await appliedMigrations(client))) return false;
  const { rowCount } = await client.query(
    "SELECT 1 FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL",
  );
  return Boolean(rowCount);
}
