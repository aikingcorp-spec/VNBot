// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { Page, TestInfo } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, rpc, signup } from "../../helpers/helpers";

async function captureConnection(page: Page, testInfo: TestInfo, role: "owner" | "member") {
  // The E2E deployment has an offline meeting provider for other specs. Preserve the role
  // returned by the API and show the same connection dialog without a deployment provider.
  await page.route("**/rpc/meetings/list", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    expect(body.json.connection.canManage).toBe(role === "owner");
    await route.fulfill({
      response,
      json: { ...body, json: { ...body.json, enabled: false, calendarAvailable: false } },
    });
  });

  for (const width of [1280, 390]) {
    for (const theme of ["light", "dark"]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await page.evaluate((appearance) => {
        localStorage.setItem("rakazo.uiAppearance", appearance);
        localStorage.setItem("rakazo.uiLocale", "vi");
      }, theme);
      await page.reload();
      await page.getByRole("button", { name: "Cuộc họp", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Cuộc họp", exact: true });
      if (role === "owner") {
        await expect(
          dialog.getByText("Kết nối Recall.ai để bot có thể tham gia cuộc họp."),
        ).toBeVisible();
        await expect(dialog.getByLabel("Khóa API", { exact: true })).toBeVisible();
        await expect(dialog.getByRole("link", { name: "Lấy khóa API" })).toHaveAttribute(
          "href",
          /\/dashboard\/developers\/api-keys$/,
        );
      } else {
        await expect(
          dialog.getByText("Hãy nhờ chủ Không gian kết nối tính năng họp."),
        ).toBeVisible();
        await expect(dialog.getByLabel("Khóa API", { exact: true })).toHaveCount(0);
      }
      await expect(dialog.getByText(/Auto-join|Tự động tham gia/)).toHaveCount(0);
      await captureScreenshot(page, testInfo, `meetings-${role}-${theme}-${width}`);
    }
  }
}

test("owners can set up a meeting connection and members see who can connect it", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const stamp = Date.now();
  await signup(page, `owner-${stamp}@meeting.example.test`, "password12", "Meeting Owner");
  await completeOnboarding(page);
  // A person's own assistant stays private, so the member opens a bot made for the Space.
  const { id: botId } = await rpc<{ id: string }>(page, "bots/create", {
    name: "Scout",
    computerMode: "team",
  });
  const { current } = await rpc<{ current: { id: string } }>(page, "spaces/list", {});
  const { url } = await rpc<{ url: string }>(page, "spaces/invites/create", {
    spaceId: current.id,
  });
  await captureConnection(page, testInfo, "owner");

  const memberContext = await browser.newContext({ baseURL });
  try {
    const member = await memberContext.newPage();
    await signup(member, `member-${stamp}@meeting.example.test`, "password12", "Meeting Member");
    await completeOnboarding(member);
    await member.goto(new URL(url).pathname);
    await member.getByRole("button", { name: "Join", exact: true }).click();
    await member.waitForURL(/\/app/);
    await member.locator(`[data-roster-bot-id="${botId}"]`).click();
    await captureConnection(member, testInfo, "member");
  } finally {
    await memberContext.close();
  }
});
