import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { migrationTables, readInventory } from "./row-security-inventory.mjs";

const inventory = readInventory();

test("each RLS-enabled Prisma model is guarded by ROW_SECURITY_MODELS", () => {
  const source = readFileSync(
    new URL("../../packages/db/src/database/row-security.ts", import.meta.url),
    "utf8",
  );
  const models = /\bROW_SECURITY_MODELS\b[^=]*=\s*new Set\(\[([\s\S]*?)\]\)/.exec(source);
  assert.ok(models, "Could not locate ROW_SECURITY_MODELS");
  const guarded = new Set([...models[1].matchAll(/"([^"]+)"/g)].map(([, model]) => model));
  assert.ok(
    inventory.some(({ enabledBy }) => enabledBy),
    "Could not locate any RLS migrations",
  );
  const missing = inventory
    .filter(({ model, enabledBy }) => model && enabledBy && !guarded.has(model))
    .map(({ table, model, enabledBy }) => `${model} (${table}, ${enabledBy})`);
  assert.deepEqual(missing, [], "Register each model in ROW_SECURITY_MODELS.");
});

test("every public table without RLS has an explicit exception", () => {
  const exceptions = JSON.parse(
    readFileSync(new URL("./row-security.allowlist.json", import.meta.url), "utf8"),
  );
  const issues = [];
  const unprotected = new Set(
    inventory.filter(({ enabledBy }) => !enabledBy).map(({ table }) => table),
  );
  for (const table of unprotected) {
    if (!Object.hasOwn(exceptions, table)) issues.push(`${table}: enable RLS or add an exception`);
  }
  for (const [table, reason] of Object.entries(exceptions)) {
    if (!unprotected.has(table)) issues.push(`${table}: remove the stale exception`);
    if (typeof reason !== "string" || !reason.trim() || /[\r\n]/.test(reason)) {
      issues.push(`${table}: give a one-line reason for the exception`);
    }
  }
  assert.deepEqual(
    issues,
    [],
    "Review RLS exceptions in scripts/checks/row-security.allowlist.json.",
  );
});

test("migration inventory follows table creation, RLS changes, renames, and drops", () => {
  const tables = migrationTables([
    [
      "first",
      `
        CREATE TABLE public."Account"(id text);
        CREATE TABLE "unmapped"(id text);
        CREATE TABLE "retired"(id text);
        CREATE TABLE private."Account"(id text);
        ALTER TABLE private."Account" ENABLE ROW LEVEL SECURITY;
        ALTER TABLE public."Account" ENABLE ROW LEVEL SECURITY;
        -- ALTER TABLE "unmapped" ENABLE ROW LEVEL SECURITY;
      `,
    ],
    [
      "second",
      `
        ALTER TABLE "Account" RENAME TO "Customer";
        DROP TABLE IF EXISTS "retired";
        CREATE TABLE "child"(id text);
        DO $$ BEGIN
          FOREACH protected IN ARRAY ARRAY['child'] LOOP
            EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', protected);
          END LOOP;
        END $$;
        ALTER TABLE "child" DISABLE ROW LEVEL SECURITY;
      `,
    ],
  ]);
  assert.deepEqual(
    tables,
    new Map([
      ["Customer", "first"],
      ["unmapped", null],
      ["child", null],
    ]),
  );
});
