// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { Bot, ZaloConnection, ZaloQr, ZaloStatus } from "@rakazo/contracts";
import { captureScreenshot, completeOnboarding, rpc, signup } from "../../helpers/helpers";

/** The connection service as the screen sees it; the service itself is tested on the server. */
async function serveZalo(page: Page, bots: Bot[]) {
  const sent: { name: string; input: Record<string, unknown> }[] = [];
  const connections: ZaloConnection[] = [];
  let qr: ZaloQr = {
    state: "waiting",
    image:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  };
  await page.route("**/rpc/messaging/zalo/*", async (route) => {
    const name = new URL(route.request().url()).pathname.split("/").at(-1)!;
    const input = route.request().postDataJSON()?.json ?? {};
    if (name !== "list" && name !== "pollQr") sent.push({ name, input });
    const row = connections.find(({ id }) => id === input.connectionId);
    if (name === "begin")
      connections.push({
        id: `zalo-${connections.length}`,
        way: input.way,
        botId: input.botId,
        status: input.way === "personal" ? "scan" : "setup",
        ...(input.way === "personal" && { audience: input.audience }),
        lastError: null,
      });
    if (name === "submit") Object.assign(row!, { status: "connected" });
    if (name === "changeBot") row!.botId = input.botId;
    if (name === "setAudience") row!.audience = input.audience;
    if (name === "disconnect") connections.splice(connections.indexOf(row!), 1);
    if (name === "pollQr" && qr.state === "done") Object.assign(row!, { status: "connected" });
    const status: ZaloStatus = {
      canManage: true,
      edition: "desktop",
      ways: [
        { way: "bot", unavailableReason: null },
        { way: "oa", unavailableReason: "public_address_required" },
        { way: "personal", unavailableReason: null },
      ],
      bots: bots.map(({ id, name }) => ({ id, name })),
      connections,
    };
    const answer = { list: status, pollQr: qr, disconnect: { ok: true } }[name];
    await route.fulfill({ json: { json: answer ?? row ?? connections.at(-1) } });
  });
  return {
    sent,
    scan: (state: ZaloQr["state"]) => (qr = { state }),
    pause: (lastError: ZaloConnection["lastError"]) =>
      Object.assign(connections[0]!, { status: "paused", lastError }),
  };
}

test("Zalo connects in three ways and one bot answers", async ({ page }, testInfo) => {
  await signup(page, `zalo-${Date.now()}@rakazo.test`, "password12", "Shop Owner");
  await completeOnboarding(page);
  const [bot] = await rpc<Bot[]>(page, "bots/list", undefined);
  const zalo = await serveZalo(page, [bot!]);
  await page.evaluate(() => localStorage.setItem("rakazo.uiLocale", "vi"));
  await page.reload();
  await page.getByRole("button", { name: "Kết nối ứng dụng", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tích hợp", exact: true });
  await expect(
    dialog.getByTestId("featured-connectors").getByRole("button").first(),
  ).toHaveAccessibleName("Thêm Zalo");
  await captureScreenshot(page, testInfo, "integrations-zalo-first");
  await dialog.getByRole("button", { name: "Thêm Zalo", exact: true }).click();
  const view = dialog.getByTestId("zalo-view");
  await expect(view.getByRole("radio", { name: /^Zalo Bot/ })).toBeChecked();
  await captureScreenshot(page, testInfo, "zalo-ways");

  // The official account needs a public address; a personal one is only advised against.
  const go = view.getByRole("button", { name: "Tiếp tục", exact: true });
  await view.getByText("Zalo OA", { exact: true }).click();
  await expect(go).toBeDisabled();
  await view.getByText("Zalo cá nhân", { exact: true }).click();
  await expect(view.getByTestId("zalo-advice")).toContainText("có thể bị khóa");
  // Friends and groups stay private unless the owner says otherwise.
  const audience = view.getByTestId("zalo-audience");
  await expect(audience.getByRole("radio").first()).toBeChecked();
  await expect(audience.getByRole("switch")).not.toBeChecked();
  await captureScreenshot(page, testInfo, "zalo-personal");
  await go.click();
  await expect(view.getByRole("img", { name: "Mã đăng nhập Zalo" })).toBeVisible();
  await captureScreenshot(page, testInfo, "zalo-qr");
  zalo.scan("scanned");
  await expect(view.getByText(/^Đã quét/)).toBeVisible();
  zalo.scan("done");
  const connected = view.getByTestId("zalo-connection");
  await expect(connected.getByText("Sẵn sàng trả lời", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "zalo-connected");
  await audience.getByRole("switch").click();
  await expect(audience.getByRole("switch")).toBeChecked();
  await connected.getByRole("button", { name: "Ngắt kết nối", exact: true }).click();
  await connected.getByRole("button", { name: "Ngắt luôn", exact: true }).click();
  await expect(connected).toHaveCount(0);

  await go.click();
  const code = view.getByLabel("Mã Zalo gửi cho bạn", { exact: true });
  await expect(view.getByRole("button", { name: "Kết nối Zalo", exact: true })).toBeDisabled();
  await code.fill("123:example-code");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "zalo-bot-phone");
  await view.getByRole("button", { name: "Kết nối Zalo", exact: true }).click();
  await expect(connected.getByText("Sẵn sàng trả lời", { exact: true })).toBeVisible();
  expect(zalo.sent.map(({ name }) => name)).toEqual([
    "begin",
    "setAudience",
    "disconnect",
    "begin",
    "submit",
  ]);
  expect(zalo.sent[0]!.input).toMatchObject({ audience: { people: "strangers", groups: false } });
  expect(zalo.sent.at(-1)!.input).toMatchObject({ way: "bot", token: "123:example-code" });

  // What a renewal brings back by itself is not something to connect again.
  zalo.pause("plan_ended");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload();
  await page.getByRole("button", { name: "Kết nối ứng dụng", exact: true }).click();
  await dialog
    .getByTestId("featured-connectors")
    .getByRole("button", { name: /Zalo/ })
    .first()
    .click();
  await expect(connected.getByText(/^Gói của bạn đã hết hạn/)).toBeVisible();
  await expect(connected.getByRole("button", { name: "Kết nối lại", exact: true })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "zalo-plan-ended");
});
