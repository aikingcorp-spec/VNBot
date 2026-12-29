#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createClientResolver } from "./code-map/clients.mjs";
import { loadContracts } from "./code-map/contracts.mjs";
import { renderCodeMapHtml } from "./code-map/render-html.mjs";
import { loadServerHandlers } from "./code-map/server.mjs";
import { buildWorkspaceResolver, foldText, REPO_ROOT } from "./code-map/shared.mjs";
import { getCodeMapFeatures } from "./feature-map/code-map-features.mjs";

const DEFAULT_OUT_DIR = "reports/code-map";

/** Precompute contract, server, and client resolution graphs once. */
export function createCodeMapContext() {
  const resolveImport = buildWorkspaceResolver();
  const contracts = loadContracts(resolveImport);
  const { rpcToServer } = loadServerHandlers(resolveImport, contracts);
  const clientResolver = createClientResolver(resolveImport, contracts);
  return { contracts, rpcToServer, clientResolver };
}

/** Build the complete derived code map across web, mobile, desktop, RPCs, server, DB, and tests. */
export function buildCodeMap(rawFeatures = getCodeMapFeatures(), context = createCodeMapContext()) {
  const { contracts, rpcToServer, clientResolver } = context;

  const features = [];
  const errors = [];
  const seenIds = new Set();
  const usedRpcs = new Set();
  const usedTables = new Set();
  const usedTests = new Set();

  for (const feature of rawFeatures) {
    if (seenIds.has(feature.id)) {
      errors.push(`Duplicate feature id: ${feature.id}`);
      continue;
    }
    seenIds.add(feature.id);

    if (!feature.keywords || feature.keywords.length === 0) {
      errors.push(`${feature.id}: missing Vietnamese/English search keywords`);
    }

    const placeCount =
      (feature.web?.length ?? 0) +
      (feature.mobile?.length ?? 0) +
      (feature.desktop?.length ?? 0);
    if (placeCount === 0) {
      errors.push(`${feature.id}: defines no web, mobile, or desktop places`);
    }

    const resolved = clientResolver.resolveFeature(feature, rpcToServer);
    if (resolved.unresolved.length > 0) {
      errors.push(`${feature.id}: unresolved places: ${resolved.unresolved.join(", ")}`);
    }
    if (resolved.screens.length === 0) {
      errors.push(`${feature.id}: resolved to 0 screen files`);
    }

    const tables = resolved.tables.map((t) =>
      t.table === t.model ? t.table : `${t.table} (${t.model})`,
    );
    for (const r of resolved.rpcs) usedRpcs.add(r);
    for (const t of tables) usedTables.add(t);
    for (const tf of resolved.tests) usedTests.add(tf);

    features.push({
      id: feature.id,
      area: feature.area,
      name: feature.name,
      keywords: feature.keywords,
      places: {
        web: feature.web,
        mobile: feature.mobile,
        desktop: feature.desktop,
      },
      screens: resolved.screens,
      components: resolved.components,
      rpcs: resolved.rpcs,
      serverHandlers: resolved.serverHandlers,
      tables,
      tests: resolved.tests,
    });
  }

  return {
    data: {
      generatedAt: new Date().toISOString(),
      stats: {
        features: features.length,
        contracts: contracts.size,
        rpcs: usedRpcs.size,
        tables: usedTables.size,
        tests: usedTests.size,
      },
      features,
    },
    errors,
  };
}

/** Rank and return matching features for `--find "<query>"`, best first. */
export function findFeatures(features, query) {
  const foldedQuery = foldText(query);
  if (!foldedQuery) return [];
  const tokens = foldedQuery.split(/\s+/).filter(Boolean);

  const scored = [];
  for (const f of features) {
    const idFold = foldText(f.id);
    const nameFold = foldText(f.name);
    const areaFold = foldText(f.area);
    const kwFolded = f.keywords.map(foldText);
    const placesFold = foldText(
      [...f.places.web, ...f.places.mobile, ...f.places.desktop].join(" "),
    );
    const filesFold = foldText(
      [...f.screens, ...f.components, ...f.rpcs, ...f.serverHandlers, ...f.tables].join(" "),
    );

    const fullHaystack = [idFold, nameFold, areaFold, ...kwFolded, placesFold, filesFold].join(" ");
    if (!tokens.every((tok) => fullHaystack.includes(tok))) continue;

    let score = 0;
    if (idFold === foldedQuery) score += 1000;
    else if (idFold.includes(foldedQuery)) score += 300;

    for (const kw of kwFolded) {
      if (kw === foldedQuery) score += 600;
      else if (kw.startsWith(foldedQuery)) score += 260;
      else if (kw.includes(foldedQuery)) score += 180;
    }

    if (nameFold === foldedQuery) score += 450;
    else if (nameFold.includes(foldedQuery)) score += 160;

    for (const tok of tokens) {
      if (kwFolded.some((kw) => kw === tok)) score += 140;
      else if (kwFolded.some((kw) => kw.includes(tok))) score += 70;
      if (nameFold.includes(tok)) score += 50;
      if (placesFold.includes(tok)) score += 40;
      if (filesFold.includes(tok)) score += 20;
    }

    scored.push({ feature: f, score });
  }

  scored.sort((a, b) => b.score - a.score || a.feature.id.localeCompare(b.feature.id));
  return scored.map((entry) => entry.feature);
}

/** Format `--find` output strictly under 40 lines, best match first. */
export function formatFindOutput(matches, query) {
  if (matches.length === 0) {
    return `No feature matched "${query}".`;
  }
  const best = matches[0];
  const lines = [];
  lines.push(`${best.id} — ${best.name} [${best.area}]`);
  const places = [
    best.places.web.length ? `web: ${best.places.web.join(", ")}` : "",
    best.places.mobile.length ? `mobile: ${best.places.mobile.join(", ")}` : "",
    best.places.desktop.length ? `desktop: ${best.places.desktop.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" | ");
  if (places) lines.push(`Places: ${places}`);

  function pushSection(label, items, maxItems) {
    if (!items || items.length === 0) return;
    lines.push(`${label} (${items.length}):`);
    for (const item of items.slice(0, maxItems)) {
      lines.push(`  ${item}`);
    }
    if (items.length > maxItems) {
      lines.push(`  ... +${items.length - maxItems} more`);
    }
  }

  pushSection("Screens", best.screens, 5);
  pushSection("Components", best.components, 6);
  if (best.rpcs.length > 0) {
    const shown = best.rpcs.slice(0, 8).join(", ");
    const extra = best.rpcs.length > 8 ? ` (+${best.rpcs.length - 8} more)` : "";
    lines.push(`RPCs (${best.rpcs.length}): ${shown}${extra}`);
  }
  pushSection("Server", best.serverHandlers, 5);
  if (best.tables.length > 0) {
    const shown = best.tables.slice(0, 8).join(", ");
    const extra = best.tables.length > 8 ? ` (+${best.tables.length - 8} more)` : "";
    lines.push(`Tables (${best.tables.length}): ${shown}${extra}`);
  }
  pushSection("Tests", best.tests, 5);

  if (matches.length > 1) {
    const others = matches
      .slice(1, 5)
      .map((m) => m.id)
      .join(", ");
    lines.push(`Also matched: ${others}`);
  }

  return lines.slice(0, 39).join("\n");
}

export function writeCodeMapOutputs(data, outDir = DEFAULT_OUT_DIR) {
  const absOut = path.resolve(REPO_ROOT, outDir);
  mkdirSync(absOut, { recursive: true });
  const jsonPath = path.join(absOut, "code-map.json");
  const htmlPath = path.join(absOut, "index.html");
  writeFileSync(jsonPath, JSON.stringify(data));
  writeFileSync(htmlPath, renderCodeMapHtml(data));
  return { jsonPath, htmlPath };
}

function main() {
  const start = Date.now();
  const { values } = parseArgs({
    options: {
      find: { type: "string", short: "f" },
      out: { type: "string" },
      json: { type: "boolean" },
      check: { type: "boolean" },
    },
  });

  const { data, errors } = buildCodeMap();

  if (values.check && errors.length > 0) {
    process.stderr.write(`Code map errors:\n${errors.join("\n")}\n`);
    process.exitCode = 1;
    return;
  }

  if (values.find !== undefined) {
    const matches = findFeatures(data.features, values.find);
    process.stdout.write(`${formatFindOutput(matches, values.find)}\n`);
    return;
  }

  const outDir = values.out ?? DEFAULT_OUT_DIR;
  const { jsonPath, htmlPath } = writeCodeMapOutputs(data, outDir);

  if (values.json) {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    return;
  }

  const ms = Date.now() - start;
  process.stdout.write(
    `Code map written in ${ms}ms (${data.stats.features} features, ${data.stats.rpcs} RPCs, ${data.stats.tables} tables, ${data.stats.tests} tests)\n` +
      `  JSON: ${path.relative(REPO_ROOT, jsonPath)}\n` +
      `  Page: ${path.relative(REPO_ROOT, htmlPath)}\n`,
  );
  if (errors.length > 0) {
    process.stderr.write(`Warnings (${errors.length}):\n${errors.join("\n")}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
