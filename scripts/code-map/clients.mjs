import path from "node:path";
import {
  extractImports,
  fileExists,
  findBalancedEnd,
  listFiles,
  readText,
  stripComments,
} from "./shared.mjs";

const APP_TSX = "apps/web/src/App.tsx";
const OVERLAY_URL_TS = "apps/web/src/pages/shell/shell-overlay-url.ts";
const OVERLAYS_TSX = "apps/web/src/pages/shell/shell-overlays.tsx";
const SETTINGS_OVERLAY_TSX = "apps/web/src/pages/settings/SettingsOverlay.tsx";
const SIDE_PANEL_TSX = "apps/web/src/pages/shell/side-panel.tsx";
const SHELL_TSX = "apps/web/src/pages/Shell.tsx";
const ACCOUNT_SETTINGS_TSX = "apps/web/src/pages/settings/AccountSettingsOverlay.tsx";

/**
 * Parse symbol -> resolved file in a TSX/TS file (both static imports and `lazyComponent`/`lazyOverlay`).
 */
function parseComponentBindings(file, resolveImport) {
  const src = readText(file) ?? "";
  const clean = stripComments(src);
  const bindings = new Map();

  for (const imp of extractImports(src)) {
    const target = resolveImport(file, imp.spec);
    if (!target) continue;
    for (const n of imp.names) {
      bindings.set(n.local, { file: target, symbol: n.imported });
    }
  }

  // const Foo = lazyComponent(() => import("./Foo")...) or lazyOverlay / React.lazy
  const lazyRe =
    /\bconst\s+([A-Z]\w*)\s*=\s*(?:lazyComponent|lazyOverlay|lazy|React\.lazy)\s*\(\s*\(\)\s*=>\s*import\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const m of clean.matchAll(lazyRe)) {
    const target = resolveImport(file, m[2]);
    if (target) bindings.set(m[1], { file: target, symbol: m[1] });
  }

  return { src, clean, bindings };
}

/** Extract JSX component tag names (`<Foo`) from a TSX snippet. */
function jsxComponentTags(snippet) {
  const tags = new Set();
  for (const m of snippet.matchAll(/<([A-Z][A-Za-z0-9_]*)\b/g)) {
    tags.add(m[1]);
  }
  return [...tags];
}

const IGNORED_WRAPPER_TAGS = new Set([
  "Suspense",
  "ErrorBoundary",
  "Button",
  "Dialog",
  "DialogClose",
  "DialogContent",
  "DialogDescription",
  "DialogTitle",
  "Trans",
  "Outlet",
  "Fragment",
  "Navigate",
  "Link",
  "Route",
  "Routes",
  "CallLayout",
  "WorkspaceAppRailLayout",
  "AppAccessLayout",
  "SpaceRpcProvider",
  "QueryUserProvider",
  "RemoteImagesContext",
  "LinkFaviconsContext",
  "MarkdownLinkPrompt",
  "PageLoading",
  "SignupLoading",
  "PanelHeader",
  "ResizableSidePanel",
  "SectionLoadFailed",
]);

/** Resolve web routes from `apps/web/src/App.tsx`. */
function parseWebRoutes(resolveImport) {
  const { clean, bindings } = parseComponentBindings(APP_TSX, resolveImport);
  const routeMap = new Map(); // routeString -> [{ file, symbol? }]

  // Local helper functions in App.tsx (e.g. ShellOrPortal, DefaultAuthRedirect, SsoCallbackPage)
  const localFns = new Map();
  for (const m of clean.matchAll(/\bfunction\s+([A-Z]\w*)\s*\(/g)) {
    const brace = clean.indexOf("{", m.index);
    if (brace === -1) continue;
    const end = findBalancedEnd(clean, brace);
    if (end !== -1) localFns.set(m[1], clean.slice(brace, end + 1));
  }

  function resolveTagTargets(tagName, depth = 0) {
    if (IGNORED_WRAPPER_TAGS.has(tagName) || depth > 3) return [];
    const bound = bindings.get(tagName);
    if (bound) return [{ file: bound.file, symbol: bound.symbol }];
    const fnBody = localFns.get(tagName);
    if (fnBody) {
      const out = [];
      for (const innerTag of jsxComponentTags(fnBody)) {
        out.push(...resolveTagTargets(innerTag, depth + 1));
      }
      return out.length > 0 ? out : [{ file: APP_TSX, symbol: tagName }];
    }
    return [];
  }

  function resolveElementSnippet(snippet) {
    const targets = [];
    for (const tag of jsxComponentTags(snippet)) {
      if (tag === "Navigate") {
        const toMatch = /<Navigate[^>]*\bto=["']([^"'?]+)["']/.exec(snippet);
        if (toMatch) targets.push({ redirectTo: toMatch[1] });
        continue;
      }
      targets.push(...resolveTagTargets(tag));
    }
    return targets;
  }

  // Match <Route path="..." element={...} /> or <Route path={CONST} element={...} />
  const routeRe = /<Route\s+(?:key=\{[^}]+\}\s+)?path=(?:"([^"]+)"|\{([A-Z_]+)\})\s+element=\{/g;
  for (const m of clean.matchAll(routeRe)) {
    const route = m[1] ?? m[2];
    const openBrace = m.index + m[0].length - 1;
    const closeBrace = findBalancedEnd(clean, openBrace);
    if (closeBrace === -1) continue;
    const elementExpr = clean.slice(openBrace, closeBrace + 1);
    routeMap.set(route, resolveElementSnippet(elementExpr));
  }

  // Match {[...].map((path) => (<Route ... element={...} />))} and tuple maps
  const arrayMapRe =
    /\{\s*(?:\(\s*)?\[([\s\S]{1,400}?)\](?:\s*as\s+const\s*\))?\.map\s*\(\s*(?:\([^)]*\)|[A-Za-z_]\w*)\s*=>\s*\(\s*<Route\b[\s\S]{1,400}?\belement=\{/g;
  for (const m of clean.matchAll(arrayMapRe)) {
    const listText = m[1];
    const openBrace = m.index + m[0].length - 1;
    const closeBrace = findBalancedEnd(clean, openBrace);
    if (closeBrace === -1) continue;
    const elementExpr = clean.slice(openBrace, closeBrace + 1);
    const resolved = resolveElementSnippet(elementExpr);
    for (const str of listText.matchAll(/"([^"]+)"/g)) {
      routeMap.set(str[1], resolved);
    }
    for (const sym of listText.matchAll(/\b([A-Z][A-Z0-9_]+)\b/g)) {
      routeMap.set(sym[1], resolved);
    }
  }

  // Match top-level pathname checks in App.tsx: `/remote-enter`, `/remote-join`, `/integrations/callback`, `/tai-app`
  for (const m of clean.matchAll(
    /window\.location\.pathname\s*===\s*(?:"([^"]+)"|([A-Z_]+))\s*\?\s*\(?\s*(<[^>]+>)/g,
  )) {
    const route = m[1] ?? m[2];
    routeMap.set(route, resolveElementSnippet(m[3]));
  }
  const taiMatch = /if\s*\(\s*matchPath\(\s*"(\/tai-app)"/.exec(clean);
  if (taiMatch) {
    const brace = clean.indexOf("{", taiMatch.index);
    const end = findBalancedEnd(clean, brace);
    if (end !== -1) routeMap.set(taiMatch[1], resolveElementSnippet(clean.slice(brace, end + 1)));
  }

  // Follow <Navigate to="..." /> redirects cleanly
  for (const [route, targets] of routeMap.entries()) {
    const expanded = [];
    for (const t of targets) {
      if (t.redirectTo && routeMap.has(t.redirectTo)) {
        expanded.push(...routeMap.get(t.redirectTo));
      } else if (!t.redirectTo) {
        expanded.push(t);
      }
    }
    if (expanded.length > 0) routeMap.set(route, expanded);
    else if (targets.some((t) => t.redirectTo)) routeMap.set(route, [{ file: APP_TSX }]);
  }

  return routeMap;
}

/** Resolve `overlay:<kind>` from `apps/web/src/pages/shell/shell-overlays.tsx`. */
function parseWebOverlays(resolveImport) {
  const { clean, bindings } = parseComponentBindings(OVERLAYS_TSX, resolveImport);
  const overlayMap = new Map();
  const re = /overlay\?\.kind\s*===\s*"(\w+)"[\s\S]*?\?\s*\(([\s\S]*?)\)\s*:\s*null/g;
  for (const m of clean.matchAll(re)) {
    const kind = m[1];
    const targets = [];
    for (const tag of jsxComponentTags(m[2])) {
      if (IGNORED_WRAPPER_TAGS.has(tag)) continue;
      const bound = bindings.get(tag);
      if (bound) targets.push(bound);
    }
    overlayMap.set(`overlay:${kind}`, targets);
  }
  return overlayMap;
}

/** Resolve `settings:<section>` from `apps/web/src/pages/settings/SettingsOverlay.tsx`. */
function parseWebSettings(resolveImport) {
  const { clean, bindings } = parseComponentBindings(SETTINGS_OVERLAY_TSX, resolveImport);
  const settingsMap = new Map();
  const urlSrc = stripComments(readText(OVERLAY_URL_TS) ?? "");
  const secMatch = /const\s+SETTINGS_SECTIONS\s*=\s*\[([\s\S]*?)\]/.exec(urlSrc);
  const sections = secMatch ? [...secMatch[1].matchAll(/"([\w-]+)"/g)].map((m) => m[1]) : [];

  const bodyStart = clean.lastIndexOf("SETTINGS_CONTENT_WIDTH");
  const settingsBody = bodyStart !== -1 ? clean.slice(bodyStart) : clean;

  for (const section of sections) {
    const branchRe = new RegExp(`\\{\\s*section\\s*===\\s*"${section}"`);
    const branchMatch = branchRe.exec(settingsBody);
    if (!branchMatch) continue;
    const openCurly = branchMatch.index;
    const closeCurly = findBalancedEnd(settingsBody, openCurly);
    if (closeCurly === -1) continue;
    const snippet = settingsBody.slice(openCurly, closeCurly + 1);
    const targets = [];
    for (const tag of jsxComponentTags(snippet)) {
      if (IGNORED_WRAPPER_TAGS.has(tag)) continue;
      const bound = bindings.get(tag);
      if (bound) {
        targets.push(bound);
      } else if (tag === "ActivityLogSettingsPanel") {
        const audit = bindings.get("AuditLog");
        if (audit) targets.push(audit);
      }
    }
    settingsMap.set(`settings:${section}`, targets);
  }
  return settingsMap;
}

/** Resolve `panel:<id>` from `side-panel.tsx`, `bot-panel.tsx`, and `Shell.tsx`. */
function parseWebPanels(resolveImport) {
  const { clean, bindings } = parseComponentBindings(SIDE_PANEL_TSX, resolveImport);
  const panelMap = new Map();

  for (const name of ["create-group", "group-settings", "side-chat", "routine"]) {
    const re = new RegExp(`panel\\s*===\\s*"${name}"[\\s\\S]*?\\?\\s*([\\s\\S]*?)\\s*:\\s*null`);
    const m = re.exec(clean);
    if (!m) continue;
    const targets = [];
    for (const tag of jsxComponentTags(m[1])) {
      if (IGNORED_WRAPPER_TAGS.has(tag)) continue;
      const bound = bindings.get(tag);
      if (bound) targets.push(bound);
    }
    panelMap.set(`panel:${name}`, targets);
  }

  // `routines`, `pages`, `settings` are rendered by BotSettings (`bot-panel.tsx`)
  const botSettings = bindings.get("BotSettings");
  const botPanel = parseComponentBindings(
    botSettings?.file ?? "apps/web/src/pages/shell/bots/bot-panel.tsx",
    resolveImport,
  );
  if (botSettings) {
    panelMap.set("panel:settings", [botSettings]);
    const pagesList = botPanel.bindings.get("PagesList");
    panelMap.set("panel:pages", pagesList ? [pagesList] : [botSettings]);
    const routineList = botPanel.bindings.get("RoutineList");
    panelMap.set("panel:routines", routineList ? [routineList] : [botSettings]);
  }

  // `helper` panel comes from `useHelperDetails` in `Shell.tsx` -> `helper-details.tsx`
  const shell = parseComponentBindings(SHELL_TSX, resolveImport);
  const helperHook = shell.bindings.get("useHelperDetails");
  if (helperHook) {
    panelMap.set("panel:helper", [helperHook]);
  }

  return panelMap;
}

/** Discover desktop windows from `apps/desktop/src/main/` and their preload + renderer files. */
function parseDesktopWindows() {
  const windows = new Map();

  function addWindow(id, entryFiles) {
    const files = new Set();
    for (const file of entryFiles) {
      if (!fileExists(file)) continue;
      files.add(file);
      const src = readText(file) ?? "";
      // Find referenced preloads (*.cjs) and HTML pages (*.html)
      for (const m of src.matchAll(/["']([^"']+\.cjs)["']/g)) {
        const name = path.posix.basename(m[1]);
        const preload = `apps/desktop/src/preload/${name}`;
        if (fileExists(preload)) files.add(preload);
      }
      for (const m of src.matchAll(/["']([^"']+\.html)["']/g)) {
        const htmlName = path.posix.basename(m[1]);
        const candidates = [
          `apps/desktop/src/${htmlName}`,
          ...listFiles("apps/desktop/src", () => false),
        ];
        for (const prefix of [
          "apps/desktop/src",
          "apps/desktop/src/setup-renderer",
          "apps/desktop/src/offline-renderer",
          "apps/desktop/src/page-app-renderer",
          "apps/desktop/src/point-overlay-renderer",
        ]) {
          const htmlRel = `${prefix}/${htmlName}`;
          if (fileExists(htmlRel)) {
            files.add(htmlRel);
            const htmlText = readText(htmlRel) ?? "";
            for (const s of htmlText.matchAll(/src=["']([^"']+\.js)["']/g)) {
              const jsRel = `${prefix}/${path.posix.basename(s[1])}`;
              if (fileExists(jsRel)) files.add(jsRel);
            }
          }
        }
      }
    }
    if (files.size > 0)
      windows.set(
        id,
        [...files].map((file) => ({ file })),
      );
  }

  addWindow("window:main", ["apps/desktop/src/main/windows/app-window.ts"]);
  addWindow("window:setup", ["apps/desktop/src/main/setup/setup-window.ts"]);
  addWindow("window:point-ask", [
    "apps/desktop/src/main/point-ask/point-ask-window.ts",
    "apps/desktop/src/main/point-ask/point-overlays.ts",
    "apps/desktop/src/point-overlay-renderer/point-overlay-page.ts",
    "apps/desktop/src/point-overlay-renderer/point-overlay.js",
  ]);
  addWindow("window:page-app", [
    "apps/desktop/src/main/page-apps/app/page-app-window.ts",
    "apps/desktop/src/page-app-renderer/page-app-shell.js",
  ]);
  addWindow("window:splash", ["apps/desktop/src/main/splash.ts"]);
  addWindow("window:offline", [
    "apps/desktop/src/main/windows/offline-recovery.ts",
    "apps/desktop/src/offline-renderer/offline-page.ts",
    "apps/desktop/src/offline-renderer/offline.js",
  ]);

  return windows;
}

/** Extract slice of a named exported function/component if resolving into a multi-section file. */
function extractSymbolSlice(clean, symbol) {
  if (!symbol || symbol === "default" || symbol === "*") return clean;
  const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:export\\s+)?(?:async\\s+)?function\\s+${escaped}\\b`);
  const match = re.exec(clean);
  if (!match) return clean;
  const brace = clean.indexOf("{", match.index);
  if (brace === -1 || brace - match.index > 600) return clean;
  const end = findBalancedEnd(clean, brace);
  return end !== -1 ? clean.slice(match.index, end + 1) : clean;
}

/** Extract RPC procedure calls from client source text using the known contract procedure set. */
function extractClientRpcs(text, contracts) {
  const found = new Set();

  // 1. Mobile / direct string path style: rpc("foo/bar"), rpcQuery("foo/bar"), accountRpcQuery("foo/bar")
  for (const m of text.matchAll(/\b(?:rpc|rpcQuery|accountRpcQuery)\s*\(\s*["']([^"']+)["']/g)) {
    if (contracts.has(m[1])) found.add(m[1]);
  }

  // Track local query/rpc aliases like `const orgQueries = queries.models.organizationConnections`
  const aliases = new Map();
  for (const m of text.matchAll(
    /\bconst\s+([A-Za-z_]\w*)\s*=\s*(?:rpc|client|shellRpc|queries|spaceQueries(?:\([^)]*\))?)\s*\.\s*([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*){0,2})/g,
  )) {
    aliases.set(
      m[1],
      m[2].split(".").map((s) => s.trim()),
    );
  }

  // 2. Dotted access on rpc/client/queries/spaceQueries/shellRpc or local aliases
  for (const m of text.matchAll(
    /\b([A-Za-z_]\w*)\s*(?:\([^)]*\)\s*)?\.\s*([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*){0,3})/g,
  )) {
    const root = m[1];
    let prefix = null;
    if (
      root === "rpc" ||
      root === "client" ||
      root === "shellRpc" ||
      root === "queries" ||
      root === "spaceQueries"
    ) {
      prefix = [];
    } else if (aliases.has(root)) {
      prefix = aliases.get(root);
    }
    if (!prefix) continue;
    const segs = [
      ...prefix,
      ...m[2]
        .split(".")
        .map((s) => s.trim())
        .filter(
          (s) => s && !["queryOptions", "queryKey", "call", "key", "mutationOptions"].includes(s),
        ),
    ];
    if (segs.length === 0) continue;
    for (let len = segs.length; len >= 1; len--) {
      const candidate = segs.slice(0, len).join("/");
      if (contracts.has(candidate)) {
        found.add(candidate);
        break;
      }
    }
  }

  // 3. Desktop fetch calls `/rpc/<path>`
  for (const m of text.matchAll(/\/rpc\/([a-zA-Z0-9_/-]+)/g)) {
    if (contracts.has(m[1])) found.add(m[1]);
  }

  return found;
}

const SHELL_BOUNDARY_FILES = new Set([OVERLAYS_TSX, SETTINGS_OVERLAY_TSX, SIDE_PANEL_TSX]);

const INFRA_CLIENT_SKIP = new Set([
  "apps/web/src/lib/query/query.ts",
  "apps/web/src/lib/query/rpc.ts",
  "apps/web/src/lib/query/space-rpc.tsx",
  "apps/web/src/lib/auth/auth.ts",
  "apps/web/src/lib/calls/voice-consent.ts",
  "apps/web/src/lib/spaces/organizations.ts",
  "apps/mobile/lib/query/query.ts",
  "apps/mobile/lib/api/api.ts",
  "apps/mobile/lib/api/request-consent.ts",
  "apps/mobile/lib/query/saved-reads.ts",
  "apps/mobile/lib/api/roster-signals.ts",
  "apps/mobile/lib/spaces/organizations.ts",
]);

function isSharedSingletonImport(fromFile, nextFile) {
  if (INFRA_CLIENT_SKIP.has(nextFile)) return true;
  if (fromFile === SHELL_TSX && SHELL_BOUNDARY_FILES.has(nextFile)) return true;
  // Cross-feature overlay boundary: PluginsOverlay embeds McpServersOverlay (owned by tool-servers)
  if (
    fromFile === "apps/web/src/pages/plugins/PluginsOverlay.tsx" &&
    nextFile === "apps/web/src/pages/integrations/McpServersOverlay.tsx"
  ) {
    return true;
  }
  return false;
}

function sameTopicFolder(fileA, fileB) {
  return path.posix.dirname(fileA) === path.posix.dirname(fileB);
}

const parsedClientCache = new Map();

function getParsedClientFile(file, resolveImport, contracts) {
  if (parsedClientCache.has(file)) return parsedClientCache.get(file);
  const src = readText(file);
  if (!src) {
    parsedClientCache.set(file, null);
    return null;
  }
  const clean = stripComments(src);
  const imports = extractImports(src).map((imp) => ({
    ...imp,
    target: resolveImport(file, imp.spec),
  }));
  const rpcs = extractClientRpcs(clean, contracts);
  const entry = { src, clean, imports, rpcs };
  parsedClientCache.set(file, entry);
  return entry;
}

function isComponentFile(relPath) {
  return (
    (relPath.endsWith(".tsx") ||
      relPath.endsWith(".jsx") ||
      relPath.endsWith("-renderer/setup.js") ||
      relPath.endsWith("renderer/page-app-shell.js") ||
      relPath.endsWith("renderer/point-overlay.js") ||
      relPath.endsWith("renderer/offline.js") ||
      relPath.endsWith("splash-renderer.js")) &&
    !relPath.includes(".test.") &&
    !relPath.includes(".spec.") &&
    !relPath.startsWith("packages/ui-web/")
  );
}

/**
 * Walk client dependencies from `entryTargets` (`[{ file, symbol? }]`) to derive
 * main components and called RPC procedures.
 */
function traceClientFeature(entryTargets, resolveImport, contracts) {
  const screens = [];
  const screenSet = new Set();
  const components = new Set();
  const rpcs = new Set();
  const allClientFiles = new Set();
  const visited = new Set();

  const queue = [];
  for (const target of entryTargets) {
    if (!target.file || !fileExists(target.file)) continue;
    if (!screenSet.has(target.file)) {
      screenSet.add(target.file);
      screens.push(target.file);
    }
    queue.push({ file: target.file, symbol: target.symbol, depth: 0 });
  }

  while (queue.length > 0) {
    const { file, symbol, depth } = queue.shift();
    const visitKey = `${file}#${symbol ?? "*"}`;
    if (visited.has(visitKey)) continue;
    visited.add(visitKey);

    const parsed = getParsedClientFile(file, resolveImport, contracts);
    if (!parsed) continue;
    allClientFiles.add(file);

    const { clean, imports } = parsed;
    const isSliced = file === ACCOUNT_SETTINGS_TSX && Boolean(symbol);
    const scopeText = isSliced ? extractSymbolSlice(clean, symbol) : clean;
    const rpcsInScope = isSliced ? extractClientRpcs(scopeText, contracts) : parsed.rpcs;

    for (const rpcPath of rpcsInScope) {
      rpcs.add(rpcPath);
    }

    // Track main UI components (direct and near-screen UI components, excluding screen itself)
    if (depth >= 1 && depth <= 2 && isComponentFile(file) && !screenSet.has(file)) {
      components.add(file);
    }

    if (depth >= 3) continue;

    // Extract imports used in scopeText
    const idents = isSliced ? new Set(scopeText.match(/\b[A-Za-z_$][\w$]*\b/g) ?? []) : null;

    for (const imp of imports) {
      if (idents && imp.names.length > 0 && !imp.names.some((n) => idents.has(n.local))) {
        continue;
      }
      const nextFile = imp.target;
      if (!nextFile) continue;
      if (
        !nextFile.startsWith("apps/") &&
        !nextFile.startsWith("packages/chat-ui/") &&
        !nextFile.startsWith("packages/page-kit/")
      ) {
        continue;
      }
      if (isSharedSingletonImport(file, nextFile)) continue;
      // Don't recurse back into App.tsx
      if (nextFile === APP_TSX && depth > 0) continue;
      // Beyond depth 2, only continue inside the same feature folder
      if (depth >= 2 && !sameTopicFolder(file, nextFile)) continue;
      queue.push({ file: nextFile, symbol: null, depth: depth + 1 });
    }
  }

  return {
    screens,
    components: [...components].sort(),
    rpcs: [...rpcs].sort(),
    allClientFiles,
  };
}

/** Build reverse test index across unit/integration tests and E2E specs. */
export function buildTestIndex(resolveImport) {
  const testFiles = [
    ...listFiles("apps", (f) => /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f)),
    ...listFiles("packages", (f) => /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f)),
  ];

  const fileToTests = new Map(); // sourceFile -> Set<testFile>
  const specTexts = []; // { file, text }

  for (const tf of testFiles) {
    const src = readText(tf) ?? "";
    if (tf.includes(".spec.")) {
      specTexts.push({ file: tf, text: src });
      continue;
    }
    for (const imp of extractImports(src)) {
      const target = resolveImport(tf, imp.spec);
      if (!target) continue;
      if (!fileToTests.has(target)) fileToTests.set(target, new Set());
      fileToTests.get(target).add(tf);
    }
  }

  return { fileToTests, specTexts };
}

/** Find tests covering a feature from its client files, server handlers, and places. */
function findTestsForFeature(
  { screens, components, allClientFiles, serverHandlers, places },
  testIndex,
) {
  const tests = new Set();
  const targets = new Set([...screens, ...components, ...allClientFiles, ...serverHandlers]);

  for (const target of targets) {
    const hits = testIndex.fileToTests.get(target);
    if (hits) {
      for (const tf of hits) tests.add(tf);
    }
    // Also include co-located test file if present
    const ext = path.posix.extname(target);
    const stem = target.slice(0, -ext.length);
    for (const tExt of [".test.ts", ".test.tsx", ".test.js", ".test.mjs"]) {
      const candidate = `${stem}${tExt}`;
      if (fileExists(candidate)) tests.add(candidate);
    }
  }

  // Match E2E specs that explicitly reference specific routes, settings sections, or overlays
  const routeNeedles = [];
  for (const p of places.web ?? []) {
    if (p.startsWith("settings:")) routeNeedles.push(`settings=${p.slice("settings:".length)}`);
    else if (p.startsWith("overlay:")) routeNeedles.push(`?${p.slice("overlay:".length)}`);
    else if (p.startsWith("/") && p !== "/" && p !== "*" && p !== "/app" && p !== "/app/:botId") {
      routeNeedles.push(p.replace(/\/:[^/]+\??/g, ""));
    }
  }
  if (routeNeedles.length > 0) {
    for (const { file, text } of testIndex.specTexts) {
      if (routeNeedles.some((needle) => needle.length > 3 && text.includes(needle))) {
        tests.add(file);
      }
    }
  }
  if ((places.desktop ?? []).length > 0) {
    for (const { file } of testIndex.specTexts) {
      if (!file.startsWith("apps/desktop/e2e/")) continue;
      if (places.desktop.includes("window:setup") && file.includes("setup.spec")) tests.add(file);
      else if (
        places.desktop.includes("window:main") &&
        (file.includes("smoke.spec") ||
          file.includes("window-drag.spec") ||
          file.includes("local-stack.spec"))
      ) {
        tests.add(file);
      }
    }
  }

  return [...tests].sort();
}

/** Build client resolution tables and resolve every feature. */
export function createClientResolver(resolveImport, contracts) {
  const webRoutes = parseWebRoutes(resolveImport);
  const webOverlays = parseWebOverlays(resolveImport);
  const webSettings = parseWebSettings(resolveImport);
  const webPanels = parseWebPanels(resolveImport);
  const desktopWindows = parseDesktopWindows();
  const testIndex = buildTestIndex(resolveImport);

  function resolvePlaces(places) {
    const entryTargets = [];
    const unresolved = [];

    for (const place of places.web ?? []) {
      let targets = null;
      if (place.startsWith("overlay:")) {
        targets = webOverlays.get(place) ?? null;
      } else if (place.startsWith("settings:")) {
        targets = webSettings.get(place) ?? null;
      } else if (place.startsWith("panel:")) {
        targets = webPanels.get(place) ?? null;
      } else if (place.startsWith("/") || place === "*" || /^[A-Z][A-Z0-9_]+$/.test(place)) {
        targets = webRoutes.get(place) ?? null;
      } else {
        const direct = `apps/web/src/${place}`;
        if (fileExists(direct)) targets = [{ file: direct }];
      }
      if (!targets || targets.length === 0) {
        unresolved.push(`web:${place}`);
      } else {
        entryTargets.push(...targets);
      }
    }

    for (const place of places.mobile ?? []) {
      const mobileFile = `apps/mobile/app/${place}.tsx`;
      if (!fileExists(mobileFile)) {
        unresolved.push(`mobile:${place}`);
      } else {
        entryTargets.push({ file: mobileFile });
      }
    }

    for (const place of places.desktop ?? []) {
      let targets = desktopWindows.get(place) ?? null;
      if (!targets) {
        const direct = `apps/desktop/src/${place}`;
        if (fileExists(direct)) targets = [{ file: direct }];
      }
      if (!targets || targets.length === 0) {
        unresolved.push(`desktop:${place}`);
      } else {
        entryTargets.push(...targets);
      }
    }

    return { entryTargets, unresolved };
  }

  function resolveFeature(feature, rpcToServer) {
    const places = {
      web: feature.web ?? [],
      mobile: feature.mobile ?? [],
      desktop: feature.desktop ?? [],
    };
    const { entryTargets, unresolved } = resolvePlaces(places);
    const client = traceClientFeature(entryTargets, resolveImport, contracts);

    const serverHandlerSet = new Set();
    const primaryHandlers = new Set();
    const tableMap = new Map();
    for (const rpcPath of client.rpcs) {
      const srv = rpcToServer.get(rpcPath);
      if (!srv) continue;
      for (const h of srv.handlerFiles) {
        serverHandlerSet.add(h);
        if (h.startsWith("apps/api/src/routes/") || h.endsWith("-routes.ts")) {
          primaryHandlers.add(h);
        }
      }
      for (const t of srv.tables) tableMap.set(t.model, t);
    }
    const serverHandlers = [...serverHandlerSet].sort((a, b) => {
      const ap = primaryHandlers.has(a) ? 0 : 1;
      const bp = primaryHandlers.has(b) ? 0 : 1;
      return ap - bp || a.localeCompare(b);
    });
    const tables = [...tableMap.values()].sort((a, b) => a.table.localeCompare(b.table));
    const tests = findTestsForFeature(
      {
        screens: client.screens,
        components: client.components,
        allClientFiles: client.allClientFiles,
        serverHandlers,
        places,
      },
      testIndex,
    ).sort((a, b) => {
      const rank = (tf) => {
        if (client.screens.some((s) => path.posix.dirname(tf) === path.posix.dirname(s))) return 0;
        if (
          tf.startsWith("apps/web/src/") ||
          tf.startsWith("apps/mobile/") ||
          tf.startsWith("apps/desktop/src/")
        )
          return 1;
        if (tf.startsWith("apps/api/src/routes/")) return 2;
        if (tf.includes(".spec.")) return 3;
        return 4;
      };
      return rank(a) - rank(b) || a.localeCompare(b);
    });

    const screenDirs = new Set(client.screens.map((s) => path.posix.dirname(s)));
    const components = [...client.components].sort((a, b) => {
      const ad = screenDirs.has(path.posix.dirname(a)) ? 0 : 1;
      const bd = screenDirs.has(path.posix.dirname(b)) ? 0 : 1;
      return ad - bd || a.localeCompare(b);
    });

    return {
      screens: client.screens,
      components,
      rpcs: client.rpcs,
      serverHandlers,
      tables,
      tests,
      unresolved,
    };
  }

  return {
    webRoutes,
    webOverlays,
    webSettings,
    webPanels,
    desktopWindows,
    resolveFeature,
  };
}
