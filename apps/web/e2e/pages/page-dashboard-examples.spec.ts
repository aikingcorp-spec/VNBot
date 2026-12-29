import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { pageViewerCode } from "../../../../packages/page-kit/src/compile";
import { PAGE_KIT_GUIDE } from "../../../../packages/page-kit/src/guide.prompt";
import { buildPageRuntime } from "../../../../packages/page-kit/src/runtime-build";

const EXAMPLES = [...PAGE_KIT_GUIDE.matchAll(/### Example: ([^\n]+)\n```jsx\n([\s\S]*?)\n```/g)].map(
  (match) => ({
    slug: match[1]!.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    name: match[1]!,
    source: match[2]!,
  }),
);

let runtime = "";
test.beforeAll(async () => {
  runtime = await buildPageRuntime();
  expect(EXAMPLES.length).toBeGreaterThanOrEqual(3);
});

async function mountExample(page: Page, source: string, theme: "light" | "dark") {
  const boot = JSON.stringify({
    code: pageViewerCode(source),
    theme,
    errorTitle: "Error",
    lang: "vi",
  });
  await page.setContent(
    `<!doctype html><html lang="vi" data-theme="${theme}"><body><div id="root"></div><script>${runtime.replaceAll("</script", "<\\/script")}</script><script>RakazoPage.mount(${boot.replaceAll("<", "\\u003c")});</script></body></html>`,
  );
  await expect(page.locator("main.rk-page")).toBeVisible();
  await expect(page.locator(".rk-error")).toHaveCount(0);
}

for (const theme of ["light", "dark"] as const) {
  for (const width of [1280, 390] as const) {
    test(`renders all guide dashboard examples cleanly in ${theme} at ${width}px`, async ({
      page,
    }, testInfo) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });

      for (const example of EXAMPLES) {
        await mountExample(page, example.source, theme);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `${example.slug} ${theme} ${width}px horizontal overflow`).toBeLessThanOrEqual(1);
        const file = testInfo.outputPath(`dashboard-${example.slug}-${theme}-${width}.png`);
        await page.screenshot({ path: file, fullPage: true, caret: "hide" });
        await testInfo.attach(`${example.slug}-${theme}-${width}`, {
          contentType: "image/png",
          path: file,
        });
      }
      expect(errors).toEqual([]);
    });
  }
}
