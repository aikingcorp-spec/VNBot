import { expect, test } from "@playwright/test";
import {
  captureScreenshot,
  completeOnboarding,
  signup,
  useExistingOnboarding,
} from "../helpers/helpers";

for (const width of [390, 1280]) {
  test(`show a setting, learn in chat, and review an MCP server at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await useExistingOnboarding(page);
    await signup(page, `guide-${width}-${Date.now()}@example.test`, "password12", "Example");
    await completeOnboarding(page);
    await page.evaluate(() => localStorage.setItem("rakazo.uiLocale", "vi"));
    await page.reload();
    const composer = page.getByTestId("composer-bar").locator("textarea");
    const guide = page.getByTestId("feature-list");
    const topic = (name: string) => guide.locator(`[data-topic="${name}"]`);
    const shot = async (name: string) => {
      for (const theme of ["light", "dark"]) {
        await page.evaluate((value) => {
          document.documentElement.dataset.theme = value;
        }, theme);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await captureScreenshot(page, testInfo, `${width}-${name}-${theme}`);
      }
    };
    const openGuide = async () => {
      if (width === 390) await page.getByRole("button", { name: "Mở thanh điều hướng" }).click();
      await page.getByTestId("user-menu-trigger").click();
      await page.getByTestId("button-guide-menu").click();
      await expect(guide).toBeVisible();
    };
    const ring = async (name: string) => {
      const target = page.locator(`[data-show-me="${name}"]`);
      await expect(target).toBeInViewport({ ratio: 0.95 });
      await expect(target).toHaveCSS("outline-width", "2px");
      await expect(target).toHaveCSS("outline-style", "solid");
      return target;
    };
    await composer.fill("Bật bộ chọn mô hình ở thanh chat thế nào?");
    await composer.press("Enter");
    const button = page
      .getByTestId("message-bot-bubble")
      .getByRole("button", { name: "Chọn mô hình trong khung chat" });
    await expect(button).toBeVisible({ timeout: 15000 });
    await shot("reply");
    await button.press("Enter");
    const row = await ring("general.model-picker-in-chat");
    const picker = row.getByTestId("composer-model-picker-toggle");
    await expect(picker).toBeFocused();
    const initial = await picker.getAttribute("aria-checked");
    await shot("picker");
    expect(await picker.getAttribute("aria-checked")).toBe(initial);
    await page.keyboard.press("Escape");
    await expect(guide).toHaveCount(0);
    const sends: string[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/rpc/threads/send")) sends.push(request.url());
    });
    await openGuide();
    await shot("features");
    // The bot walks through every basic button, each ringed and none of it covered by the bubble.
    await guide.getByRole("button", { name: "Dẫn tôi đi: Cơ bản" }).click();
    const tour = page.locator("[data-tour]");
    const arrived = () =>
      tour.evaluate((el) => Promise.allSettled(el.getAnimations().map((move) => move.finished)));
    /** Presses the ringed button until what the step is about is open. */
    const follow = async (id: string) => {
      const next = tour.getByRole("button", { name: /^(Tiếp|Xong)$/ });
      const ringed = page.locator(`[data-tour-ring="${id}"]`);
      for (let press = 0; press < 8; press++) {
        await expect(ringed).toBeVisible();
        await arrived();
        // Read first: a place that opens from here on counts as the change waited for below.
        const said = await tour.textContent();
        if (await next.isVisible()) return next;
        await captureScreenshot(page, testInfo, `${width}-tour-${id}-press-${press}`);
        // What it rings may be opening just now; then the next look finds it.
        const box = await ringed.boundingBox();
        if (!box) continue;
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await expect.poll(() => tour.textContent()).not.toBe(said);
      }
      throw new Error(`the walk never reached ${id}`);
    };
    for (const [index, id] of ["message", "model", "bot", "app", "routine"].entries()) {
      await expect(tour).toHaveAttribute("data-tour", id);
      await expect(tour).toContainText(`${index + 1}/5`);
      const next = await follow(id);
      await expect(tour).toBeInViewport({ ratio: 1 });
      await shot(`tour-${id}`);
      await next.click();
    }
    await expect(tour).toHaveAttribute("data-tour", "end");
    await shot("tour-end");
    // The advanced walk goes on from there; how many buttons it has depends on what is allowed.
    await tour.getByRole("button", { name: "Nâng cao", exact: true }).click();
    const walked: string[] = [];
    while (walked.length < 8) {
      await expect(tour).not.toHaveAttribute("data-tour", walked.at(-1) ?? "end");
      const id = (await tour.getAttribute("data-tour"))!;
      if (id === "end") break;
      walked.push(id);
      const next = await follow(id);
      await expect(tour).toBeInViewport({ ratio: 1 });
      await captureScreenshot(page, testInfo, `${width}-tour-${id}`);
      await next.click();
    }
    expect(walked.slice(0, 4)).toEqual(["skills", "mcp", "memory", "confirmations"]);
    await tour.getByRole("button", { name: "Đóng", exact: true }).click();
    await expect(tour).toHaveCount(0);
    await openGuide();
    await expect(topic("routine")).toHaveAttribute("data-seen", "true");
    await topic("message").click();
    await expect(guide).toHaveCount(0);
    await ring("message");
    await openGuide();
    await expect(topic("message")).toHaveAttribute("data-seen", "true");
    await topic("bot").click();
    await ring("bot");
    await page.keyboard.press("Escape");
    await openGuide();
    await expect(topic("bot")).toHaveAttribute("data-seen", "true");
    await topic("memory").press("Enter");
    await ring("memory");
    await shot("memory");
    await page.keyboard.press("Escape");
    await openGuide();
    await expect(topic("memory")).toHaveAttribute("data-seen", "true");
    await page.keyboard.press("Escape");
    await expect(guide).toHaveCount(0);
    await shot("chat");
    expect(sends).toHaveLength(0);
    await composer.fill("Thêm máy chủ MCP mẫu Example giúp mình.");
    await composer.press("Enter");
    const card = page.getByTestId("mcp-approval-card");
    await expect(card).toBeVisible({ timeout: 15000 });
    await expect(card.getByRole("button", { name: "Xem lại và nhập khóa" })).toBeVisible();
    await expect(page.locator("[data-reply-slot]")).toBeHidden();
    await shot("card");
    await card.getByRole("button", { name: "Xem lại và nhập khóa" }).click();
    const endpoint = await ring("mcp");
    await expect(endpoint.locator("#mcp-endpoint")).toBeFocused();
    await expect(page.locator("#mcp-name")).toHaveValue("Example");
    await expect(page.locator("#mcp-endpoint")).toHaveValue("https://192.0.2.1/mcp");
    await expect(page.locator("#mcp-secret")).toHaveAttribute("type", "password");
    await expect(page.locator("#mcp-secret")).toHaveValue("");
    await shot("mcp");
    let saved = false;
    await page.route("**/rpc/mcp/servers/update", async (route) => {
      saved = route.request().postDataJSON().json.config.secret === "sample-value";
      await route.fulfill({ json: { json: {} } });
    });
    await page.locator("#mcp-secret").fill("sample-value");
    await page.getByRole("button", { name: "Lưu", exact: true }).click();
    await expect.poll(() => saved).toBe(true);
    await expect(page.getByTestId("mcp-servers")).toHaveCount(0);
    await expect(card).toBeVisible();
    expect(sends).toHaveLength(1);
    await expect(page.getByTestId("transcript")).not.toContainText("sample-value");
  });
}
