import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const fileCache = new Map();

export function readText(relPath) {
  const normalized = toPosix(relPath);
  if (fileCache.has(normalized)) return fileCache.get(normalized);
  const abs = path.join(REPO_ROOT, normalized);
  if (!existsSync(abs)) {
    fileCache.set(normalized, null);
    return null;
  }
  const text = readFileSync(abs, "utf8");
  fileCache.set(normalized, text);
  return text;
}

export function fileExists(relPath) {
  const normalized = toPosix(relPath);
  if (fileCache.has(normalized)) return fileCache.get(normalized) !== null;
  return existsSync(path.join(REPO_ROOT, normalized));
}

export function toPosix(p) {
  return p.split(path.sep).join("/");
}

/** Fold Vietnamese diacritics and đ/Đ for accent-insensitive search. */
export function foldText(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .trim();
}

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".turbo",
  ".expo",
  "android",
  "ios",
  "generated",
  "out",
  ".next",
]);

const CODE_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

/** Walk a repo-relative directory and return all code files matching `predicate`. */
export function listFiles(relDir, predicate = () => true) {
  const results = [];
  const absDir = path.join(REPO_ROOT, relDir);
  if (!existsSync(absDir)) return results;
  function walk(dir, prefix) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) {
          walk(path.join(dir, entry.name), `${prefix}/${entry.name}`);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name);
      if (!CODE_EXTS.has(ext)) continue;
      const rel = `${prefix}/${entry.name}`;
      if (predicate(rel)) results.push(rel);
    }
  }
  walk(absDir, toPosix(relDir).replace(/\/$/, ""));
  return results.sort();
}

/** Build workspace package export resolver from apps/* and packages/*. */
export function buildWorkspaceResolver() {
  const packageMap = new Map();
  for (const group of ["packages", "apps"]) {
    const groupDir = path.join(REPO_ROOT, group);
    if (!existsSync(groupDir)) continue;
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const pkgRel = `${group}/${entry.name}`;
      const pkgJsonPath = path.join(REPO_ROOT, pkgRel, "package.json");
      if (!existsSync(pkgJsonPath)) continue;
      try {
        const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
        if (!pkg.name) continue;
        packageMap.set(pkg.name, { dir: pkgRel, exports: pkg.exports ?? {}, main: pkg.main });
      } catch {
        // Ignore malformed package.json
      }
    }
  }

  function resolveFileCandidate(baseRel) {
    const clean = toPosix(baseRel).replace(/\/$/, "");
    if (fileExists(clean) && isFile(clean)) return clean;
    const stripped = clean.replace(/\.(js|jsx|mjs|cjs)$/, "");
    for (const ext of [".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs", ".cjs"]) {
      const candidate = `${stripped}${ext}`;
      if (fileExists(candidate) && isFile(candidate)) return candidate;
    }
    for (const ext of [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]) {
      const candidate = `${stripped}/index${ext}`;
      if (fileExists(candidate) && isFile(candidate)) return candidate;
    }
    return null;
  }

  function isFile(relPath) {
    try {
      return statSync(path.join(REPO_ROOT, relPath)).isFile();
    } catch {
      return false;
    }
  }

  function resolveExportTarget(target) {
    if (typeof target === "string") return target;
    if (target && typeof target === "object") {
      return target.development ?? target.types ?? target.default ?? target.import ?? null;
    }
    return null;
  }

  return function resolveImport(fromFile, spec) {
    if (!spec) return null;
    if (spec.startsWith(".")) {
      const baseDir = path.posix.dirname(toPosix(fromFile));
      const joined = path.posix.normalize(path.posix.join(baseDir, spec));
      return resolveFileCandidate(joined);
    }
    if (spec.startsWith("@rakazo/")) {
      const parts = spec.split("/");
      const pkgName = `${parts[0]}/${parts[1]}`;
      const pkg = packageMap.get(pkgName);
      if (!pkg) return null;
      const subpath = parts.length > 2 ? `./${parts.slice(2).join("/")}` : ".";
      const exp = pkg.exports?.[subpath];
      const target = resolveExportTarget(exp);
      if (target) {
        return resolveFileCandidate(path.posix.join(pkg.dir, target));
      }
      if (subpath === "." && pkg.main) {
        return resolveFileCandidate(path.posix.join(pkg.dir, pkg.main));
      }
      if (subpath !== ".") {
        return resolveFileCandidate(path.posix.join(pkg.dir, "src", subpath.slice(2)));
      }
    }
    return null;
  };
}

/**
 * Strip comments while preserving string and template literal contents (and line count/structure
 * isn't needed for brace/import scans). Returns code with comments replaced by spaces.
 */
export function stripComments(source) {
  let out = "";
  let i = 0;
  const len = source.length;
  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      while (i < len && source[i] !== "\n") {
        out += " ";
        i++;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < len && !(source[i] === "*" && source[i + 1] === "/")) {
        out += source[i] === "\n" ? "\n" : " ";
        i++;
      }
      if (i < len) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      out += ch;
      i++;
      while (i < len) {
        const c = source[i];
        out += c;
        i++;
        if (c === "\\" && i < len) {
          out += source[i];
          i++;
          continue;
        }
        if (c === quote) break;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/** Extract static, re-export, dynamic import(), and require() specifiers + imported names. */
export function extractImports(source) {
  const clean = stripComments(source);
  const imports = [];

  // Static import / export ... from "spec" (skip type-only imports/exports; bounded so `export function` never backtracks)
  const staticRe =
    /(?:^|\n)[ \t]*(?:import|export)[ \t]+(type[ \t]+)?([^\n;]*(?:\n[^\n;]*){0,30}?)[ \t]+from[ \t]+["']([^"']+)["']/g;
  for (const match of clean.matchAll(staticRe)) {
    if (match[1]) continue; // skip `import type` / `export type`
    const clause = match[2].trim();
    if (/\b(?:function|class|interface|const|let|var)\b/.test(clause)) continue;
    const spec = match[3];
    const names = [];
    const brace = /\{([^}]*)\}/.exec(clause);
    if (brace) {
      for (const item of brace[1].split(",")) {
        const trimmed = item.trim();
        if (/^type\s+/.test(trimmed)) continue; // skip inline `type Foo`
        const parts = trimmed.split(/\s+as\s+/);
        const local = (parts[1] ?? parts[0]).trim();
        const imported = parts[0].trim();
        if (local) names.push({ imported, local });
      }
    }
    const withoutBrace = clause
      .replace(/\{[^}]*\}/, "")
      .replace(/,/g, " ")
      .trim();
    if (withoutBrace && !withoutBrace.startsWith("*")) {
      const def = withoutBrace.split(/\s+/)[0];
      if (def) names.push({ imported: "default", local: def });
    } else if (withoutBrace.startsWith("*")) {
      const ns = /\*\s+as\s+(\w+)/.exec(withoutBrace);
      if (ns) names.push({ imported: "*", local: ns[1] });
    }
    if (names.length > 0) imports.push({ spec, names, kind: "static" });
  }

  // Side-effect import "spec"
  const sideEffectRe = /(?:^|\n)[ \t]*import[ \t]+["']([^"']+)["']/g;
  for (const match of clean.matchAll(sideEffectRe)) {
    imports.push({ spec: match[1], names: [], kind: "side-effect" });
  }

  // Dynamic import("spec")
  const dynRe = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const match of clean.matchAll(dynRe)) {
    imports.push({ spec: match[1], names: [], kind: "dynamic" });
  }

  // CommonJS require("spec")
  const reqRe = /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const match of clean.matchAll(reqRe)) {
    imports.push({ spec: match[1], names: [], kind: "require" });
  }

  return imports;
}

/** Extract `export * from "..."` and `export { a, b } from "..."` for barrel resolution. */
export function extractReexports(source, file, resolveImport) {
  const clean = stripComments(source);
  const starTargets = [];
  const namedTargets = new Map(); // exportedName -> { file, imported }

  const re =
    /(?:^|\n)[ \t]*export[ \t]+(?:type[ \t]+)?(\*|\{[^}]*\})[ \t]+from[ \t]+["']([^"']+)["']/g;
  for (const m of clean.matchAll(re)) {
    const target = resolveImport(file, m[2]);
    if (!target) continue;
    if (m[1] === "*") {
      starTargets.push(target);
    } else {
      for (const item of m[1].slice(1, -1).split(",")) {
        const parts = item
          .replace(/^type\s+/, "")
          .trim()
          .split(/\s+as\s+/);
        const orig = parts[0].trim();
        const exported = (parts[1] ?? parts[0]).trim();
        if (exported) namedTargets.set(exported, { file: target, imported: orig });
      }
    }
  }
  return { starTargets, namedTargets };
}

/** Find matching closing delimiter starting at `openIndex` (where source[openIndex] is `(` or `{`). */
export function findBalancedEnd(source, openIndex) {
  const openCh = source[openIndex];
  const closeCh = openCh === "(" ? ")" : openCh === "{" ? "}" : openCh === "[" ? "]" : "";
  if (!closeCh) return -1;
  let depth = 0;
  const len = source.length;
  for (let i = openIndex; i < len; i++) {
    const ch = source[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      i++;
      while (i < len) {
        if (source[i] === "\\" && i + 1 < len) {
          i += 2;
          continue;
        }
        if (source[i] === quote) break;
        i++;
      }
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      while (i < len && source[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i += 2;
      while (i < len && !(source[i] === "*" && source[i + 1] === "/")) i++;
      i++;
      continue;
    }
    if (ch === openCh) depth++;
    else if (ch === closeCh) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function isTestFile(relPath) {
  return /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/.test(relPath);
}
