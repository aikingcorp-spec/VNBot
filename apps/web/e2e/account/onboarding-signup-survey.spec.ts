import { expect, test } from "@playwright/test";
import { captureScreenshot, signup } from "../helpers/helpers";

for (const width of [390, 1280]) {
  for (const theme of ["light", "dark"]) {
    test(`new account completes first-day onboarding at ${width}px in ${theme} mode`, async ({
      page,
    }, testInfo) => {
      const locale = width === 390 && theme === "dark" ? "vi" : "en";
      const label = (en: string, vi: string) => (locale === "en" ? en : vi);
      const shot = (screen: string) =>
        captureScreenshot(page, testInfo, `first-day-${width}-${theme}-${locale}-${screen}`);
      await page.setViewportSize({ width, height: 844 });
      await page.addInitScript(
        ({ appearance, language }) => {
          localStorage.setItem("rakazo.uiAppearance", appearance);
          localStorage.setItem("rakazo.uiLocale", language);
        },
        { appearance: theme, language: locale },
      );

      for (const path of ["me", "bootstrap"] as const) {
        await page.route(`**/rpc/${path}`, async (route) => {
          const response = await route.fetch();
          const body = (await response.json()) as { json?: Record<string, unknown> };
          const me = path === "me" ? body.json : body.json?.me;
          if (me)
            Object.assign(me, {
              needsModel: false,
              sandboxProvider: "docker",
            });
          await route.fulfill({ response, json: body });
        });
      }

      const submitted: unknown[] = [];
      await page.route("**/rpc/onboarding/signupSurvey", async (route) => {
        submitted.push((route.request().postDataJSON() as { json: unknown }).json);
        await route.continue();
      });

      await signup(
        page,
        `first-day-${width}-${theme}-${Date.now()}@rakazo.test`,
        "password12",
        "Demo User",
      );
      const interview = page.getByTestId("signup-interview");
      const question = (en: string, vi: string) =>
        interview.getByRole("heading", { name: label(en, vi) });

      await expect(
        question("What would you like VNBot to help with?", "Bạn muốn VNBot giúp việc gì?"),
      ).toBeVisible();
      await expect(interview).toContainText(label("Question 1 of 3", "Câu 1/3"));
      await shot("01-interview-role");

      await interview
        .getByRole("button", { name: label("Run my shop", "Quản lý cửa hàng"), exact: true })
        .click();
      await expect(
        question("Where did you hear about VNBot?", "Bạn biết đến VNBot qua đâu?"),
      ).toBeVisible();
      await page.reload();
      await expect(
        question("Where did you hear about VNBot?", "Bạn biết đến VNBot qua đâu?"),
      ).toBeVisible();
      await shot("02-interview-source");

      await interview.getByRole("button", { name: "Facebook", exact: true }).click();
      await expect(
        question(
          "Share a link to your shop or company.",
          "Cho Chief xin link cửa hàng hoặc công ty của bạn.",
        ),
      ).toBeVisible();
      await interview
        .getByLabel(
          label(
            "Website, Facebook, Google Maps, Shopee, or TikTok link",
            "Link website, Facebook, Google Maps, Shopee hoặc TikTok",
          ),
        )
        .fill("https://shop.example.com");
      await shot("03-interview-link");

      await interview.getByTestId("first-day-start").click();
      await expect
        .poll(() => submitted)
        .toEqual([
          {
            role: "shop",
            source: "Facebook",
            businessUrl: "https://shop.example.com/",
          },
        ]);

      await page.waitForURL(/\/app\//, { timeout: 20_000 });
      await expect(page.getByTestId("onboarding-guide")).toHaveCount(0);
      await expect(page.getByTestId("transcript")).toBeVisible();

      if (width === 1280) {
        await expect(page.getByTestId("side-panel")).toBeVisible();
      }
      await shot("04-first-day-working");

      await expect(
        page.getByText(
          label("What would you like Chief to set up next?", "Bạn muốn Chief làm tiếp việc nào?"),
        ),
      ).toBeVisible({ timeout: 20_000 });
      await expect(
        page.getByRole("button", {
          name: label("Create bot: Customer care", "Tạo bot Chăm sóc khách hàng"),
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", {
          name: label(
            "Send a short report every morning at 8:00",
            "Gửi báo cáo ngắn mỗi sáng 8:00",
          ),
        }),
      ).toBeVisible();
      // The internal briefing must never appear in the customer's visible chat message.
      await expect(page.getByTestId("transcript")).not.toContainText("VNBot first-day briefing");
      await expect(page.getByTestId("transcript")).not.toContainText("<untrusted_business_data>");
      await expect(page.getByTestId("transcript")).toContainText(
        label(
          "Here is my shop: shop.example.com. Chief, please take a look and help me get started.",
          "Đây là cửa hàng của mình: shop.example.com. Chief tìm hiểu giúp mình nhé.",
        ),
      );
      await shot("05-first-day-reported");

      if (width === 390) {
        await page
          .getByRole("button", { name: label("Open navigation", "Mở thanh điều hướng") })
          .click();
      }
      await page.getByTestId("user-menu-trigger").click();
      await page
        .getByRole("button", { name: label("Restart the guide", "Xem lại hướng dẫn") })
        .click();
      await expect(page.getByTestId("onboarding-guide")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("onboarding-guide")).toBeHidden();
    });
  }
}

test("new account skips first-day research with Later and gets the welcome card without the guide", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.addInitScript(() => {
    localStorage.setItem("rakazo.uiLocale", "en");
  });
  for (const path of ["me", "bootstrap"] as const) {
    await page.route(`**/rpc/${path}`, async (route) => {
      try {
        const response = await route.fetch();
        const body = (await response.json()) as { json?: Record<string, unknown> };
        const me = path === "me" ? body.json : body.json?.me;
        if (me) Object.assign(me, { needsModel: false });
        await route.fulfill({ response, json: body });
      } catch {
        // A page change drops the read it had in flight; the next page asks again.
        await route.abort().catch(() => {});
      }
    });
  }
  const submitted: unknown[] = [];
  await page.route("**/rpc/onboarding/signupSurvey", async (route) => {
    submitted.push((route.request().postDataJSON() as { json: unknown }).json);
    await route.continue();
  });
  let startedFirstDay = false;
  await page.route("**/rpc/onboarding/startFirstDay", async (route) => {
    startedFirstDay = true;
    await route.continue();
  });

  await signup(page, `skip-first-day-${Date.now()}@rakazo.test`, "password12", "Skip User");
  const interview = page.getByTestId("signup-interview");
  await interview.getByRole("button", { name: "Run my shop", exact: true }).click();
  await interview.getByRole("button", { name: "Zalo", exact: true }).click();
  await interview.getByTestId("first-day-skip").click();

  await expect.poll(() => submitted).toEqual([{ role: "shop", source: "Zalo" }]);
  await page.waitForURL(/\/app\//, { timeout: 20_000 });
  expect(startedFirstDay).toBe(false);
  await expect(page.locator('[data-onboarding-target="starter"]')).toHaveCount(3);
  await expect(page.getByTestId("onboarding-guide")).toHaveCount(0);
  await captureScreenshot(page, testInfo, "first-day-skip-welcome-card");
});
