import { expect, test } from "@playwright/test";

const STATES = [
  "idle",
  "thinking",
  "reading",
  "writing",
  "computer",
  "working",
  "waiting",
  "error",
  "done",
] as const;

test("each VNBot mascot state has its own motion and non-color indicators for waiting and error", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/e2e/fixtures/vnbot-motion.html?theme=light");

  const animations = new Map<string, string>();
  for (const state of STATES) {
    const card = page.locator(`[data-state-card="${state}"]`);
    const root = card.locator(".rakazo-bot-avatar");
    await expect(root).toBeVisible();
    await expect(root).toHaveAttribute("data-paused", "false");
    const target =
      state === "idle"
        ? root.locator("[data-vnbot-avatar]")
        : root.locator('[data-avatar-gaze="head"]');
    const name = await target.evaluate((el) => getComputedStyle(el).animationName);
    expect(name, `state ${state} must have a CSS animation`).not.toBe("none");
    animations.set(state, name);
  }

  // Every state uses a distinct keyframe animation.
  expect(new Set(animations.values()).size).toBe(STATES.length);

  // Waiting and error show distinct non-color, non-motion corner badges.
  const waitingBadge = page.locator('[data-state-card="waiting"] [data-avatar-badge="waiting"]');
  const errorBadge = page.locator('[data-state-card="error"] [data-avatar-badge="error"]');
  await expect(waitingBadge).toBeVisible();
  await expect(errorBadge).toBeVisible();
  expect(await waitingBadge.locator("circle").count()).toBeGreaterThanOrEqual(1);
  expect(await errorBadge.locator("path").count()).toBeGreaterThanOrEqual(1);

  // Offscreen 60-bot fleet pauses automatically via IntersectionObserver.
  const offscreen = page.locator('[data-testid="fleet-60"] .rakazo-bot-avatar').first();
  await expect(offscreen).toHaveAttribute("data-paused", "true");
  const offscreenPlayState = await offscreen
    .locator("[data-vnbot-avatar]")
    .evaluate((el) => getComputedStyle(el).animationPlayState);
  expect(offscreenPlayState).toBe("paused");

  // Capture desktop light & dark contact sheet + preview.
  await page
    .locator('[data-testid="state-grid"]')
    .screenshot({ path: testInfo.outputPath("vnbot-motion-states-light.png") });
  await page.screenshot({
    fullPage: false,
    path: testInfo.outputPath("vnbot-motion-desktop-light.png"),
  });

  await page.goto("/e2e/fixtures/vnbot-motion.html?theme=dark");
  await expect(page.locator('[data-testid="state-grid"]')).toBeVisible();
  await page
    .locator('[data-testid="state-grid"]')
    .screenshot({ path: testInfo.outputPath("vnbot-motion-states-dark.png") });
  await page.screenshot({
    fullPage: false,
    path: testInfo.outputPath("vnbot-motion-desktop-dark.png"),
  });

  // Capture phone (390px) light & dark views.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/e2e/fixtures/vnbot-motion.html?theme=light");
  await expect(page.locator('[data-testid="state-grid"]')).toBeVisible();
  await page.screenshot({
    fullPage: false,
    path: testInfo.outputPath("vnbot-motion-phone-light.png"),
  });

  await page.goto("/e2e/fixtures/vnbot-motion.html?theme=dark");
  await expect(page.locator('[data-testid="state-grid"]')).toBeVisible();
  await page.screenshot({
    fullPage: false,
    path: testInfo.outputPath("vnbot-motion-phone-dark.png"),
  });
});

test("reduced motion stops every VNBot state animation while keeping waiting and error badges", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/e2e/fixtures/vnbot-motion.html?theme=light");

  for (const state of STATES) {
    const root = page.locator(`[data-state-card="${state}"] .rakazo-bot-avatar`);
    await expect(root).toBeVisible();
    const names = await root.evaluate((el) =>
      [
        el,
        ...el.querySelectorAll("[data-vnbot-avatar], [data-avatar-gaze], .rakazo-bot-avatar-ring"),
      ]
        .map((node) => getComputedStyle(node).animationName)
        .filter((name) => name !== "none"),
    );
    expect(names, `state ${state} must have no animations under reduced motion`).toEqual([]);
  }

  await expect(
    page.locator('[data-state-card="waiting"] [data-avatar-badge="waiting"]'),
  ).toBeVisible();
  await expect(page.locator('[data-state-card="error"] [data-avatar-badge="error"]')).toBeVisible();
});
