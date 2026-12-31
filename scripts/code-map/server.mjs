import {
  extractImports,
  extractReexports,
  findBalancedEnd,
  listFiles,
  readText,
  stripComments,
} from "./shared.mjs";

const SCHEMA_FILE = "packages/db/prisma/schema.prisma";
const ROUTER_FILE = "apps/api/src/router.ts";
const CONTEXT_FILE = "apps/api/src/routes/context.ts";

/**
 * Parse `packages/db/prisma/schema.prisma` to extract all Prisma models and their SQL table names.
 * Returns `{ byDelegate: Map<string, { model: string, table: string }> }`.
 */
export function loadPrismaModels() {
  const source = readText(SCHEMA_FILE) ?? "";
  const byDelegate = new Map();
  const modelRe = /^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm;
  for (const match of source.matchAll(modelRe)) {
    const model = match[1];
    const body = match[2];
    const mapMatch = /@@map\(\s*"([^"]+)"\s*\)/.exec(body);
    const table = mapMatch ? mapMatch[1] : model;
    const delegate = model[0].toLowerCase() + model.slice(1);
    byDelegate.set(delegate, { model, table });
  }
  return { byDelegate };
}

/** Extract direct `prisma.<delegate>` or `tx.<delegate>` model touches from a snippet or file. */
function extractDirectTables(text, byDelegate) {
  const tables = new Map(); // model -> { model, table }
  // Matches `prisma.foo`, `deps.prisma.foo`, `tx.foo`, `client.foo` followed by `.find*`/`.create*`/etc.
  const re =
    /\b(?:prisma|tx)\s*\.\s*([a-z][A-Za-z0-9_]*)\s*\.\s*(?:find|create|update|upsert|delete|count|aggregate|groupBy)/g;
  for (const match of text.matchAll(re)) {
    const info = byDelegate.get(match[1]);
    if (info) tables.set(info.model, info);
  }
  // Also match bare `prisma.<delegate>.` for any known delegate
  const anyRe = /\b(?:prisma|tx)\s*\.\s*([a-z][A-Za-z0-9_]*)\b/g;
  for (const match of text.matchAll(anyRe)) {
    const info = byDelegate.get(match[1]);
    if (info) tables.set(info.model, info);
  }
  return tables;
}

const TRACE_PREFIXES = ["apps/api/src/", "packages/db/src/", "packages/adapters/src/"];

function isTraceableServerFile(relPath) {
  return (
    relPath &&
    TRACE_PREFIXES.some((p) => relPath.startsWith(p)) &&
    !relPath.includes(".test.") &&
    !relPath.includes(".spec.")
  );
}

/**
 * Build a file-level import and table graph across server / db / adapters so per-procedure tracing
 * is fast and exact.
 */
function buildServerFileGraph(resolveImport, byDelegate) {
  const files = [
    ...listFiles("apps/api/src", (f) => !f.includes(".test.") && !f.includes(".spec.")),
    ...listFiles("packages/db/src", (f) => !f.includes(".test.") && !f.includes(".spec.")),
    ...listFiles("packages/adapters/src", (f) => !f.includes(".test.") && !f.includes(".spec.")),
  ];

  const fileInfo = new Map();
  for (const file of files) {
    const src = readText(file) ?? "";
    const clean = stripComments(src);
    const imports = extractImports(src);
    const reexports = extractReexports(src, file, resolveImport);
    const importByLocal = new Map();
    const allDeps = new Set();
    for (const imp of imports) {
      const target = resolveImport(file, imp.spec);
      if (!isTraceableServerFile(target)) continue;
      allDeps.add(target);
      for (const n of imp.names) {
        importByLocal.set(n.local, { file: target, imported: n.imported });
      }
    }
    const directTables = extractDirectTables(clean, byDelegate);
    const isBarrel = reexports.starTargets.length > 0 || reexports.namedTargets.size > 0;
    const definedSymbols = new Set();
    for (const m of clean.matchAll(
      /(?:export\s+)?(?:async\s+)?(?:function|const|let|class|type|interface)\s+([A-Za-z_$]\w*)|\b(?:async\s+)?([A-Za-z_$]\w*)\s*\(/g,
    )) {
      const name = m[1] ?? m[2];
      if (name) definedSymbols.add(name);
    }
    fileInfo.set(file, {
      clean,
      importByLocal,
      allDeps,
      directTables,
      reexports,
      isBarrel,
      definedSymbols,
    });
  }
  return fileInfo;
}

/**
 * Resolve an imported symbol through barrel re-exports (`export * from` / `export { x } from`)
 * to the concrete file that defines it, avoiding fan-out across an entire package barrel.
 */
function resolveSymbolOrigin(file, symbol, fileInfo, seen = new Set()) {
  if (!symbol || symbol === "*" || symbol === "default") return { file, symbol };
  const key = `${file}#${symbol}`;
  if (seen.has(key)) return { file, symbol };
  seen.add(key);
  const info = fileInfo.get(file);
  if (!info) return { file, symbol };

  if (info.definedSymbols.has(symbol)) return { file, symbol };

  const named = info.reexports.namedTargets.get(symbol);
  if (named) return resolveSymbolOrigin(named.file, named.imported, fileInfo, seen);

  for (const starFile of info.reexports.starTargets) {
    const resolved = resolveSymbolOrigin(starFile, symbol, fileInfo, seen);
    if (resolved) return resolved;
  }
  return info.isBarrel ? null : { file, symbol };
}

/**
 * Parse `packages/db/src/bots/bot-repository.ts` (`createRepos`) and `apps/api/src/routes/context.ts`
 * so `repos.<method>` and `ctx.<helper>` resolve to their underlying files/tables.
 */
function parseSharedServerContainers(fileInfo, resolveImport) {
  const reposMethods = new Map(); // method -> { files: Set, tables }
  const repoFiles = ["packages/db/src/bots/bot-repository.ts", "packages/db/src/spaces/groups.ts"];
  for (const file of repoFiles) {
    const info = fileInfo.get(file);
    if (!info) continue;
    for (const dep of info.allDeps) {
      reposMethods.set(`*:${file}`, dep);
    }
  }

  // Parse `context.ts` to map `ctx.<prop>` or imported service builders
  const contextHelpers = new Map(); // prop -> Set<file>
  const ctxSrc = readText(CONTEXT_FILE);
  if (ctxSrc) {
    const ctxClean = stripComments(ctxSrc);
    const ctxImports = new Map();
    for (const imp of extractImports(ctxSrc)) {
      const target = resolveImport(CONTEXT_FILE, imp.spec);
      if (!isTraceableServerFile(target)) continue;
      for (const n of imp.names) ctxImports.set(n.local, target);
    }
    // Match `const foo = createBar(...)`
    for (const m of ctxClean.matchAll(/\bconst\s+(\w+)\s*=\s*(\w+)\s*\(/g)) {
      const target = ctxImports.get(m[2]);
      if (target) {
        if (!contextHelpers.has(m[1])) contextHelpers.set(m[1], new Set());
        contextHelpers.get(m[1]).add(target);
      }
    }
  }
  return { contextHelpers };
}

/**
 * Trace handler files and Prisma tables starting from a handler body snippet inside `routeFile`.
 */
function traceProcedure(routeFile, bodyText, fileInfo, contextHelpers, byDelegate) {
  const handlerFiles = new Set([routeFile]);
  const tables = new Map(extractDirectTables(bodyText, byDelegate));
  const visitedFiles = new Set();
  const queue = [];

  const routeEntry = fileInfo.get(routeFile);
  if (routeEntry) {
    // 1. Check imported identifiers actually referenced inside `bodyText`
    const idents = new Set(bodyText.match(/\b[A-Za-z_$][\w$]*\b/g) ?? []);
    for (const ident of idents) {
      const imp = routeEntry.importByLocal.get(ident);
      if (imp) {
        queue.push({ file: imp.file, symbol: imp.imported, depth: 0 });
      }
      const ctxFiles = contextHelpers.get(ident);
      if (ctxFiles) {
        for (const f of ctxFiles) queue.push({ file: f, symbol: null, depth: 0 });
      }
    }
    // 2. Check `repos.<method>` calls
    for (const m of bodyText.matchAll(/\brepos\.(\w+)/g)) {
      // Trace into bot-repository / packages/db files referenced by context.ts
      queue.push({
        file: "packages/db/src/bots/bot-repository.ts",
        symbol: m[1],
        depth: 0,
      });
    }
  }

  // BFS through imported implementation files (bounded depth for speed & precision)
  while (queue.length > 0) {
    const { file, symbol, depth } = queue.shift();
    if (
      file === ROUTER_FILE ||
      file === CONTEXT_FILE ||
      (file === "apps/api/src/routes/shared.ts" && symbol === null)
    ) {
      continue;
    }
    if (!fileInfo.has(file)) continue;
    const visitKey = `${file}#${symbol ?? "*"}`;
    if (visitedFiles.has(visitKey)) continue;
    visitedFiles.add(visitKey);

    const resolved = symbol ? resolveSymbolOrigin(file, symbol, fileInfo) : { file, symbol };
    if (!resolved) continue;
    const targetFile = resolved.file;
    const targetSymbol = resolved.symbol;
    const info = fileInfo.get(targetFile);
    if (!info) continue;
    if (targetFile.startsWith("apps/api/src/")) handlerFiles.add(targetFile);

    // If we know the specific function/class symbol, extract its slice for tight table & dep tracing
    let scopeText = info.clean;
    if (targetSymbol && targetSymbol !== "*" && targetSymbol !== "default") {
      const escaped = targetSymbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const symRe = new RegExp(
        `(?:export\\s+)?(?:async\\s+)?(?:function|const|class)\\s+${escaped}\\b|\\b(?:async\\s+)?${escaped}\\s*(?::\\s*(?:async\\s+)?\\(|\\()`,
      );
      const symMatch = symRe.exec(info.clean);
      if (symMatch) {
        const braceIdx = info.clean.indexOf("{", symMatch.index);
        if (braceIdx !== -1 && braceIdx - symMatch.index < 300) {
          const endIdx = findBalancedEnd(info.clean, braceIdx);
          if (endIdx !== -1) {
            scopeText = info.clean.slice(symMatch.index, endIdx + 1);
          }
        }
      }
    }

    for (const [model, t] of extractDirectTables(scopeText, byDelegate)) {
      tables.set(model, t);
    }

    if (depth < 3) {
      if (scopeText !== info.clean || info.isBarrel) {
        const subIdents = new Set(scopeText.match(/\b[A-Za-z_$][\w$]*\b/g) ?? []);
        for (const ident of subIdents) {
          const imp = info.importByLocal.get(ident);
          if (imp) queue.push({ file: imp.file, symbol: imp.imported, depth: depth + 1 });
        }
      } else {
        for (const dep of info.allDeps) {
          queue.push({ file: dep, symbol: null, depth: depth + 1 });
        }
      }
    }
  }

  return {
    handlerFiles: [...handlerFiles].sort(),
    tables: [...tables.values()].sort((a, b) => a.table.localeCompare(b.table)),
  };
}

/**
 * Derive server router/handler files and DB tables per RPC procedure from `apps/api/src/`.
 * Returns `Map<rpcPath, { routerFile, handlerFiles, tables }>`.
 */
export function loadServerHandlers(resolveImport, contracts) {
  const { byDelegate } = loadPrismaModels();
  const fileInfo = buildServerFileGraph(resolveImport, byDelegate);
  const { contextHelpers } = parseSharedServerContainers(fileInfo, resolveImport);

  // Collect all API route files reachable from router.ts (plus any under apps/api/src)
  const apiFiles = listFiles("apps/api/src", (f) => !f.includes(".test.") && !f.includes(".spec."));
  const rpcToServer = new Map();

  const handlerRe =
    /\b(?:ctx\.)?(?:authed|os|callsEnabled|calendarEnabled|mailEnabled)\.([A-Za-z0-9_.]+)\.handler\s*\(/g;

  for (const file of apiFiles) {
    const src = readText(file);
    if (!src) continue;
    const clean = stripComments(src);
    for (const match of clean.matchAll(handlerRe)) {
      const rpcPath = match[1].split(".").join("/");
      if (!contracts.has(rpcPath)) continue;
      const openParen = match.index + match[0].length - 1;
      const closeParen = findBalancedEnd(clean, openParen);
      const bodyText =
        closeParen !== -1
          ? clean.slice(openParen, closeParen + 1)
          : clean.slice(openParen, openParen + 1500);
      const traced = traceProcedure(file, bodyText, fileInfo, contextHelpers, byDelegate);
      rpcToServer.set(rpcPath, {
        routerFile: ROUTER_FILE,
        handlerFiles: traced.handlerFiles,
        tables: traced.tables,
      });
    }
  }

  return { rpcToServer, byDelegate, fileInfo };
}
