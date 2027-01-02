import { expect, test } from "@playwright/test";
import { captureScreenshot, signup } from "../helpers/helpers";

for (const width of [390, 1280]) {
  test(`wake the bot, choose a job and decline suggestions at ${width}px in Vietnamese`, async ({
    browser,
  }, testInfo) => {
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      viewport: { width, height: 844 },
      reducedMotion: width === 390 ? "reduce" : "no-preference",
      recordVideo: { dir: testInfo.outputPath("wake-video") },
    });
    const page = await context.newPage();
    const video = page.video();
    const altAppearance = width === 390 ? "light" : "dark";
    const shot = (name: string) => captureScreenshot(page, testInfo, `${width}-${name}`);
    const shotBoth = async (name: string) => {
      // Test reflow at phone width and the effective desktop viewport at 200% zoom.
      await page.setViewportSize(
        width === 390 ? { width: 360, height: 800 } : { width: 640, height: 422 },
      );
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        name,
      ).toBe(true);
      await page.setViewportSize({ width, height: 844 });
      await shot(name);
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
        localStorage.setItem("rakazo.uiAppearance", theme);
      }, altAppearance);
      await shot(`${name}-${altAppearance}`);
      await page.evaluate(
        (theme) => {
          document.documentElement.dataset.theme = theme;
          localStorage.setItem("rakazo.uiAppearance", theme);
        },
        width === 390 ? "dark" : "light",
      );
    };
    const heading = (name: string) => page.getByRole("heading", { name, exact: true });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    let connected = false;
    let attempted = 0;
    await page.addInitScript(
      (appearance) => {
        localStorage.setItem("rakazo.uiAppearance", appearance);
        localStorage.setItem("rakazo.uiLocale", "vi");
      },
      width === 390 ? "dark" : "light",
    );
    for (const path of ["me", "bootstrap"] as const) {
      await page.route(`**/rpc/${path}`, async (route) => {
        try {
          const response = await route.fetch();
          type Account = { needsGuidedOnboarding?: boolean; needsModel?: boolean };
          const body = (await response.json()) as { json?: Account & { me?: Account } };
          const me = path === "me" ? body.json : body.json?.me;
          if (me?.needsGuidedOnboarding) me.needsModel = !connected;
          await route.fulfill({ response, json: body });
        } catch {
          // A page change drops the read it had in flight; the next page asks again.
          await route.abort().catch(() => {});
        }
      });
    }
    await page.route("**/rpc/models/connect", async (route) => {
      attempted += 1;
      connected = true;
      await route.fulfill({ json: { json: { ok: true } } });
    });
    const submitted: unknown[] = [];
    await page.route("**/rpc/onboarding/signupSurvey", async (route) => {
      submitted.push(route.request().postDataJSON().json);
      await route.continue();
    });
    try {
      await signup(page, `wake-${width}-${Date.now()}@example.test`, "password12", "Demo User");
      await page.evaluate(() => {
        sessionStorage.setItem("first-walk", "wanted");
        for (const key of Object.keys(localStorage))
          if (key.startsWith("rakazo:tour-offered:")) localStorage.removeItem(key);
      });
      const wake = button("Đánh thức bot của bạn");
      await expect(wake).toBeFocused();
      await shotBoth("01-asleep");
      await wake.press("Enter");
      await expect(heading("Ví dụ: đội bot của một cửa hàng đang làm việc")).toBeVisible();
      await expect(page.getByText("Bàn gỗ sồi bốn người còn không shop?")).toBeVisible();
      await shot("02-example");
      await button("Đồng ý").click({ timeout: 15_000 });
      await expect(button("Lập đội cho mình")).toBeVisible({ timeout: 15_000 });
      await shotBoth("02b-example-card");
      await button("Lập đội cho mình").click();
      await expect(heading("Bot cần một gói AI để làm việc")).toBeVisible();
      const bodyText = await page.locator("body").textContent();
      expect(bodyText).not.toMatch(/gói Gói/i);
      expect(bodyText).not.toContain("mã kết nối");
      await shotBoth("03-account");
      await button("Mình chưa có gói AI nào").click();
      await expect(heading("Chọn gói AI cho bot")).toBeVisible();
      await expect(button("Xem các AI khác")).toBeVisible();
      await shotBoth("04-no-account");
      expect(attempted).toBe(0);
      await button("Xem các AI khác").click();
      await expect(heading("Kết nối tài khoản AI của bạn")).toBeVisible();
      await shot("05-providers");
      const subscriptions = page.getByRole("button", { name: /^Gói đăng ký / });
      await expect(subscriptions.first()).toBeVisible();
      expect(
        await subscriptions.evaluateAll((buttons) =>
          buttons.every((button) =>
            Array.from(button.querySelectorAll("span")).every(
              (label) => label.scrollWidth <= label.clientWidth,
            ),
          ),
        ),
      ).toBe(true);
      await button("OpenAI API").click();
      await page.getByLabel(/API key|Khóa API|Khoá API|Khóa truy cập/i).fill("synthetic-key");
      await button("Tiếp tục").click();
      await expect(heading("Bot của bạn thức rồi!")).toBeVisible();
      await expect(page.getByTestId("wake-brain-node")).toHaveAttribute("data-lit", "true");
      await shotBoth("06-awake");
      await button("Tiếp tục").click();
      await expect(heading("Dạo này việc gì làm bạn tốn thời gian nhất?")).toBeVisible();
      await shotBoth("07-first-job");
      await page.getByRole("button", { name: /Việc cá nhân và gia đình/ }).click();
      await expect(heading("Bạn biết đến VNBot qua đâu?")).toBeVisible();
      await page.reload();
      await expect(heading("Bạn biết đến VNBot qua đâu?")).toBeVisible();
      await shot("08-referral");
      await button("Zalo").click();
      await expect.poll(() => submitted).toEqual([{ role: "personal", source: "Zalo" }]);
      await page.waitForURL(/\/app\//);
      const starters = page.locator('[data-onboarding-target="starter"]');
      await expect(starters).toHaveCount(3);
      await expect(page.getByTestId("onboarding-checklist")).toHaveCount(0);
      const next = page.getByRole("region", { name: "Gợi ý bước tiếp theo" });
      // The walk begins by itself with a real piece of work, and nothing else can be pressed.
      const tour = page.locator("[data-tour]");
      await expect(tour).toHaveAttribute("data-tour", "task");
      await expect(
        page.getByTestId("bot-settings-trigger").click({ timeout: 1000 }),
      ).rejects.toThrow();
      await shotBoth("09-starters");
      await page.getByRole("button", { name: /Lên thực đơn trong tuần/ }).click();
      await expect(page.getByText("done. i handled:", { exact: false }).last()).toContainText(
        "lên thực đơn",
      );
      await expect(tour).toHaveAttribute("data-tour", "result");
      await expect(tour).toContainText("Việc đầu tiên đã xong");
      await shotBoth("10a-tour-result");
      await page.reload();
      await expect(tour).toHaveAttribute("data-tour", "result");
      await tour.getByRole("button", { name: "Tiếp", exact: true }).click();
      await expect(tour).toHaveAttribute("data-tour", "model");
      await expect(tour.getByRole("button", { name: "Bỏ qua bước này" })).toBeVisible();
      await shotBoth("10b-tour-press");
      await tour.getByRole("button", { name: "Bỏ qua hết" }).click();
      await expect(tour).toHaveCount(0);
      // Another device knows nothing of this walk, and must not begin it again.
      await page.evaluate(() => {
        for (const key of Object.keys(localStorage))
          if (key.startsWith("rakazo:tour-offered:")) localStorage.removeItem(key);
      });
      await page.reload();
      await expect(next).toHaveCount(1);
      await expect(tour).toHaveCount(0);
      await expect(page.getByTestId("onboarding-checklist")).toHaveCount(0);
      await expect(
        page.getByText(
          "Bạn giúp mình lên thực đơn trong tuần nhé, thiếu gì thì hỏi mình một câu.",
          { exact: true },
        ),
      ).toBeVisible();
      await shotBoth("10-next-step");
      const composer = page.getByTestId("composer-bar").locator("textarea");
      if (width === 1280) {
        await next.getByRole("button", { name: "Góp ý cho bot" }).press("Enter");
        await expect(composer).toBeFocused();
        await expect(composer).toHaveValue("Lần sau bạn nhớ giúp mình ");
        await composer.press("End");
        await page.keyboard.insertText("ghi rõ khẩu phần nhé.");
        await composer.press("Enter");
        await expect(page.getByText("done. i handled:", { exact: false }).last()).toContainText(
          "ghi rõ khẩu phần nhé.",
        );
        await expect(next).toHaveCount(1);
      }
      await next.getByRole("button", { name: "Để sau" }).click();
      await expect(next).toHaveCount(0);
      for (const text of ["Giúp mình lên lịch đọc sách.", "Giúp mình sắp xếp ghi chú."]) {
        await composer.fill(text);
        await composer.press("Enter");
        await expect(page.getByText("done. i handled:", { exact: false }).last()).toContainText(
          text,
        );
        await expect(next).toHaveCount(1);
        await next.getByRole("button", { name: "Để sau" }).click();
      }
      await composer.fill("Giúp mình soạn danh sách việc nhà.");
      await composer.press("Enter");
      await expect(page.getByText("done. i handled:", { exact: false }).last()).toContainText(
        "Giúp mình soạn danh sách việc nhà.",
      );
      await expect(next).toHaveCount(0);
      await page.evaluate(() => localStorage.clear());
      await page.reload();
      await expect(page.getByTestId("transcript")).toBeVisible();
      await expect(next).toHaveCount(0);
      if (width === 390) {
        await page.getByRole("button", { name: "Mở thanh điều hướng" }).click();
      }
      await page.getByTestId("user-menu-trigger").click();
      await page.getByTestId("button-guide-menu").click();
      const guide = page.getByTestId("feature-list");
      await expect(guide.locator('[data-topic="message"]')).toBeVisible();
      await expect(guide.getByRole("heading", { name: "Nâng cao" })).toBeVisible();
      await shot("11-help-guide");
    } finally {
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await context.close();
      if (video)
        await testInfo.attach("wake-journey", {
          path: await video.path(),
          contentType: "video/webm",
        });
    }
  });
}
