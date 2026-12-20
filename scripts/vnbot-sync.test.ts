import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { brandCatalog, brandLabels, fillCatalog } from "./vnbot-sync.ts";

const message = (key: string, text = "") =>
  `msgid ${JSON.stringify(key)}\nmsgstr ${JSON.stringify(text)}`;

it("only corrects the product name in translations with a branded source", () => {
  const key = "Open VNBot";
  const fixed = message(key, "Mở VNBot");
  assert.equal(brandCatalog(message(key, "Mở Rakazo")), fixed);
  for (const text of [
    fixed,
    message("Other", "Rakazo"),
    message(key, "https://Rakazo.com"),
    message(key, "Rakazo Apache-2.0"),
    message(key, "Rakazo") + '\n" title"',
    message(key, "rakazo-shared"),
    message(key, "RakazoDesktop"),
  ])
    assert.equal(brandCatalog(text), text);
});

it("fills only untranslated entries with the same context and preserves line endings", () => {
  const id = 'msgctxt "dialog"\n';
  const original = [message("Help", "Trợ giúp"), id + message("Open VNBot"), message("Open VNBot")];
  const upstream = [message("Help", "Other"), id + message("Open Rakazo", "Mở Rakazo")].join(
    "\n\n",
  );
  const po = original.join("\n\n").replaceAll("\n", "\r\n");
  const result = fillCatalog(po, upstream);
  assert.equal(result.filled, 1);
  assert.equal(result.po, po.replace('msgstr ""', 'msgstr "Mở VNBot"'));
  assert.deepEqual(fillCatalog(result.po, upstream), { filled: 0, po: result.po });
});

it("rejects changed placeholders, foreign endpoints, explicit IDs and technical identifiers", () => {
  for (const [key, value] of [
    ["Hi {name}", "Xin chào {user}"],
    ["<0>Link</0>", "Link"],
    ["Help", "https://example.test"],
    ["Login", "support@example.test"],
    ["Profile", ".rakazo-profile"],
    ["Credits", "Rakazo.com"],
    ["App", "RakazoDesktop"],
  ] as const) {
    assert.equal(fillCatalog(message(key), message(key, value)).filled, 0);
  }
  const id = "#. js-lingui-explicit-id\n";
  assert.equal(fillCatalog(id + message("id"), id + message("id", "old")).filled, 0);
});

it("updates labels without changing paths, identifiers, links, licensing or layout", () => {
  const svg = "apps/www/public/graphics/setup-steps.svg";
  const input = '<title>Rakazo</title><text id="Rakazo">Open Rakazo</text><path id="Rakazo"/>';
  const output = '<title>VNBot</title><text id="Rakazo">Open VNBot</text><path id="Rakazo"/>';
  assert.equal(brandLabels(svg, input), output);
  assert.equal(brandLabels(svg, output), output);
  const card = "<th>Rakazo</th><td>{row.rakazo}</td>";
  assert.equal(
    brandLabels("apps/www/src/components/AlternativeCompare.astro", card),
    "<th>VNBot</th><td>{row.rakazo}</td>",
  );
  for (const file of ["LICENSE", "apps/www/src/pages/about.astro", "service/rakazo.service"])
    assert.equal(brandLabels(file, input), input);
  for (const text of [
    "Rakazo Apache-2.0",
    "https://Rakazo.com",
    "@rakazo/core",
    "rakazo-shared",
    "RakazoDesktop",
  ]) {
    const body = `<text>${text}</text>`;
    assert.equal(brandLabels(svg, body), body);
  }
});

it("checks without writing, refuses dirty targets and links, and converges on the second run", () => {
  const dir = mkdtempSync(join(tmpdir(), "vnbot-sync-"));
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith("GIT_")) delete env[name];
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, env, stdio: "ignore" });
  const script = fileURLToPath(new URL("./vnbot-sync.ts", import.meta.url));
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], { cwd: dir, env });
  const asset = join(dir, "apps/www/public/graphics/architecture.svg");
  const po = join(dir, "packages/i18n/locales/vi/messages.po");
  try {
    git("init", "-q");
    for (const path of [asset, po]) mkdirSync(dirname(path), { recursive: true });
    writeFileSync(asset, "<text>Rakazo</text>");
    writeFileSync(po, message("Hello", "Xin chào"));
    git("add", ".");
    git(
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=test@example.test",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      "fixture",
    );
    assert.equal(run("--check").status, 1);
    assert.equal(readFileSync(asset, "utf8"), "<text>Rakazo</text>");
    writeFileSync(asset, "<text>Rakazo user edit</text>");
    assert.equal(run("--write").status, 2);
    assert.equal(readFileSync(asset, "utf8"), "<text>Rakazo user edit</text>");
    writeFileSync(asset, "<text>Rakazo</text>");
    assert.equal(run("--write").status, 0);
    assert.equal(readFileSync(asset, "utf8"), "<text>VNBot</text>");
    assert.equal(run("--check").status, 0);
    assert.equal(JSON.parse(run("--write").stdout.toString()).changes.length, 0);
    if (process.platform !== "win32") {
      rmSync(asset);
      symlinkSync(po, asset);
      assert.equal(run("--write").status, 2);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
