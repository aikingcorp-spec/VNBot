import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const { parseSync } = createRequire(new URL("../../apps/web/package.json", import.meta.url))(
  "vite",
);
const brand = /\brakazo\b/i;
const art =
  /^(?:ClassicAvatar|BotShapePreview|avatarPackOptions|appIconFile|loadAppIcon|LogoAvatar|LogoAvatarBody|AppIconPicker|IllustratedAvatar|illustratedAvatar|avatarPackSamples|LOGO_BODY_PATH|wardrobeChoices)$/;
const technical =
  /@rakazo\/|(?:application\/|\b)x-rakazo-|data-rakazo-|--rakazo-|persist:rakazo-|\/\.well-known\/rakazo-desktop-stack|change-rakazo-server|rakazo-page:/g;

function inspect(file, source, report) {
  const { program, errors } = parseSync(file, source);
  assert.equal(errors.length, 0, file);
  function visit(node, visible = false, parent) {
    if (!node || typeof node !== "object") return;
    if (node.type === "JSXAttribute")
      visible = ["alt", "aria-label", "title", "placeholder"].includes(node.name.name);
    if (
      node.type === "Property" &&
      ["label", "title", "alt", "aria-label"].includes(node.key?.name ?? node.key?.value)
    )
      visible = true;
    if (node.type === "JSXElement" || node.type === "JSXFragment") {
      for (const child of node.children) visit(child, true);
      visit(node.openingElement);
      return;
    }
    if (
      (node.type === "ImportSpecifier" && art.test(node.imported.name)) ||
      (node.type === "ImportExpression" &&
        /\/(?:illustrated-avatar|logo-avatar|AppIconPicker)(?:\.js)?$/.test(node.source.value))
    )
      report(node.start, node.imported?.name ?? node.source.value);
    if (
      node.type === "ImportDeclaration" &&
      node.specifiers.some((item) => item.type !== "ImportSpecifier") &&
      /\/(?:illustrated-avatar|logo-avatar|AppIconPicker)(?:\.js)?$/.test(node.source.value)
    )
      report(node.start, node.source.value);
    if (
      file.endsWith("/settings-search.ts") &&
      node.type === "TemplateElement" &&
      node.value.cooked === "App icon"
    )
      report(node.start, "App icon search result");
    const text = node.type === "TemplateElement" ? node.value.cooked : node.value;
    // Reading a historical error is allowed only at its two compatibility boundaries.
    if (
      text === "Connect your own API key in Models or choose Rakazo credits in Billing." &&
      ((file === "packages/core/src/runs/run-error.ts" &&
        parent?.type === "VariableDeclarator" &&
        parent.id.name === "LEGACY_MISSING_MODEL_ERROR" &&
        parent.init === node) ||
        (file === "packages/i18n/src/run-error.ts" &&
          parent?.type === "SwitchCase" &&
          parent.test === node))
    )
      return;
    if (
      typeof text === "string" &&
      brand.test(text) &&
      (visible ||
        file.includes("/locales/") ||
        (brand.test(text.replace(technical, "").replace(/^\s*\/\/.*$/gm, "")) &&
          !/^rakazo[.:-]/.test(text) &&
          text !== "rakazo"))
    )
      report(node.start, "product name");
    for (const child of Object.values(node)) visit(child, visible, node);
  }
  visit(program);
}

test("visible text includes JSX expressions and accessibility labels", () => {
  const leaks = [];
  inspect(
    "sample.tsx",
    '<div className="rakazo-bot-avatar" data-rakazo-surface="ready" title="RAKAZO" aria-label={"rakazo"}><img alt="Rakazo icon" />Rakazo</div>',
    (offset) => leaks.push(offset),
  );
  assert.equal(leaks.length, 4);
});

test("legacy credit advice cannot be returned to the user", () => {
  const leaks = [];
  inspect(
    "packages/i18n/src/run-error.ts",
    'function advice() { return "Connect your own API key in Models or choose Rakazo credits in Billing."; }',
    (offset) => leaks.push(offset),
  );
  assert.equal(leaks.length, 1);
});

test("VNBot display text and avatar artwork", () => {
  const leaks = [];
  for (const locale of ["vi", "en"]) {
    const file = `packages/i18n/locales/${locale}/messages.po`;
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/^msgstr(?:\[\d+\])? (".*"(?:\n".*")*)/gm)) {
      const value = match[1]
        .split("\n")
        .map((line) => JSON.parse(line))
        .join("");
      if (brand.test(value.replace(/^Project-Id-Version: rakazo-web$/m, "")))
        leaks.push(`${file}:${source.slice(0, match.index).split("\n").length} translation`);
    }
  }
  const files = globSync([
    "apps/{web,desktop}/src/**/*.{ts,tsx}",
    "packages/ui-web/src/**/*.tsx",
    "packages/core/src/avatars/notification-avatar.ts",
    "packages/core/src/runs/run-error.ts",
    "packages/i18n/src/{run-error,user-error}.ts",
    "packages/adapters/src/providers/memory/hindsight/hindsight-memory-provider.ts",
    "packages/adapters/src/runs/assembly/run-instructions.prompt.ts",
  ]);
  for (const file of files.sort()) {
    if (
      /^packages\/ui-web\/src\/logo-avatar(?:-body)?\.tsx$/.test(file) ||
      /\.(test|spec)\.|\/__tests__\//.test(file)
    )
      continue;
    const source = readFileSync(file, "utf8");
    inspect(file, source, (offset, reason) =>
      leaks.push(`${file}:${source.slice(0, offset).split("\n").length} ${reason}`),
    );
  }
  assert.equal(leaks.length, 0, leaks.join("\n"));
});

test("desktop ships only the VNBot installer icons", () => {
  const { build } = JSON.parse(readFileSync("apps/desktop/package.json", "utf8"));
  for (const target of [build, build.mac, build.win, build.linux]) {
    for (const resource of target.extraResources) {
      const from = typeof resource === "string" ? resource : resource.from;
      assert.doesNotMatch(from, /app-icons/);
      assert.doesNotMatch(resource.to ?? "", /app-icons/);
      if (from === "../web/dist")
        assert.ok(
          resource.filter?.includes("!app-icons/**/*"),
          "exclude web/app-icons from desktop resources",
        );
    }
  }
  assert.equal(build.mac.icon, "assets/icon.icns");
  assert.equal(build.win.icon, "assets/icon-vnbot.png");
  assert.equal(build.linux.icon, "assets/icon-vnbot.png");
});

test("the meeting tile and public pages use approved VNBot icons", () => {
  // The embedded WebP decodes to the same 128×128 RGBA pixels as vnbot-app-icon-128.png.
  const digest = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
  assert.equal(
    digest("apps/api/src/meetings/media/meeting-brand.ts"),
    "d75c220a1111e069366789371664e0cf9a5b0e7abddd6c8799e2a31baeabbcd2",
  );
  assert.equal(
    digest("apps/web/public/favicon-32x32.png"),
    "9608bc3f011df02a26e970ed984ef26a5904126dc52a16ea295838a1dac9c6f7",
  );
  for (const file of ["components/pages/PublicPageShell.tsx", "pages/SharedPage.tsx"]) {
    assert.match(readFileSync("apps/web/src/" + file, "utf8"), /src="\/favicon-32x32\.png"/);
  }
});

test("VNBot help uses VNBot names in source and published files", () => {
  const files = [
    "apps/www/src/vnbot-help-content.ts",
    ...globSync("apps/www/dist/help/**/*", { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => `${entry.parentPath}/${entry.name}`),
  ];
  assert.deepEqual(
    files.filter((file) => /rakazo/i.test(readFileSync(file, "utf8"))),
    [],
  );
});

test("plugin examples, linked guides and the bot's computer screen use the VNBot name", () => {
  const files = [
    "PRODUCT.md",
    "VISION.md",
    "CHANGELOG.md",
    "CONTRIBUTING.md",
    "SECURITY.md",
    "SETUP_PROMPT.md",
    "infra/railway/README.md",
    ...globSync("docs/**/*.md"),
    "infra/sandboxes/computer/embed.html",
    "infra/sandboxes/computer/fluxbox.menu",
    "infra/sandboxes/computer/rakazo-browser.desktop",
    ...globSync(".github/ISSUE_TEMPLATE/*.yml"),
    ...globSync("examples/**/*.{json,md,ts}", { exclude: ["**/node_modules/**"] }),
  ];
  // Commands, package names and settings keep their lowercase or uppercase technical spelling.
  const leaks = files.filter((file) =>
    /(?<!X-)\bRakazo\b|\brakazo\.com\b/.test(readFileSync(file, "utf8")),
  );
  assert.deepEqual(leaks, []);
});
