import { extractImports, findBalancedEnd, readText, stripComments } from "./shared.mjs";

const APP_CONTRACT_FILE = "packages/contracts/src/rpc/app-contract.ts";

/**
 * Parse object literal `{ ... }` starting at `openBrace` and return `{ entries, spreads }`.
 * `entries` is array of `{ key, valueText, nestedStart }`.
 */
function parseObjectLiteral(clean, openBrace) {
  const closeBrace = findBalancedEnd(clean, openBrace);
  if (closeBrace === -1) return { entries: [], spreads: [] };
  const entries = [];
  const spreads = [];
  let i = openBrace + 1;

  while (i < closeBrace) {
    while (i < closeBrace && /[\s,]/.test(clean[i])) i++;
    if (i >= closeBrace) break;

    if (clean.slice(i, i + 3) === "...") {
      i += 3;
      const identMatch = /^([A-Za-z_$][\w$]*)/.exec(clean.slice(i, closeBrace));
      if (identMatch) {
        spreads.push(identMatch[1]);
        i += identMatch[1].length;
      }
      while (i < closeBrace && clean[i] !== ",") i++;
      continue;
    }

    let key = null;
    if (clean[i] === '"' || clean[i] === "'") {
      const q = clean[i];
      const endQ = clean.indexOf(q, i + 1);
      if (endQ !== -1 && endQ < closeBrace) {
        key = clean.slice(i + 1, endQ);
        i = endQ + 1;
      }
    } else {
      const keyMatch = /^([A-Za-z_$][\w$]*)/.exec(clean.slice(i, closeBrace));
      if (keyMatch) {
        key = keyMatch[1];
        i += key.length;
      }
    }
    if (!key) {
      i++;
      continue;
    }

    while (i < closeBrace && /\s/.test(clean[i])) i++;
    if (clean[i] !== ":") {
      // Shorthand property `foo,` -> value is `foo`
      entries.push({ key, valueText: key, nestedStart: -1 });
      while (i < closeBrace && clean[i] !== ",") i++;
      continue;
    }
    i++; // skip ':'
    while (i < closeBrace && /\s/.test(clean[i])) i++;

    const valStart = i;
    let nestedStart = -1;
    if (clean[i] === "{") nestedStart = i;

    while (i < closeBrace) {
      const ch = clean[i];
      if (ch === "(" || ch === "{" || ch === "[") {
        const end = findBalancedEnd(clean, i);
        if (end === -1) break;
        i = end + 1;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === "`") {
        const q = ch;
        i++;
        while (i < closeBrace) {
          if (clean[i] === "\\" && i + 1 < closeBrace) {
            i += 2;
            continue;
          }
          if (clean[i] === q) {
            i++;
            break;
          }
          i++;
        }
        continue;
      }
      if (ch === ",") break;
      i++;
    }
    const valueText = clean.slice(valStart, i).trim();
    entries.push({ key, valueText, nestedStart });
  }

  return { entries, spreads };
}

function findExportedObjectBrace(clean, varName) {
  const escaped = varName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:export\\s+)?const\\s+${escaped}(?:\\s*:[^=]+)?\\s*=\\s*\\{`);
  const match = re.exec(clean);
  if (!match) return -1;
  return match.index + match[0].length - 1;
}

/**
 * Derive all oRPC procedures from `packages/contracts/src/rpc/app-contract.ts`
 * and its imported contract modules.
 * Returns `Map<rpcPath, { path, contractFile }>`.
 */
export function loadContracts(resolveImport) {
  const procedures = new Map();
  const parsedExports = new Map(); // `${file}#${name}` -> tree

  function readContractObject(file, varName, visited = new Set()) {
    const cacheKey = `${file}#${varName}`;
    if (parsedExports.has(cacheKey)) return parsedExports.get(cacheKey);
    if (visited.has(cacheKey)) return [];
    visited.add(cacheKey);

    const source = readText(file);
    if (!source) return [];
    const clean = stripComments(source);
    const openBrace = findExportedObjectBrace(clean, varName);
    if (openBrace === -1) return [];

    const imports = extractImports(source);
    const localToSource = new Map();
    for (const imp of imports) {
      const targetFile = resolveImport(file, imp.spec);
      if (!targetFile) continue;
      for (const n of imp.names) {
        localToSource.set(n.local, { file: targetFile, name: n.imported });
      }
    }

    const found = [];

    function walkObject(braceIdx, prefix) {
      const { entries, spreads } = parseObjectLiteral(clean, braceIdx);
      for (const spreadIdent of spreads) {
        const ref = localToSource.get(spreadIdent);
        const sub = ref
          ? readContractObject(ref.file, ref.name, visited)
          : readContractObject(file, spreadIdent, visited);
        for (const item of sub) {
          found.push({
            path: prefix ? `${prefix}/${item.path}` : item.path,
            contractFile: item.contractFile,
          });
        }
      }
      for (const entry of entries) {
        const nextPrefix = prefix ? `${prefix}/${entry.key}` : entry.key;
        if (entry.nestedStart !== -1) {
          walkObject(entry.nestedStart, nextPrefix);
          continue;
        }
        // Check if value references another contract object (local or imported)
        const identMatch = /^([A-Za-z_$][\w$]*)$/.exec(entry.valueText);
        if (identMatch) {
          const ref = localToSource.get(identMatch[1]);
          const sub = ref
            ? readContractObject(ref.file, ref.name, visited)
            : readContractObject(file, identMatch[1], visited);
          if (sub.length > 0) {
            for (const item of sub) {
              found.push({
                path: `${nextPrefix}/${item.path}`,
                contractFile: item.contractFile,
              });
            }
            continue;
          }
        }
        // Otherwise it's a leaf procedure (`oc.input(...)...`, `oc.output(...)`, etc.)
        if (/\boc\b|\.\s*(?:input|output)\s*\(/.test(entry.valueText)) {
          found.push({ path: nextPrefix, contractFile: file });
        }
      }
    }

    walkObject(openBrace, "");
    parsedExports.set(cacheKey, found);
    return found;
  }

  for (const item of readContractObject(APP_CONTRACT_FILE, "appContract")) {
    procedures.set(item.path, item);
  }
  return procedures;
}
