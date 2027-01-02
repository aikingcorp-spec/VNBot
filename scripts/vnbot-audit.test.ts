import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import {
  catalogBrandLeaks,
  htmlBrandLeaks,
  productFileName,
  renameProductLine,
  screenInventory,
} from "./vnbot-audit";

it("checks translated text and English fallbacks, not renamed msgids or obsolete entries", () => {
  assert.deepEqual(
    catalogBrandLeaks(
      'msgid "Rakazo"\nmsgstr "VNBot"\n\nmsgid "Rakazo fallback"\nmsgstr ""\n\nmsgid "rakazo-shared and IDs starting with bot- are reserved for VNBot."\nmsgstr ""\n\nmsgid "rakazo-shared and IDs starting with bot- are reserved for Rakazo."\nmsgstr ""\n\n#~ msgid "Rakazo old"\n#~ msgstr "Rakazo"',
    ),
    ["Rakazo fallback", "rakazo-shared and IDs starting with bot- are reserved for Rakazo."],
  );
});
it("checks multiline translations and contexts", () => {
  assert.deepEqual(catalogBrandLeaks('msgctxt "title"\nmsgid "Hello"\nmsgstr "Open "\n"Rakazo"'), [
    "title\u0004Hello",
  ]);
});
it("finds labels and text without confusing technical script keys or resource URLs", () => {
  assert.deepEqual(
    htmlBrandLeaks(
      '<script>window.rakazoDesktop={}</script><img src="/rakazo-compat.svg" alt="VNBot"><p>VNBot</p>',
    ),
    [],
  );
  assert.deepEqual(htmlBrandLeaks('<input placeholder="Rakazo"><p>/home/rakazo</p>').length, 2);
});
it("lists changed and missing UI source without claiming visual parity", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "vnbot-audit-"));
  try {
    for (const tree of ["old", "current"])
      for (const dir of ["apps/web/src/pages", "apps/web/src/components", "apps/desktop/src"])
        await mkdir(path.join(root, tree, dir), { recursive: true });
    for (const tree of ["old", "current"])
      await writeFile(path.join(root, tree, "apps/web/src/pages/Welcome.tsx"), "same");
    await writeFile(path.join(root, "old/apps/web/src/pages/Auth.tsx"), "old");
    await writeFile(path.join(root, "current/apps/web/src/pages/Auth.tsx"), "changed");
    await writeFile(path.join(root, "old/apps/desktop/src/splash.html"), "missing");
    await writeFile(path.join(root, "old/apps/web/src/pages/Auth.test.tsx"), "ignore");
    await writeFile(path.join(root, "old/apps/web/src/pages/Pairing.tsx"), "removed");
    assert.deepEqual(await screenInventory(path.join(root, "old"), path.join(root, "current")), [
      { file: "apps/web/src/pages/Auth.tsx", state: "changed-source" },
      {
        file: "apps/web/src/pages/Pairing.tsx",
        state: "removed-by-S00",
        reason: "S00 removes P2P pairing.",
      },
      { file: "apps/web/src/pages/Welcome.tsx", state: "identical-source" },
      { file: "apps/desktop/src/splash.html", state: "missing" },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("renames model guidance, generated filenames and JSX without changing internal identifiers", () => {
  const rename = (line: string) => renameProductLine("apps/api/src/example.ts", line);
  for (const [before, after] of [
    ['const Rakazo = "Install Rakazo"; // Rakazo', 'const Rakazo = "Install VNBot"; // Rakazo'],
    ["<title>Rakazo</title>", "<title>VNBot</title>"],
    [
      "'agy acp --gemini-dir \"$HOME/.rakazo-antigravity\" --login'",
      "'agy acp --gemini-dir \"$HOME/.vnbot-antigravity\" --login'",
    ],
    [`\`rakazo-export-\${day}.zip\``, `\`vnbot-export-\${day}.zip\``],
    [`\`/tmp/rakazo-page-browser-\${id}.sh\``, `\`/tmp/vnbot-page-browser-\${id}.sh\``],
  ] as const) {
    assert.equal(rename(before), after);
    assert.equal(rename(after), after);
  }
  for (const line of [
    'import { Rakazo } from "@rakazo/core";',
    'store.get("rakazo-shared");',
    'const key = "rakazo-bot-export.json";',
    'window.rakazoDesktop.send("rakazo:open");',
    'const legacy = name.replace(/^\\.vnbot-/, ".rakazo-");',
  ])
    assert.equal(rename(line), line);
});

it("moves the source and its imports together and preserves the public export path", () => {
  const root = "packages/core/src/agent-import/";
  assert.equal(productFileName(`${root}rakazo-export.ts`), `${root}vnbot-export.ts`);
  assert.equal(productFileName("legacy/rakazo-export.ts"), "legacy/rakazo-export.ts");
  assert.equal(
    renameProductLine(
      `${root}index.ts`,
      'import { readRakazoBotExport } from "./rakazo-export.js";',
    ),
    'import { readRakazoBotExport } from "./vnbot-export.js";',
  );
  assert.equal(
    renameProductLine(
      "packages/core/package.json",
      '"./agent-import-rakazo-export": "./src/agent-import/rakazo-export.ts"',
    ),
    '"./agent-import-rakazo-export": "./src/agent-import/vnbot-export.ts"',
  );
  assert.equal(
    renameProductLine("Info.plist", "<string>Rakazo uses the microphone</string>"),
    "<string>VNBot uses the microphone</string>",
  );
});

it("keeps the native helper filename consistent across building, packaging and launch", () => {
  assert.equal(
    renameProductLine("apps/desktop/scripts/build-speech.mjs", `\`rakazo-\${name}\``),
    `\`vnbot-\${name}\``,
  );
  assert.equal(
    renameProductLine("apps/desktop/package.json", '"to": "point/rakazo-point"'),
    '"to": "point/vnbot-point"',
  );
  assert.equal(
    renameProductLine("apps/desktop/src/main/main.ts", 'join(dir, "rakazo-speech")'),
    'join(dir, "vnbot-speech")',
  );
  assert.equal(
    renameProductLine("apps/desktop/src/main/main.ts", '"--rakazo-point-ask"'),
    '"--rakazo-point-ask"',
  );
});

it("keeps offline labels, permissions and import message IDs aligned", () => {
  assert.equal(
    renameProductLine("apps/desktop/src/offline-renderer/offline.html", "<title>Rakazo</title>"),
    "<title>VNBot</title>",
  );
  assert.equal(
    renameProductLine(
      "apps/web/src/pages/shell/sidebar/PointAskOffer.tsx",
      "  Allow Rakazo to identify the text",
    ),
    "  Allow VNBot to identify the text",
  );
  const file = "packages/i18n/src/import-need.ts";
  const before = '{ id: "90AAFu", message: "Not used by Rakazo" }';
  const after = '{ id: "UYcHVy", message: "Not used by VNBot" }';
  assert.equal(renameProductLine(file, before), after);
  assert.equal(renameProductLine(file, after), after);
  assert.equal(
    renameProductLine(
      "apps/mobile/ios-watch/WatchCallAudio.swift",
      'Logger(subsystem: "com.rakazo.app")',
    ),
    'Logger(subsystem: "com.rakazo.app")',
  );
});

it("updates the Mac helper binary, packaging check and both ends of its availability flag", () => {
  for (const file of ["src/main/windows/app-window.ts", "src/preload/preload.cjs"]) {
    assert.equal(
      renameProductLine(`apps/desktop/${file}`, '"--rakazo-mac-apps"'),
      '"--vnbot-mac-apps"',
    );
  }
  assert.equal(
    renameProductLine("apps/desktop/scripts/build-helpers.mjs", 'binary: "rakazo-mac-apps"'),
    'binary: "vnbot-mac-apps"',
  );
  assert.equal(
    renameProductLine("apps/desktop/scripts/verify-mac-helpers.cjs", `\`rakazo-\${helper}\``),
    `\`vnbot-\${helper}\``,
  );
});
