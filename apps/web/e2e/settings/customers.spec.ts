import { expect, test } from "@playwright/test";
import type { Bot, CustomerChat, CustomerMessage } from "@rakazo/contracts";
import { captureScreenshot, completeOnboarding, rpc, signup } from "../helpers/helpers";

test("the owner reads a customer's chat, takes it over and gives it back", async ({
  page,
}, testInfo) => {
  await signup(page, `customers-${Date.now()}@rakazo.test`, "password12", "Shop Owner");
  await completeOnboarding(page);
  const [bot] = await rpc<Bot[]>(page, "bots/list", undefined);
  const now = Date.now();
  const chat = (id: string, name: string, preview: string, minutes: number): CustomerChat => ({
    id,
    provider: "zalo~sample",
    name,
    botId: bot!.id,
    botName: bot!.name,
    preview,
    unread: minutes < 5,
    paused: false,
    updatedAt: new Date(now - minutes * 60_000).toISOString(),
  });
  const chats = [
    chat("c1", "Lan Anh", "Áo này còn size M không ạ?", 2),
    chat("c2", "Minh Quân", "Cảm ơn shop", 45),
  ];
  const line = (seq: number, from: CustomerMessage["from"], text: string): CustomerMessage => ({
    id: `m${seq}`,
    seq,
    from,
    blocks: [{ kind: "text", text }],
    createdAt: new Date(now - (10 - seq) * 60_000).toISOString(),
  });
  const messages = [
    line(1, "customer", "Shop ơi cho mình hỏi áo khoác xanh"),
    line(2, "bot", "Dạ áo khoác xanh còn **size M và L**, giá 245.000 đ ạ."),
    line(3, "customer", "Áo này còn size M không ạ?"),
  ];
  await page.route("**/rpc/messaging/customers/*", async (route) => {
    const name = new URL(route.request().url()).pathname.split("/").at(-1)!;
    const input = route.request().postDataJSON()?.json ?? {};
    const row = chats.find(({ id }) => id === input.chatId);
    if (name === "setPaused") row!.paused = input.paused;
    if (name === "reply") messages.push({ ...line(4, "shop", input.text), delivery: "failed" });
    const answer =
      name === "list"
        ? chats
        : name === "setPaused"
          ? row
          : name === "reply"
            ? row
            : { messages, olderCursor: null };
    await route.fulfill({ json: { json: answer } });
  });
  await page.evaluate(() => localStorage.setItem("rakazo.uiLocale", "vi"));
  await page.goto("/app/customers");
  const view = page.getByTestId("customers-page");
  await expect(view.getByTestId("customer-row")).toHaveCount(2);
  await view.getByRole("button", { name: /Lan Anh/ }).click();
  await expect(view.getByTestId("customer-messages")).toContainText("245.000 đ");
  const answering = view.getByTestId("customer-answering");
  await expect(answering.getByRole("status")).toContainText("đang trả lời khách này");
  await captureScreenshot(page, testInfo, "customers");
  await answering.getByRole("button", { name: "Để mình trả lời", exact: true }).click();
  await expect(answering.getByRole("status")).toContainText("Bạn đang trả lời khách này");
  await expect(view.getByTestId("customer-row").first()).toContainText("Bạn trả lời");
  await answering.getByRole("textbox").fill("Dạ còn 2 cái size M, em giữ cho chị nha");
  await answering.getByRole("textbox").press("Enter");
  await expect(view.locator('[data-from="shop"]')).toContainText("em giữ cho chị nha");
  await expect(answering.getByRole("textbox")).toHaveValue("");
  await captureScreenshot(page, testInfo, "customers-taken-over");
  await answering.getByRole("button", { name: "Cho bot trả lời tiếp", exact: true }).click();
  await expect(answering.getByRole("button", { name: "Để mình trả lời" })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "customers-phone-chat");
  await view.getByRole("button", { name: "Quay lại danh sách khách", exact: true }).click();
  await expect(view.getByTestId("customer-row").first()).toBeVisible();
  await captureScreenshot(page, testInfo, "customers-phone-list");
});
