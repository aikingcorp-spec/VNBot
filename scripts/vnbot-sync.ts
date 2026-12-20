// Run from the repository root. Default is read-only. Use --from refs/upstream/tags/v0.35.0
// to reuse translations, --write to apply reviewed rules, or --check for regression checks.
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  applyTranslations,
  findMismatches,
  listGaps,
  translationsOf,
} from "../.agents/skills/translate/catalog-gaps.ts";
import { catalogBrandLeaks } from "./vnbot-audit.ts";

const git = (...args: string[]) =>
  execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });

function matchingFiles(...args: string[]) {
  try {
    return git("grep", "-Ilz", ...args)
      .split("\0")
      .filter(Boolean);
  } catch (error) {
    if (error instanceof Error && "status" in error && error.status === 1) return [];
    throw error;
  }
}

// Never translate a hostname, path, package, placeholder, protocol value or attribution.
function displayName(text: string) {
  if (/Apache|copyright|license|AGPL|SPDX|upstream/i.test(text)) return text;
  return text.replace(/(?<![\w@./:{#-])Rakazo(?![\w/}@-]|\.\w)/g, "VNBot");
}

// Only the visible fields in these assets are owned by VNBot. No changes to scripts,
// component props, old links, legal documents, or system and application identifiers.
export function brandLabels(file: string, input: string) {
  if (/^apps\/www\/public\/graphics\/(architecture|setup-steps)\.svg$/.test(file))
    return input.replace(/<(text|title)\b[^>]*>([^<]*)<\/\1>/g, (element, _tag, label) =>
      element.replace(`>${label}<`, () => `>${displayName(label)}<`),
    );
  if (/^apps\/www\/src\/components\/(VsCard|AlternativeCompare)\.astro$/.test(file))
    return input.replace(/>(Rakazo(?: compared with )?)(?=[<{])/g, displayName);
  if (
    /^apps\/www\/src\/(components\/(ArchitectureDiagram|SetupSteps)|pages\/pricing)\.astro$/.test(
      file,
    )
  )
    return input.replace(
      /^(\s*(?:alt|caption|title|description)=")([^"{}]+)"/gm,
      (_all, start, label) => `${start}${displayName(label)}"`,
    );
  return input;
}

// A translated brand may lag a renamed source. Only correct simple pairs where
// the source explicitly names VNBot. Leave ambiguous and multiline cases for review.
export function brandCatalog(input: string) {
  return input.replace(
    /^(msgid "[^\r\n]*\bVNBot\b[^\r\n]*"\r?\nmsgstr )("[^\r\n]*")(?!\r?\n")(?=\r?$)/gm,
    (pair, prefix, value) =>
      /https?:|@|Apache|licen[cs]e|copyright|AGPL|SPDX|upstream/i.test(pair)
        ? pair
        : prefix + displayName(value),
  );
}

export function fillCatalog(input: string, upstream: string) {
  const translations = translationsOf(upstream.replaceAll("\r\n", "\n"));
  const normalized = input.replaceAll("\r\n", "\n");
  const updates: Record<string, string> = Object.create(null);
  for (const gap of listGaps(normalized)) {
    if (gap.key.startsWith("explicit-id:")) continue;
    const original = gap.msgid.replace(/\bVNBot\b/g, "Rakazo");
    if (displayName(original) !== gap.msgid) continue;
    const key = gap.msgctxt ? `${gap.msgctxt}\u0004${original}` : original;
    if (!Object.hasOwn(translations, key)) continue;
    const value = displayName(translations[key]!);
    if (!value.trim() || /rakazo|https?:\/\/|[\w.-]+@[\w.-]+/i.test(value)) continue;
    const example = `msgid ${JSON.stringify(gap.msgid)}\nmsgstr ${JSON.stringify(value)}`;
    if (!findMismatches(example).length) updates[gap.key] = value;
  }
  const { po, filled } = applyTranslations(normalized, updates);
  return {
    filled,
    po: !filled ? input : input.includes("\r\n") ? po.replaceAll("\n", "\r\n") : po,
  };
}

function read(file: string) {
  const full = resolve(file);
  if (realpathSync(full) !== full || !lstatSync(full).isFile()) throw new Error("Unsafe path");
  return readFileSync(full, "utf8");
}

function main() {
  const { values } = parseArgs({
    options: { from: { type: "string" }, write: { type: "boolean" }, check: { type: "boolean" } },
  });
  if (values.check && values.write) throw new Error("Conflicting modes");
  if (git("rev-parse", "--show-prefix").trim()) throw new Error("Run at repository root");
  const from = values.from;
  if (from !== undefined && !/^(?:refs\/upstream\/tags\/v\d+\.\d+\.\d+|[0-9a-f]{40})$/.test(from))
    throw new Error("Expected a stable tag or full commit");
  const commit = from && git("rev-parse", "--verify", `${from}^{commit}`).trim();
  const files = git("ls-files", "-z").split("\0").filter(Boolean);
  const upstream = new Set(
    commit
      ? git("ls-tree", "-r", "-z", "--name-only", commit, "packages/i18n/locales").split("\0")
      : [],
  );
  if (commit && !upstream.has("packages/i18n/locales/en/messages.po"))
    throw new Error("Missing upstream catalogs");
  const plan = new Map<string, { before: string; after: string }>();
  const catalogs = [];
  for (const file of files) {
    const locale = /^packages\/i18n\/locales\/([^/]+)\/messages\.po$/.exec(file)?.[1];
    if (!locale && !/^apps\/www\/(src\/.+\.astro|public\/graphics\/.+\.svg)$/.test(file)) continue;
    const before = read(file);
    let after = before;
    if (locale) {
      const source =
        commit && upstream.has(file) && locale !== "en" ? git("show", `${commit}:${file}`) : "";
      const result = source ? fillCatalog(before, source) : { po: before, filled: 0 };
      after = brandCatalog(result.po);
      catalogs.push({
        locale,
        filled: result.filled,
        empty: listGaps(after).length,
        brandLeaks: catalogBrandLeaks(after).length,
      });
    } else after = brandLabels(file, before);
    if (before !== after) plan.set(file, { before, after });
  }
  if (!catalogs.length) throw new Error("No catalogs");
  if (values.write && plan.size) {
    // Check every target before the first write. Refuse staged or unstaged user edits.
    if (git("status", "--porcelain", "--", ...plan.keys())) throw new Error("Dirty targets");
    for (const [file, item] of plan)
      if (read(file) !== item.before) throw new Error("Changed input");
    for (const [file, item] of plan) writeFileSync(file, item.after);
  }
  const matches = matchingFiles("-i", "-e", "rakazo", "--");
  const review = matchingFiles(
    "-w",
    "-e",
    "Rakazo",
    "--",
    "apps/www/src",
    "apps/www/public/graphics",
  );
  console.log(
    JSON.stringify(
      {
        head: git("rev-parse", "HEAD").trim(),
        upstream: commit,
        tracked: files.length,
        names: files.filter((file) => /rakazo/i.test(file)),
        textFilesWithReferences: matches.length,
        websiteReview: review,
        write: !!values.write,
        changes: [...plan.keys()],
        catalogs,
      },
      null,
      2,
    ),
  );
  if (values.check && (plan.size || catalogs.some((entry) => entry.brandLeaks)))
    process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch {
    console.error(
      "VNBot sync failed. Check the repository root, upstream ref and clean target paths.",
    );
    process.exitCode = 2;
  }
}
