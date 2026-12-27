// `pnpm db:migrate`: schema migrations, the job queue schema, then the runtime
// login. Everything here runs as the migration (owner) role; the API and worker
// then connect with DATABASE_URL and only get the runtime grants.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrateJobQueue } from "@rakazo/adapters/job-queue-migrate";
import { loadRootEnv } from "@rakazo/core/node/load-root-env";
import {
  createDb,
  databaseUrls,
  deployMigrations,
  provisionRuntimeRole,
  RUNTIME_ROLE,
  runAsSystem,
  SINGLE_DATABASE_URL_WARNING,
  UpdateNeedsDiskSpaceError,
  withUpdateCopy,
} from "@rakazo/db";

/** ENOSPC. The desktop app reads it to ask for free space instead of showing a general failure. */
const UPDATE_NEEDS_DISK_SPACE_EXIT_CODE = 28;

loadRootEnv();
const urls = databaseUrls(process.env);

// In a checkout, this file (source or built) sits four folders below the root, next to packages/db.
// Finding the folder directly also works on Windows, where pnpm has no `pwd` to run.
const sourceDbPackageDir = fileURLToPath(new URL("../../../../packages/db/", import.meta.url));
// A packaged server has no pnpm, so it names the database package's folder itself.
const dbPackageDir = process.env.RAKAZO_DB_PACKAGE_DIR
  ? path.resolve(process.env.RAKAZO_DB_PACKAGE_DIR)
  : existsSync(path.join(sourceDbPackageDir, "prisma", "migrations"))
    ? sourceDbPackageDir
    : execFileSync("pnpm", ["--filter", "@rakazo/db", "exec", "pwd"], {
        encoding: "utf8",
      }).trim();
const deploy = () =>
  deployMigrations({
    migrationUrl: urls.migrationUrl,
    previousMigrations: process.env.RAKAZO_DEPLOYED_MIGRATIONS?.split(","),
    dbPackageDir,
  });
// Nobody administers the desktop app's own database, so it recovers from a stopped update itself.
if (process.argv.includes("--keep-update-copy"))
  await withUpdateCopy(
    {
      migrationUrl: urls.migrationUrl,
      migrationsDir: path.join(dbPackageDir, "prisma", "migrations"),
    },
    deploy,
  ).catch((error: unknown) => {
    if (!(error instanceof UpdateNeedsDiskSpaceError)) throw error;
    process.stderr.write(`${error.message}\n`);
    process.exit(UPDATE_NEEDS_DISK_SPACE_EXIT_CODE);
  });
else await deploy();
await migrateJobQueue(urls.migrationUrl);

if (!urls.separate) {
  process.stderr.write(`WARNING: ${SINGLE_DATABASE_URL_WARNING}\n`);
} else {
  const { warning } = await provisionRuntimeRole(urls.migrationUrl, urls.url);
  if (warning) process.stderr.write(`WARNING: ${warning}\n`);
  else process.stdout.write(`Runtime login is ready (member of ${RUNTIME_ROLE}).\n`);
}

if (process.argv.includes("--desktop-computer-host")) {
  const { prisma, pool } = createDb(urls.url);
  try {
    const settings = await runAsSystem("read native computer choice", () =>
      prisma.deploymentSettings.findUnique({
        where: { id: "default" },
        select: { computerHost: true },
      }),
    );
    if (settings?.computerHost === "docker") process.stdout.write("desktop-computer-host=docker\n");
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

// The desktop app runs this in an Electron utility process, which never exits on its own.
await Promise.all(
  [process.stdout, process.stderr].map(
    (stream) => new Promise((resolve) => stream.write("", resolve)),
  ),
);
process.exit();
