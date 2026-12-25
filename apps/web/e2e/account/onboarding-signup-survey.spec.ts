import { expect, test } from "@playwright/test";
import { captureScreenshot, signup } from "../helpers/helpers";

for (const width of [390, 1280]) {
  for (const theme of ["light", "dark"]) {
    test(`new account takes the guided path at ${width}px in ${theme} mode`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await page.addInitScript((appearance) => {
        localStorage.setItem("rakazo.uiAppearance", appearance);
        localStorage.setItem("rakazo.uiLocale", "en");
      }, theme);

      await signup(
        page,
        `onboarding-${width}-${theme}-${Date.now()}@rakazo.test`,
        "password12",
        "Demo User",
      );
      const mode = page.getByRole("heading", { name: "How would you like to get started?" });
      await expect(
        page.getByRole("heading", { name: "Which best describes your work?" }),
      ).toBeVisible();
      await captureScreenshot(page, testInfo, "01-signup-survey");
      await page.getByRole("button", { name: "Shop owner", exact: true }).click();
      await expect(page.getByRole("heading", { name: "How do you work?" })).toBeVisible();
      await page.reload();
      await expect(page.getByRole("heading", { name: "How do you work?" })).toBeVisible();
      await page.getByRole("button", { name: "I work with a small team" }).click();
      await page.getByLabel("Something else you want help with").fill("Keep track of orders");
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(mode).toBeVisible();
      await captureScreenshot(page, testInfo, "02-signup-survey-filled");

      await page.getByRole("button", { name: "Guide me step by step" }).click();
      const guide = page.getByTestId("onboarding-guide");
      await expect(guide).toContainText("Type a message");
      await expect(page.getByText("You’d like help with: Keep track of orders")).toBeVisible();
      await expect(page.locator('[data-onboarding-target="starter"]')).toHaveCount(3);
      await captureScreenshot(page, testInfo, `03-chat-guide-${width}-${theme}`);

      await page.getByPlaceholder("Message Chief").fill("Help me make an order checklist.");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      const modelStep = guide.getByText("Open the list to connect an AI account.");
      const appStep = guide.getByText("Open the app catalog to connect an app your bot can use.");
      await expect(modelStep.or(appStep)).toBeVisible();
      if (await modelStep.isVisible()) await guide.getByRole("button", { name: "Skip" }).click();

      await expect(appStep).toBeVisible();
      await page.locator('[data-onboarding-target="app"]:visible').click();
      await expect(page.getByRole("dialog", { name: "Integrations" })).toBeVisible();
      await page.getByRole("button", { name: "Close integrations" }).click();
      await expect(guide).toContainText("Create a routine");
      await page.getByTestId("routine-create-button").click();
      const editor = page.getByTestId("side-panel");
      await expect(editor.getByLabel("Name")).toBeVisible();
      await editor.getByRole("button", { name: "Close", exact: true }).click();

      const computer = guide.getByText("Open the computer to see where your bot works.");
      await computer.waitFor({ state: "visible", timeout: 3500 }).catch(() => undefined);
      if (await computer.isVisible()) await guide.getByRole("button", { name: "Skip" }).click();
      await expect(guide).toBeHidden();

      if (width === 390) await page.getByRole("button", { name: "Open navigation" }).click();
      await page.getByTestId("user-menu-trigger").click();
      await page.getByRole("button", { name: "Restart the guide" }).click();
      await expect(guide).toBeVisible();
      await guide.getByRole("button", { name: "Exit guide" }).click();
      await expect(guide).toBeHidden();
    });
  }
}
