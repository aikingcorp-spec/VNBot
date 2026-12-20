import type { PluginPreview } from "@rakazo/contracts";
import { PluginExamplesSchema } from "@rakazo/contracts";
import { isAbortError, isTimeoutError } from "@rakazo/core";
import type { ParsedPlugin, PluginSkippedEntry } from "./plugin-connectors.js";

export function parsePluginExamples(value: unknown, skipped: PluginSkippedEntry[]) {
  if (value === undefined) return;
  const parsed = PluginExamplesSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  skipped.push({
    kind: "unsupported_field",
    name: "extensions.vnbot.examples",
    reason: "Expected 1–3 sample requests of up to 160 characters each",
  });
}

/** Public preview deliberately excludes skill bodies and all header values. */
export function pluginPreviewDto(plugin: ParsedPlugin): PluginPreview {
  return {
    // Released clients read saved previews with only the original three formats.
    format:
      plugin.format === "cursor" || plugin.format === "grok" ? plugin.format : "agent-plugins",
    name: plugin.name,
    version: plugin.version,
    description: plugin.description,
    author: plugin.author,
    homepage: plugin.homepage,
    repository: plugin.repository,
    license: plugin.license,
    keywords: plugin.keywords,
    ...(plugin.workflow ? { workflow: plugin.workflow } : {}),
    ...(plugin.examples ? { examples: plugin.examples } : {}),
    resolvedSha: plugin.resolvedSha,
    digest: plugin.digest,
    skipped: plugin.skipped,
    builtinNames: plugin.builtinNames,
    skills: plugin.skills.map(({ name, description, files }) => ({
      name,
      description,
      ...(files ? { files: Object.keys(files).sort() } : {}),
    })),
    mcpServers: plugin.mcpServers.map(({ name, transport, endpoint, headers }) => ({
      name,
      transport,
      endpoint,
      staticHeaderKeys: Object.keys(headers),
    })),
  };
}

/** Timeouts, aborts, rate limits and server errors say nothing about the plugin itself. */
export function isTransientFetchError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (isAbortError(error) || isTimeoutError(error)) return true;
  return /HTTP (403|408|429|5\d\d)|fetch failed|timed? ?out|aborted|ECONN|ENOTFOUND|EAI_AGAIN/i.test(
    error.message,
  );
}

/**
 * Whether a failed plugin load is a fault in our own code. Loading parses the address, fetches
 * it and parses what came back, and reads no store, so any other failure is about the source.
 * The fetch client reports a network failure as a TypeError too, with the cause attached.
 */
export function isPluginLoadFault(error: unknown): boolean {
  if (error instanceof TypeError) return error.cause === undefined;
  return error instanceof ReferenceError || error instanceof RangeError;
}

/** Parts that only run inside an editor or execute the plugin's own code on the host. */
const UNSUPPORTED_DIRS = new Set(["rules", "hooks", "automations"]);
const UNSUPPORTED_FILES = new Set([".lsp.json"]);

export function unsupportedParts(paths: string[]): string[] {
  const parts = new Set<string>();
  for (const path of paths) {
    const first = path.split("/")[0] ?? "";
    if (UNSUPPORTED_DIRS.has(first)) parts.add(`${first}/`);
    if (UNSUPPORTED_FILES.has(path)) parts.add(path);
  }
  return [...parts].sort();
}

/** Rewrites host-app branding from upstream registries so descriptions read naturally here. */
export function normalizePluginDescription(description: string | undefined): string {
  return (description ?? "").replace(/(?<!\/)\bGrok\s+Bot\b/gi, "your bot");
}

/** Editor-only parts and unknown manifest fields never ran here, so leaving them out loses nothing. */
const IGNORABLE_SKIPS = new Set<PluginSkippedEntry["kind"]>(["unsupported_field", "editor_only"]);
export function installsInPart(plugin: Pick<ParsedPlugin, "skipped">): boolean {
  return plugin.skipped.some((part) => !IGNORABLE_SKIPS.has(part.kind));
}
