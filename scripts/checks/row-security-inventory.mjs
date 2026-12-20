import { readdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const db = new URL("../../packages/db/", import.meta.url);
const migrations = new URL("prisma/migrations/", db);
const read = (path, base = db) => readFileSync(new URL(path, base), "utf8");

const identifier = '"(?:[^"]|"")+"|[a-z_][a-z_0-9$]*';
const tableName = `(?:(${identifier})\\s*\\.\\s*)?(${identifier})`;
const operation = new RegExp(
  `\\b(?:CREATE\\s+(?:UNLOGGED\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${tableName}|DROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?${tableName}|ALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?${tableName}\\s+(?:(ENABLE|DISABLE)\\s+ROW\\s+LEVEL\\s+SECURITY|RENAME\\s+TO\\s+(${identifier})))`,
  "gi",
);
const rlsLoop =
  /\bFOREACH\s+(\w+)\s+IN\s+ARRAY\s+ARRAY\[([^\]]*)\]\s+LOOP\s+EXECUTE\s+format\('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',\s*\1\)/gi;
const sqlName = (name) =>
  name.startsWith('"') ? name.slice(1, -1).replaceAll('""', '"') : name.toLowerCase();

export function migrationTables(sources) {
  const tables = new Map();
  for (const [migration, source] of sources) {
    const sql = source.replace(/\/\*[\s\S]*?\*\/|--[^\n]*/g, " ");
    const changes = [...sql.matchAll(operation), ...sql.matchAll(rlsLoop)].sort(
      (a, b) => a.index - b.index,
    );
    for (const match of changes) {
      if (match.length === 3) {
        for (const [, table] of match[2].matchAll(/'([^']+)'/g)) {
          tables.set(table, migration);
        }
        continue;
      }

      const [, createSchema, create, dropSchema, drop, alterSchema, alter, toggle, rename] = match;
      const schema = createSchema ?? dropSchema ?? alterSchema;
      if (schema && sqlName(schema) !== "public") continue;
      const table = sqlName(create ?? drop ?? alter);
      if (create) {
        if (!tables.has(table)) tables.set(table, null);
      } else if (drop) {
        tables.delete(table);
      } else if (rename) {
        const enabledBy = tables.get(table) ?? null;
        tables.delete(table);
        tables.set(sqlName(rename), enabledBy);
      } else {
        tables.set(table, toggle.toUpperCase() === "ENABLE" ? migration : null);
      }
    }
  }
  return tables;
}

export function readInventory() {
  const tables = migrationTables(
    readdirSync(migrations, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
      .map((name) => [name, read(`${name}/migration.sql`, migrations)]),
  );
  // Prisma creates this table before applying the checked-in migrations.
  tables.set("_prisma_migrations", null);
  const models = new Map();
  for (const [, model, fields] of read("prisma/schema.prisma").matchAll(
    /^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm,
  )) {
    const table = /^\s*@@map\("([^"]+)"\)/m.exec(fields)?.[1] ?? model;
    const columns = new Map();
    for (const [, field, type, attributes] of fields.matchAll(
      /^[ \t]*(\w+)[ \t]+(\w+)\??(?:\[\])?([ \t]+[^\n]+)?$/gm,
    )) {
      columns.set(field, { type, attributes: attributes ?? "" });
    }
    if (!tables.has(table)) tables.set(table, null);
    const links = new Map();
    const physicalColumn = (field) =>
      /@map\("([^"]+)"\)/.exec(columns.get(field)?.attributes ?? "")?.[1] ?? field;
    const link = (field, target) => {
      const column = physicalColumn(field);
      if (!links.has(column)) links.set(column, new Set());
      if (target) links.get(column).add(target);
    };
    if (["User", "Organization", "Space"].includes(model)) link("id");
    for (const [field, { type, attributes }] of columns) {
      const keys = /@relation\([^\n]*\bfields:\s*\[([^\]]+)\]/.exec(attributes)?.[1];
      if (keys) {
        for (const key of keys.split(",")) link(key.trim(), type);
      } else if (
        /(?:user|organization|space|bot|thread|identity|connection|domain)Id$/i.test(field)
      ) {
        link(field);
      }
    }
    const tenantColumns = [...links].map(([column, targets]) =>
      targets.size ? `${column} → ${[...targets].join("/")}` : column,
    );
    models.set(table, { model, tenantColumns });
  }
  return [...tables]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([table, enabledBy]) => ({ table, enabledBy, ...models.get(table) }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log("table\ttenant or parent columns");
  for (const { table, enabledBy, tenantColumns } of readInventory()) {
    if (!enabledBy) console.log(`${table}\t${tenantColumns?.join(", ") || "none found in Prisma"}`);
  }
}
