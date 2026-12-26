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
          label(
            "A few blanks only you can answer so I can reply to customers accurately",
            "Có vài chỗ chỉ bạn mới biết để mình trả lời khách cho đúng",
          ),
        ),
      ).toBeVisible({ timeout: 20_000 });
      // No closing buttons yet: one thing at a time.
      await expect(
        page.getByRole("button", {
          name: label("Create bot: Customer care", "Tạo bot Chăm sóc khách hàng"),
        }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", {
          name: label(
            "Send a short report every morning at 8:00",
            "Gửi báo cáo ngắn mỗi sáng 8:00",
          ),
        }),
      ).toHaveCount(0);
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

      const offer = page.getByTestId("button-guide-offer");
      await expect(offer).toHaveCount(0);

      // Step 3: owner answers in chat -> Chief saves facts, shows before/after, asks about tone.
      const composer = page.getByTestId("composer-bar").locator("textarea");
      await composer.fill(
        label(
          "Delivery fee is 25k, returns within 7 days.",
          "Phí giao hàng 25k, đổi trả trong 7 ngày.",
        ),
      );
      await composer.press("Enter");
      await expect(
        page.getByText(
          label("Does this answer sound like you?", "Câu trả lời này có đúng giọng của bạn chưa?"),
        ),
      ).toBeVisible({ timeout: 20_000 });
      await expect(offer).toHaveCount(0);
      await expect(
        page.getByRole("button", {
          name: label(
            "Send a short report every morning at 8:00",
            "Gửi báo cáo ngắn mỗi sáng 8:00",
          ),
        }),
      ).toHaveCount(0);
      await shot("05b-follow-up-tone");

      // Step 4: owner corrects tone -> Chief rewrites, remembers, mentions Memory settings, shows closing buttons.
      await page
        .getByRole("button", { name: label("Friendlier", "Thân thiện hơn"), exact: true })
        .click();
      await expect(
        page.getByText(
          label("What would you like Chief to set up next?", "Bạn muốn Chief làm tiếp việc nào?"),
        ),
      ).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId("transcript")).toContainText(label("Memory", "Trí nhớ"));
      await expect(
        page.getByRole("button", {
          name: label("Create bot: Customer care", "Tạo bot Chăm sóc khách hàng"),
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", {
          name: label("Create bot: Weekly posts", "Tạo bot Lên bài hằng tuần"),
        }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", {
          name: label(
            "Send a short report every morning at 8:00",
            "Gửi báo cáo ngắn mỗi sáng 8:00",
          ),
        }),
      ).toBeVisible();
      await expect(offer).toHaveCount(0);
      await shot("06-closing-buttons");

      await page
        .getByRole("button", {
          name: label(
            "Send a short report every morning at 8:00",
            "Gửi báo cáo ngắn mỗi sáng 8:00",
          ),
        })
        .click();
      await expect(offer).toContainText(
        label("Want me to show you the main buttons?", "Mình chỉ bạn các nút chính nhé?"),
      );
      await shot("06b-guide-offer");
      await offer.getByRole("button", { name: label("Maybe later", "Để sau") }).click();
      await expect(offer).toHaveCount(0);
      await page.reload();
      await expect(page.getByTestId("transcript")).toBeVisible();
      await expect(offer).toHaveCount(0);

      if (width === 390) {
        await page
          .getByRole("button", { name: label("Open navigation", "Mở thanh điều hướng") })
          .click();
      }
      await page.getByTestId("user-menu-trigger").click();
      await page.getByTestId("button-guide-menu").click();
      const chooser = page.getByRole("dialog", {
        name: label("Button guide", "Hướng dẫn các nút"),
      });
      await chooser.getByRole("button", { name: label("Basic button guide", "Cơ bản") }).click();
      const spotlight = page.getByTestId("onboarding-guide");
      const skip = spotlight.getByRole("button", { name: label("Skip", "Bỏ qua") });
      await expect(spotlight).toHaveAttribute("data-step", "memory");
      await shot("07-basic-guide");
      await page.getByTestId("settings-nav-memory").click();
      await expect(page.getByTestId("memory-settings")).toBeVisible();
      await page
        .getByRole("button", { name: label("Close memory settings", "Đóng cài đặt trí nhớ") })
        .click();
      await expect(spotlight).toHaveAttribute("data-step", "app");
      await skip.click();
      await expect(spotlight).toHaveAttribute("data-step", "bot");
      const create = page.getByTestId("create-menu-trigger").filter({ visible: true });
      await create.click();
      await expect(page.getByTestId("bot-create-picker")).toBeVisible();
      await create.click();
      await expect(spotlight).toHaveAttribute("data-step", "routine");
      await skip.click();
      await offer
        .getByRole("button", {
          name: label("Explore the advanced guide", "Xem hướng dẫn nâng cao"),
        })
        .click();
      const model = page.locator('[data-testid="onboarding-guide"][data-step="model"]');
      const approvals = page.locator('[data-testid="onboarding-guide"][data-step="approvals"]');
      await expect(model.or(approvals)).toBeVisible();
      if (await model.isVisible()) await skip.click();
      await expect(approvals).toBeVisible();
      await shot("08-advanced-guide");
      await skip.click();
      await expect(spotlight).toHaveAttribute("data-step", "group");
      await skip.click();
      const workspace = page.locator('[data-testid="onboarding-guide"][data-step="workspace"]');
      const computer = page.locator('[data-testid="onboarding-guide"][data-step="computer"]');
      await expect(workspace.or(computer)).toBeVisible();
      if (await workspace.isVisible()) await skip.click();
      await expect(computer).toBeVisible();
      await skip.click();
      await expect(spotlight).toHaveAttribute("data-step", "credits");
      await skip.click();
      await expect(
        offer.getByRole("link", { name: label("Read the VNBot handbook", "Đọc Sổ tay VNBot") }),
      ).toBeVisible();
      await shot("09-guide-handbook");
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
      const response = await route.fetch();
      const body = (await response.json()) as { json?: Record<string, unknown> };
      const me = path === "me" ? body.json : body.json?.me;
      if (me) Object.assign(me, { needsModel: false });
      await route.fulfill({ response, json: body });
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
