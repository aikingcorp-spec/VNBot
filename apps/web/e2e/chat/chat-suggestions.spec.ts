import { expect, test } from "@playwright/test";
import {
  activeBotId,
  captureScreenshot,
  completeOnboarding,
  rpc,
  signup,
  useExistingOnboarding,
} from "../helpers/helpers";

for (const width of [390, 1280]) {
  test(`suggested next messages can be edited and sent at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await useExistingOnboarding(page);
    await signup(page, `next-message-${width}-${Date.now()}@rakazo.test`, "password12", "Mây");
    await completeOnboarding(page);
    const botId = activeBotId(page);
    const welcomeChoice = page
      .locator("[data-message-id]")
      .getByRole("button", { name: "Dismiss", exact: true });
    await expect(welcomeChoice.first()).toBeVisible();
    await welcomeChoice.first().click();
    await rpc(page, "onboarding/dismissGuide", undefined);
    await page.evaluate(() => localStorage.setItem("rakazo.uiLocale", "vi"));
    await rpc(page, "models/connect", {
      provider: "openai",
      apiKey: "test-key-not-a-real-secret",
      modelId: "gpt-6-sol",
    });
    await rpc(page, "bots/update", { botId, modelProvider: "openai", modelId: "gpt-6-sol" });
    await page.reload();
    const composer = page.getByTestId("composer-field").locator("textarea");
    await expect(composer).toBeEnabled();
    const initialBar = (await page.getByTestId("composer-bar").boundingBox())!;
    await composer.fill(
      "Báo cáo ba phương án giao hàng cho cửa hàng, ghi thời gian và điều kiện từng phương án.",
    );
    await composer.press("Enter");
    const suggestion = page.getByRole("button", { name: "Làm bảng gửi sếp", exact: true });
    await expect(suggestion).toBeVisible({ timeout: 30_000 });
    const reply = page
      .getByTestId("message-bot-bubble")
      .getByText("Nhận tại cửa hàng miễn phí.", { exact: false });
    await expect(reply).toBeVisible();
    const composerBox = (await page.getByTestId("composer-bar").boundingBox())!;
    expect(composerBox.width).toBeCloseTo(initialBar.width, 0);
    const suggestionBox = (await suggestion.boundingBox())!;
    const gap = composerBox.y - (suggestionBox.y + suggestionBox.height);
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(40);
    for (const theme of ["light", "dark"]) {
      await page.evaluate(
        (value) => document.documentElement.setAttribute("data-theme", value),
        theme,
      );
      await expect(suggestion).toBeVisible();
      await captureScreenshot(page, testInfo, `chat-suggestions-${width}-${theme}`);
    }
    await suggestion.focus();
    await page.keyboard.press("Enter");
    await expect(composer).toHaveValue("Làm bảng gửi sếp");
    await expect(suggestion).toBeHidden();
    await composer.fill("Làm bảng gửi sếp trước thứ Sáu");
    await composer.press("Enter");
    await expect(
      page
        .locator("[data-message-id]")
        .getByText("Làm bảng gửi sếp trước thứ Sáu", { exact: true }),
    ).toBeVisible();
    await page.goto(`/app/${botId}?settings=general`);
    const general = page.getByTestId("settings-nav-general");
    if (width === 390) await general.click();
    const toggle = page.getByTestId("chat-suggestions-toggle");
    await expect(toggle).toBeVisible();
    await expect(page.getByText("Gợi ý nhắn tiếp", { exact: true })).toBeVisible();
    await expect(toggle).toBeChecked();
    await toggle.scrollIntoViewIfNeeded();
    for (const theme of ["light", "dark"]) {
      await page.evaluate(
        (value) => document.documentElement.setAttribute("data-theme", value),
        theme,
      );
      await captureScreenshot(page, testInfo, `chat-suggestions-settings-${width}-${theme}`);
    }
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await page.reload();
    if (width === 390) await general.click();
    await expect(toggle).toBeVisible();
    await expect(page.getByText("Gợi ý nhắn tiếp", { exact: true })).toBeVisible();
    await expect(toggle).not.toBeChecked();
  });
}
