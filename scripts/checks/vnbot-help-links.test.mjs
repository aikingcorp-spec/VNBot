import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../../", import.meta.url);
const registry = new URL("packages/core/src/primitives/vnbot-help.ts", root);
const site = new URL("apps/www/src/vnbot-help.ts", root);

test("every in-app help target has a published chapter and task anchor", async () => {
  assert.ok(existsSync(registry), "Missing the shared in-app help registry");
  const { VNBOT_HELP } = await import(registry);
  const { VNBOT_HELP_PAGES } = await import(site);
  const { VNBOT_HELP_CHAPTERS } = await import(new URL("apps/www/src/vnbot-help-content.ts", root));
  assert.ok(Object.keys(VNBOT_HELP).length > 0);
  for (const [task, href] of Object.entries(VNBOT_HELP)) {
    if (task === "index") {
      assert.equal(href, "https://vnbot.run/help/");
      assert.ok(existsSync(new URL("apps/www/src/pages/help/index.astro", root)));
      continue;
    }
    const match = /^https:\/\/vnbot\.run\/help\/([a-z0-9-]+)\/#([a-z0-9-]+)$/.exec(href);
    assert.ok(match, `${task} must link to a VNBot help task anchor`);
    const [, slug, anchor] = match;
    const page = VNBOT_HELP_PAGES.find((entry) => entry.slug === slug);
    assert.ok(page, `${task} refers to an unlisted chapter: ${slug}`);
    const body =
      page.source === "site"
        ? VNBOT_HELP_CHAPTERS[slug]
        : readFileSync(new URL(`docs/vnbot/${slug}.md`, root), "utf8");
    assert.ok(body, `Missing VNBot help chapter: ${slug}`);
    assert.equal(
      body.split(`id="${anchor}"`).length - 1,
      1,
      `${task} must have one anchor named ${anchor} in ${slug}`,
    );
  }
});

test("web and desktop guide links use the shared registry", () => {
  const forbidden =
    /(?:https?:\/\/(?:www\.)?vnbot\.run|["'`])\/(?:help(?:\.md)?|docs|co-gi-moi|tu-van-hanh|plugins\/submit)(?=[/#?"'`]|$)/;
  const violations = [];
  for (const app of ["apps/web/src", "apps/desktop/src", "packages/i18n/src"]) {
    const dir = new URL(`${app}/`, root);
    for (const file of readdirSync(dir, { recursive: true })) {
      if (
        !/\.(?:[cm]?[jt]sx?|astro|html)$/.test(file) ||
        /(?:^|\/)(?:locales|fixtures|vendor)\/|\.test\./.test(file)
      )
        continue;
      const source = readFileSync(new URL(file, dir), "utf8");
      source.split("\n").forEach((line, index) => {
        if (forbidden.test(line)) violations.push(`${app}/${file}:${index + 1}`);
      });
    }
  }
  assert.deepEqual(violations, []);
});
