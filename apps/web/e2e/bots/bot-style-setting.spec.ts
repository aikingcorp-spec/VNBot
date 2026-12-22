import { expect, test } from "@playwright/test";
import {
  captureScreenshot,
  completeOnboarding,
  openUserSettings,
  signup,
} from "../helpers/helpers";

test("bot style stays available when bootstrap omits the saved preference", async ({
  page,
}, testInfo) => {
  await page.route("**/rpc/bootstrap", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    delete body.json.me.botAvatarSet;
    await route.fulfill({ response, json: body });
  });
  await signup(page, `bot-style-${Date.now()}@rakazo.test`, "password12", "Tester");
  await completeOnboarding(page);
  const settings = await openUserSettings(page);
  const picker = settings.getByTestId("bot-style-select");
  await picker.click();
  const packs = page.getByTestId("avatar-packs");
  const vnbot = packs.getByRole("button", { name: "VNBot", exact: true });
  await expect(vnbot).toBeVisible();
  await expect(vnbot.locator("[data-vnbot-avatar]")).toHaveCount(8);
  await expect(
    packs.getByRole("button", { name: /Original|Classic|Graphic|Matte|Birds/ }),
  ).toHaveCount(0);
  const saved = page.waitForResponse((r) => r.url().includes("/rpc/preferences/update") && r.ok());
  await vnbot.click();
  await saved;
  await expect(picker).toHaveText("VNBot");
  await page.unroute("**/rpc/bootstrap");
  await page.reload();
  await openUserSettings(page);
  await picker.click();
  await expect(vnbot).toHaveAttribute("aria-pressed", "true");
  await expect(vnbot.locator("[data-vnbot-avatar]")).toHaveCount(8);
  await captureScreenshot(page, testInfo, "bot-style-vnbot");
});
