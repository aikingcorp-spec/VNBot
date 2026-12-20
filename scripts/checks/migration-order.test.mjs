import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const migrations = new URL("../../packages/db/prisma/migrations/", import.meta.url);
const BASELINE = "20270202000000";
const BASELINE_COUNT = 458;
const BASELINE_SHA256 = "8f898358462b38c57a56fdeee1e7bf667197bd72648098ad89efee97605be237";

test("Prisma migrations have unique UTC timestamps and follow the established baseline", () => {
  const directories = readdirSync(migrations, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  // Older history includes short sequence numbers and shared timestamps.
  const firstNew = directories.findIndex((name) => name.slice(0, 14) > BASELINE);
  const baselineEnd = firstNew === -1 ? directories.length : firstNew;
  assert.equal(
    baselineEnd,
    BASELINE_COUNT,
    `The migration history through ${BASELINE} is fixed. New timestamps must be later.`,
  );
  assert.equal(directories[baselineEnd - 1]?.slice(0, 14), BASELINE);

  // Both release histories have shipped. A changed checksum would block an existing upgrade.
  const history = createHash("sha256");
  for (const directory of directories.slice(0, baselineEnd)) {
    const sql = readFileSync(new URL(`${directory}/migration.sql`, migrations));
    history.update(directory).update("\0").update(sql).update("\0");
  }
  assert.equal(history.digest("hex"), BASELINE_SHA256, "Migration names and SQL are fixed.");

  const problems = [];
  let previous = BASELINE;
  for (const directory of directories.slice(baselineEnd)) {
    const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})_[a-z0-9][a-z0-9_-]*$/.exec(
      directory,
    );
    if (!match) {
      problems.push(`Invalid migration directory: ${directory}`);
      continue;
    }
    const [, year, month, day, hour, minute, second] = match;
    const timestamp = year + month + day + hour + minute + second;
    const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}.000Z`;
    const time = new Date(iso);
    if (Number.isNaN(time.getTime()) || time.toISOString() !== iso) {
      problems.push(`Invalid UTC timestamp: ${directory}`);
    }
    if (timestamp <= previous) problems.push(`Out-of-order or duplicate timestamp: ${directory}`);
    previous = timestamp;
  }
  assert.deepEqual(problems, []);
});
