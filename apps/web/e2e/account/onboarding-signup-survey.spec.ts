import { expect, test } from "@playwright/test";
import type { BillingStatus } from "@rakazo/contracts";
import { captureScreenshot, signup } from "../helpers/helpers";

const billing: BillingStatus = {
  access: true,
  canManage: true,
  creditPurchasesEnabled: true,
  funding: null,
  balanceUsd: 0,
  trialAvailable: false,
  trialDays: 0,
  state: "active",
  price: null,
  seats: 1,
  trialEndsAt: null,
  currentPeriodEndsAt: null,
  cancelAtPeriodEnd: false,
  hasCustomer: true,
};

for (const width of [390, 1280]) {
  for (const theme of ["light", "dark"]) {
    test(`new account takes the guided path at ${width}px in ${theme} mode`, async ({
      page,
    }, testInfo) => {
      const locale = width === 390 && theme === "dark" ? "vi" : "en";
      const label = (en: string, vi: string) => (locale === "en" ? en : vi);
      const shot = (screen: string) =>
        captureScreenshot(page, testInfo, `onboarding-${width}-${theme}-${locale}-${screen}`);
      await page.setViewportSize({ width, height: 844 });
      await page.addInitScript(
        ({ appearance, language }) => {
          localStorage.setItem("rakazo.uiAppearance", appearance);
          localStorage.setItem("rakazo.uiLocale", language);
        },
        { appearance: theme, language: locale },
      );

      // Enable the optional guide stops with fixtures. The scripted bot still handles the send.
      await page.route("**/api/auth/capabilities", async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
      });
      for (const path of ["me", "bootstrap"] as const) {
        await page.route(`**/rpc/${path}`, async (route) => {
          const response = await route.fetch();
          const body = (await response.json()) as { json?: Record<string, unknown> };
          const me = path === "me" ? body.json : body.json?.me;
          if (me)
            Object.assign(me, {
              needsModel: true,
              billingEnabled: true,
              sandboxProvider: "docker",
            });
          await route.fulfill({ response, json: body });
        });
      }
      await page.route("**/rpc/billing/status", (route) =>
        route.fulfill({ json: { json: billing } }),
      );
      const submitted: unknown[] = [];
      await page.route("**/rpc/onboarding/signupSurvey", async (route) => {
        submitted.push((route.request().postDataJSON() as { json: unknown }).json);
        await route.continue();
      });

      await signup(
        page,
        `onboarding-${width}-${theme}-${Date.now()}@rakazo.test`,
        "password12",
        "Demo User",
      );
      const interview = page.getByTestId("signup-interview");
      const question = (en: string, vi: string) =>
        interview.getByRole("heading", { name: label(en, vi) });
      await expect(
        question("Which best describes your work?", "Bạn đang làm công việc gì?"),
      ).toBeVisible();
      await expect(interview).toContainText(label("Question 1 of 3", "Câu 1/3"));
      await shot("01-interview-role");
      await interview
        .getByRole("button", { name: label("Shop owner", "Chủ cửa hàng"), exact: true })
        .click();
      await expect(question("How do you work?", "Bạn làm việc như thế nào?")).toBeVisible();
      await page.reload();
      await expect(question("How do you work?", "Bạn làm việc như thế nào?")).toBeVisible();
      await shot("02-interview-team");
      await interview
        .getByRole("button", {
          name: label("I work with a small team", "Mình làm cùng một nhóm nhỏ"),
        })
        .click();
      await expect(
        question("What do you most want VNBot to help with?", "Bạn muốn VNBot giúp điều gì nhất?"),
      ).toBeVisible();
      await interview
        .getByLabel(label("Something else you want help with", "Việc khác bạn muốn bot giúp"))
        .fill(label("Keep track of orders", "Theo dõi đơn hàng"));
      await shot("03-interview-goal");
      await interview
        .getByRole("button", { name: label("Continue", "Tiếp tục"), exact: true })
        .click();
      await expect(
        question("How would you like to get started?", "Bạn muốn bắt đầu như thế nào?"),
      ).toBeVisible();
      await shot("04-mode-choice");

      await interview
        .getByRole("button", { name: label("Guide me step by step", "Hướng dẫn từng bước") })
        .click();
      await expect
        .poll(() => submitted)
        .toEqual([
          {
            role: "shop",
            teamSize: "2-10",
            reason: label("Keep track of orders", "Theo dõi đơn hàng"),
          },
        ]);
      const guide = page.getByTestId("onboarding-guide");
      const step = async (id: string, image: string) => {
        await expect(guide).toHaveAttribute("data-step", id);
        await shot(image);
      };
      const skip = guide.getByRole("button", { name: label("Skip", "Bỏ qua"), exact: true });
      await step("model", "05-guide-ai");
      await expect(guide).toContainText(label("Step 1 of 6", "Bước 1/6"));
      await skip.click();

      // Skipping the AI step omits the message step and updates the total count.
      await step("app", "08-guide-app");
      await expect(guide).toContainText(label("Step 2 of 5", "Bước 2/5"));
      await expect(
        page.getByText(
          label(
            "You’d like help with: Keep track of orders",
            "Bạn muốn bot giúp: Theo dõi đơn hàng",
          ),
        ),
      ).toBeVisible();
      await expect(page.locator('[data-onboarding-target="starter"]')).toHaveCount(3);
      await page.locator('[data-onboarding-target="app"]:visible').click();
      await expect(
        page.getByRole("dialog", { name: label("Integrations", "Tích hợp") }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: label("Close integrations", "Đóng mục tích hợp") })
        .click();

      await step("routine", "09-guide-routine");
      const create = page.getByTestId("routine-create-button");
      await expect(create).toHaveCount(1);
      await create.click();
      const editor = page.getByTestId("side-panel");
      await expect(editor.getByLabel(label("Name", "Tên"), { exact: true })).toBeVisible();
      await editor.getByRole("button", { name: label("Close", "Đóng"), exact: true }).click();

      await step("computer", "10-guide-computer");
      await skip.click();
      await step("credits", "11-guide-credits");
      await skip.click();
      await expect(guide).toBeHidden();
      await page
        .getByTestId("user-settings")
        .getByRole("button", {
          name: label("Close user settings", "Đóng cài đặt người dùng"),
          exact: true,
        })
        .click();
      await expect(page.getByTestId("user-settings")).toBeHidden();
      await expect(page.getByTestId("transcript")).toBeVisible();
      await shot("12-guide-finished");

      if (width === 390)
        await page
          .getByRole("button", { name: label("Open navigation", "Mở thanh điều hướng") })
          .click();
      await page.getByTestId("user-menu-trigger").click();
      await page
        .getByRole("button", { name: label("Restart the guide", "Xem lại hướng dẫn") })
        .click();
      await expect(guide).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(guide).toBeHidden();
    });
  }
}

test("new account explores on its own from the interview to the first chat", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.addInitScript(() => {
    localStorage.setItem("rakazo.uiLocale", "en");
  });
  for (const path of ["me", "bootstrap"] as const) {
    await page.route(`**/rpc/${path}`, async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { json?: Record<string, unknown> };
      const me = path === "me" ? body.json : body.json?.me;
      if (me) Object.assign(me, { needsModel: true });
      await route.fulfill({ response, json: body });
    });
  }
  const submitted: unknown[] = [];
  await page.route("**/rpc/onboarding/signupSurvey", async (route) => {
    submitted.push((route.request().postDataJSON() as { json: unknown }).json);
    await route.continue();
  });

  await signup(page, `explore-${Date.now()}@rakazo.test`, "password12", "Explorer");
  const interview = page.getByTestId("signup-interview");
  await interview.getByRole("button", { name: "Shop owner", exact: true }).click();
  await interview.getByRole("button", { name: "I work alone" }).click();
  await interview.getByLabel("Something else you want help with").fill("Keep track of orders");
  await interview.getByRole("button", { name: "Continue", exact: true }).click();
  await interview.getByRole("button", { name: "Explore on my own" }).click();

  await expect
    .poll(() => submitted)
    .toEqual([{ role: "shop", teamSize: "1", reason: "Keep track of orders" }]);
  await expect(page).toHaveURL(/\/onboarding\/model\?.*mode=explore/);
  await page.reload();
  await page.getByTestId("onboarding-model-skip").click();
  await page.waitForURL(/\/app\//, { timeout: 20_000 });
  await expect(page.getByText("You’d like help with: Keep track of orders")).toBeVisible();
  await expect(page.locator('[data-onboarding-target="starter"]')).toHaveCount(3);
  await expect(page.getByTestId("onboarding-guide")).toHaveCount(0);
});
