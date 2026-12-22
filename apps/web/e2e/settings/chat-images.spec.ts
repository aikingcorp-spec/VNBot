import { expect, test } from "@playwright/test";
import {
  captureScreenshot,
  completeOnboarding,
  openUserSettings,
  signup,
} from "../helpers/helpers";

test("loads web images by default and remembers an opt-out", async ({ page }, testInfo) => {
  await signup(page, `web-images-${Date.now()}@example.test`, "password12", "Web images");
  await completeOnboarding(page);
  const settings = await openUserSettings(page);
  const toggle = settings.getByTestId("remote-images-toggle");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.scrollIntoViewIfNeeded();
  await captureScreenshot(page, testInfo, "web-images-enabled-by-default");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
});
