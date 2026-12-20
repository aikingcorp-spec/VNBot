import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { translationsOf } from "../.agents/skills/translate/catalog-gaps.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const OLD = path.resolve(ROOT, "../VNBot-0310-V2");
const containsOldBrand = (text: string) => /rakazo/i.test(text.replace(/\brakazo-shared\b/g, ""));
const REMOVED_BY_S00 = new Map([
  ["apps/web/src/pages/Pairing.tsx", "S00 removes P2P pairing."],
  ["apps/web/src/components/ApprovalRulePreview.tsx", "S00 removes approval rule preview."],
  ["apps/web/src/components/TaskContinuitySettings.tsx", "S00 removes Task Continuity."],
  ["apps/web/src/components/WebhookDelegations.tsx", "S00 removes Webhook Delegation."],
]);

export function catalogBrandLeaks(po: string): string[] {
  // The source text is the displayed fallback for an untranslated entry.
  const translated = translationsOf(po);
  return po.split(/\r?\n\r?\n/).flatMap((block) => {
    if (/^#~/m.test(block)) return [];
    const field = /^msgid (".*"(?:\r?\n".*")*)/m.exec(block);
    if (!field) return [];
    const id = field[1]!
      .split(/\r?\n/)
      .map((line) => JSON.parse(line))
      .join("");
    if (!id) return [];
    const context = /^msgctxt (".*")/m.exec(block);
    const key = `${block.includes("#. js-lingui-explicit-id") ? "explicit-id:" : ""}${context ? `${JSON.parse(context[1]!)}\u0004` : ""}${id}`;
    return containsOldBrand(translated[key] ?? id) ? [key] : [];
  });
}

export function htmlBrandLeaks(html: string): string[] {
  const content = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  const labels = [
    ...content.matchAll(/\b(?:title|alt|aria-label|placeholder)\s*=\s*(["'])(.*?)\1/gi),
  ].map((match) => match[2]!);
  const text = content.replace(/<[^>]*>/g, " ");
  return [...labels, text].filter(containsOldBrand);
}

async function files(root: string, relative = ""): Promise<string[]> {
  const result: string[] = [];
  for (const entry of await readdir(path.join(root, relative), { withFileTypes: true })) {
    const key = path.join(relative, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Refusing linked audit input: ${key}`);
    if (entry.isDirectory()) result.push(...(await files(root, key)));
    else if (entry.isFile()) result.push(key);
  }
  return result.sort();
}

export async function screenInventory(old: string, current: string) {
  const roots = ["apps/web/src/pages", "apps/web/src/components", "apps/desktop/src"];
  const rows: Array<
    | { file: string; state: "identical-source" | "changed-source" | "missing" }
    | { file: string; state: "removed-by-S00"; reason: string }
  > = [];
  for (const root of roots) {
    const all = await files(path.join(old, root));
    for (const file of all) {
      if (file.includes(".test.") || file.includes(".spec.")) continue;
      if (root.endsWith("desktop/src") ? !/\.(html|css)$/.test(file) : !file.endsWith(".tsx"))
        continue;
      const key = path.join(root, file);
      const source = await readFile(path.join(old, key));
      let target: Buffer;
      try {
        target = await readFile(path.join(current, key));
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
        const reason = REMOVED_BY_S00.get(key.split(path.sep).join("/"));
        rows.push(
          reason ? { file: key, state: "removed-by-S00", reason } : { file: key, state: "missing" },
        );
        continue;
      }
      const hash = (body: Buffer) => createHash("sha256").update(body).digest("hex");
      rows.push({
        file: key,
        state: hash(source) === hash(target) ? "identical-source" : "changed-source",
      });
    }
  }
  return rows;
}

// Work only on product copy and generated paths. Package names, IPC, imports,
// storage keys, migrations and the reader for older exports must stay compatible.
const productRoots = [
  "apps/api/src",
  "apps/web/src",
  "apps/desktop/src",
  "apps/desktop/native",
  "apps/desktop/package.json",
  "apps/desktop/electron-builder.staging.json",
  "apps/desktop/scripts/build-speech.mjs",
  "apps/desktop/scripts/build-helpers.mjs",
  "apps/desktop/scripts/verify-mac-helpers.cjs",
  "apps/desktop/src/preload/preload.cjs",
  ".github/workflows/release-desktop.yml",
  "apps/mobile/modules",
  "apps/mobile/ios-watch",
  "apps/mobile/ios-widgets",
  "apps/desktop/src/offline-renderer/offline.html",
  "apps/exact/tools/shared.tsconfig.json",
  "apps/exact/tools/sync-shared.mjs",
  "packages/core/package.json",
  "apps/worker/src",
  "apps/mobile/app",
  "apps/mobile/lib",
  "apps/mobile/components",
  "packages/adapters/src",
  "packages/contracts/src",
  "packages/core/src",
  "packages/i18n/src",
  "packages/chat-ui/src",
  "packages/ui-web/src",
  "packages/auth/src",
];

// Rename only private source files. The exported package subpath and archive
// format are public interfaces and must remain usable by older clients.
export function productFileName(file: string): string {
  return file.replace(
    /^packages\/core\/src\/agent-import\/rakazo-(bot|export)\.ts$/,
    "packages/core/src/agent-import/vnbot-$1.ts",
  );
}

export function renameProductLine(file: string, line: string): string {
  if (file === "packages/i18n/src/import-need.ts") {
    // Keep each Lingui id paired with the displayed VNBot message.
    line = line
      .replace(
        'id: "90AAFu", message: "Not used by Rakazo"',
        'id: "UYcHVy", message: "Not used by VNBot"',
      )
      .replace(
        'id: "kR-emp", message: "Not supported in Rakazo"',
        'id: "_E0NwV", message: "Not supported in VNBot"',
      );
  }
  if (file === "apps/web/src/pages/shell/sidebar/PointAskOffer.tsx")
    return line.replace(/^(\s*(?:Let|Allow) )Rakazo (?=include|to identify)/, "$1VNBot ");
  if (file === "apps/desktop/scripts/verify-mac-helpers.cjs")
    return line.replaceAll(`rakazo-\${helper}`, `vnbot-\${helper}`);
  if (file === "apps/desktop/scripts/build-speech.mjs") {
    return line.replaceAll(`rakazo-\${name}`, `vnbot-\${name}`);
  }
  if (file.startsWith("apps/desktop/") || file === ".github/workflows/release-desktop.yml") {
    if (
      file === "apps/desktop/src/main/windows/app-window.ts" ||
      file === "apps/desktop/src/preload/preload.cjs"
    )
      line = line.replaceAll('"--rakazo-mac-apps"', '"--vnbot-mac-apps"');
    line = line.replace(/(["/])rakazo-(point|speech|mac-apps)"/g, '$1vnbot-$2"');
    if (file.endsWith(".yml") || file.endsWith(".json")) return line;
  }
  if (file.startsWith("packages/core/src/agent-import/")) {
    line = line.replace(/(["']\.\/)rakazo-(bot|export)\.js(["'])/g, "$1vnbot-$2.js$3");
  }
  if (file === "packages/core/package.json" || file.startsWith("apps/exact/tools/")) {
    return line.replaceAll("src/agent-import/rakazo-export", "src/agent-import/vnbot-export");
  }
  if (/^\s*(?:\/\/|\/\*|\*|\{\/\*|import\b|export .* from )/.test(line)) return line;
  // These literal matches identify external catalog entries and historical messages.
  if (
    (file === "apps/web/src/lib/catalog-text.ts" && line.includes("|Rakazo|")) ||
    (file === "packages/adapters/src/product-identity.ts" &&
      line.includes("Never call yourself or the product Rakazo"))
  )
    return line;
  if (
    (file === "packages/core/src/runs/run-error.ts" || file === "packages/i18n/src/run-error.ts") &&
    line.includes("Rakazo credits")
  )
    return line;
  if (
    file.endsWith("/tool-result-recovery.prompt.ts") &&
    line.includes('RECOVERY_NOTICE_LEAD.replace("VNBot", "Rakazo")')
  )
    return line;
  if (!/rakazo/i.test(line)) return line;
  // Keep identifiers and trailing comments intact. Match literal text, including
  // the opening line of a template and labels between JSX tags.
  return line.replace(/\/\/.*|(["'`])(?:\\.|(?!\1).)*(?:\1|$)|>[^<>]*(?=<)/g, (literal) => {
    if (literal.startsWith("//")) return literal;
    return literal
      .replace(/\bRakazo\b/g, "VNBot")
      .replace(/\brakazo-(?=(?:bots|export)-\$\{)/g, "vnbot-")
      .replace(/(["'`/])\.rakazo-(?=antigravity|kimi-code|write\.XXXXXX)/g, "$1.vnbot-")
      .replace(
        /\/tmp\/rakazo-(?=page-input-|page-browser-|chrome-XXXXXX|workspace-\$\{)/g,
        "/tmp/vnbot-",
      )
      .replace(
        /(["'`])rakazo-(?=acp-probe-|agent-cli-|claude-code-|account-import-|code-|write["'])/g,
        "$1vnbot-",
      );
  });
}

async function exists(file: string) {
  return lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
}

async function auditProductSource(write: boolean) {
  const tracked = execFileSync("git", ["ls-files", "-z", "--", ...productRoots], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  })
    .split("\0")
    .filter((file) => /\.(?:[jt]sx?|swift|kt|plist)$/.test(file) || productRoots.includes(file))
    .filter((file) => !file.includes("/src/test/") && !/\.(test|spec|test-support)\./.test(file));
  if (!tracked.length) throw new Error("No product source files.");
  const findings: string[] = [];
  for (const file of tracked) {
    const target = productFileName(file);
    let absolute = path.join(ROOT, file);
    if (target !== file) {
      const destination = path.join(ROOT, target);
      const existing = await exists(destination);
      if (existing) {
        if (await exists(absolute)) throw new Error("Both source names exist.");
        // A second run before git add still sees the previous name in the index.
        absolute = destination;
      } else {
        findings.push(file);
        if (write) {
          if (!(await lstat(absolute)).isFile()) throw new Error("Expected a regular source file.");
          await rename(absolute, destination);
          absolute = destination;
        }
      }
    }
    if (!(await lstat(absolute)).isFile()) throw new Error("Expected a regular source file.");
    const input = await readFile(absolute, "utf8");
    if (!/rakazo/i.test(input)) continue;
    const output = input
      .split("\n")
      .map((line, index) => {
        const next = renameProductLine(file, line);
        if (line !== next) findings.push(`${file}:${index + 1}`);
        return next;
      })
      .join("\n");
    if (write && input !== output) await writeFile(absolute, output);
  }
  console.log(JSON.stringify({ scanned: tracked.length, write, findings }, null, 2));
  return findings.length && !write ? 1 : 0;
}

export async function main(args: string[]) {
  if (args[0] === "source" && (args.length === 1 || (args.length === 2 && args[1] === "--write")))
    return auditProductSource(args[1] === "--write");
  if (args[0] === "screens" && args.length === 1) {
    const rows = await screenInventory(OLD, ROOT);
    console.log(
      JSON.stringify(
        {
          scope:
            "Source inventory only. Changed and missing files need review against the shipped 0.3.9 screen. Identical source is not visual proof.",
          rows,
        },
        null,
        2,
      ),
    );
    return rows.some((row) => row.state === "changed-source" || row.state === "missing") ? 1 : 0;
  }
  if (args[0] === "brand" && args.length >= 1) {
    const findings: Array<{ file: string; field: string }> = [];
    for (const locale of ["vi", "en"]) {
      const file = `packages/i18n/locales/${locale}/messages.po`;
      for (const key of catalogBrandLeaks(await readFile(path.join(ROOT, file), "utf8")))
        findings.push({ file, field: key });
    }
    let built = 0;
    for (const directory of ["apps/web/dist", "apps/desktop/dist"]) {
      const previous = built;
      for (const file of await files(path.join(ROOT, directory))) {
        if (!file.endsWith(".html")) continue;
        built++;
        for (const _leak of htmlBrandLeaks(
          await readFile(path.join(ROOT, directory, file), "utf8"),
        ))
          findings.push({ file: path.join(directory, file), field: "built HTML text or label" });
      }
      if (built === previous) throw new Error("No built HTML found.");
    }
    // Optional inputs are rendered DOM captures and actual bot pwd/ls output, never JS bundles.
    for (const file of args.slice(1)) {
      if (!(await stat(file)).isFile())
        throw new Error("Expected a rendered HTML or bot path text file.");
      const content = await readFile(file, "utf8");
      const leaks = file.endsWith(".html")
        ? htmlBrandLeaks(content)
        : containsOldBrand(content)
          ? [content]
          : [];
      if (leaks.length) findings.push({ file, field: "rendered UI or bot output" });
    }
    console.log(
      JSON.stringify(
        {
          builtHtmlFiles: built,
          findings,
          limitation:
            "Static catalogs and built HTML only unless rendered DOM and bot output files are supplied. This does not certify lazy dialogs, emails or runtime errors.",
        },
        null,
        2,
      ),
    );
    return findings.length ? 1 : 0;
  }
  console.error(
    "Usage: pnpm exec tsx scripts/vnbot-audit.ts screens | source [--write] | brand [rendered.html bot-paths.txt ...]",
  );
  return 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.error("Audit input is missing or unreadable; no pass was recorded.");
      process.exitCode = 2;
    });
}
