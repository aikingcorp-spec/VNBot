import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TABLE_PLANS, unplannedTables } from "./transfer-tables.js";

const schema = readFileSync(
  new URL("../../../../../packages/db/prisma/schema.prisma", import.meta.url),
  "utf8",
);

describe("space transfer table plans", () => {
  it("place every table in the schema, so a new table cannot be left behind unnoticed", () => {
    const tables = [...schema.matchAll(/^model (\w+) \{\n([\s\S]*?)^\}/gm)].map(
      ([, model, body]) => body!.match(/@@map\("(\w+)"\)/)?.[1] ?? model!,
    );
    expect(unplannedTables(tables)).toEqual([]);
  });
  it("keeps trial recognition records with the installation that created them", () => {
    const billing = TABLE_PLANS.phone_trial_grants;
    expect(billing).toHaveProperty("skip");
    expect(TABLE_PLANS.trial_device_events).toEqual(billing);
    expect(TABLE_PLANS.trial_limit_cases).toEqual(billing);
  });
});
