import { expect, test } from "@playwright/test";
import type {
  Bot,
  CustomerAction,
  CustomerChannel,
  CustomerChat,
  CustomerMessage,
} from "@rakazo/contracts";
import { DEFAULT_CUSTOMER_CARE } from "@rakazo/contracts";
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
    note: null,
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
  const channel: CustomerChannel = {
    id: "zalo/sample",
    provider: "zalo",
    botId: bot!.id,
    botName: bot!.name,
    connected: true,
    chats: 2,
    care: DEFAULT_CUSTOMER_CARE,
  };
  const action = (id: string, patch: Partial<CustomerAction>): CustomerAction => ({
    id,
    chatId: "c1",
    customer: "Lan Anh",
    provider: "zalo",
    botName: bot!.name,
    kind: "reply",
    status: "pending",
    reason: null,
    summary: "Mua 2 cái bớt cho chị nha em?",
    text: null,
    fileName: null,
    dueAt: null,
    createdAt: new Date(now - 3 * 60_000).toISOString(),
    ...patch,
  });
  let actions = [
    action("a1", { reason: "unlisted_price", text: "Dạ 2 cái em để chị 450.000 đ nha." }),
    action("a2", {
      chatId: "c2",
      customer: "Minh Quân",
      kind: "file",
      status: "sent",
      delivery: "sent",
      fileName: "Bảng giá.pdf",
      summary: "Bảng giá.pdf",
    }),
    action("a3", {
      kind: "file",
      status: "refused",
      reason: "not_allowed",
      summary: "Danh sách khách.xlsx",
    }),
  ];
  const decided: unknown[] = [];
  await page.route("**/rpc/messaging/customers/*", async (route) => {
    const name = new URL(route.request().url()).pathname.split("/").at(-1)!;
    const input = route.request().postDataJSON()?.json ?? {};
    const row = chats.find(({ id }) => id === input.chatId);
    if (name === "setPaused") row!.paused = input.paused;
    if (name === "reply") messages.push({ ...line(4, "shop", input.text), delivery: "failed" });
    if (name === "saveCare") channel.care = { ...channel.care, ...input.care };
    if (name === "decide") {
      decided.push(input);
      actions = actions.map((entry) =>
        entry.id === input.actionId ? { ...entry, status: "sent", text: input.text } : entry,
      );
    }
    const others: Record<string, unknown> = {
      channels: [channel],
      saveCare: channel,
      actions,
      decide: actions[0],
      pages: [],
    };
    const answer = others[name]
      ? others[name]
      : name === "list"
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
  const waiting = view.getByTestId("shop-waiting");
  await expect(waiting).toHaveCount(1);
  await expect(waiting).toContainText("Bot định báo giá hoặc ưu đãi bạn chưa cho");
  await expect(view.getByTestId("shop-journal")).toHaveCount(2);
  await captureScreenshot(page, testInfo, "shop-today");
  await waiting.getByRole("textbox").fill("Dạ 2 cái em bớt còn 470.000 đ ạ.");
  await waiting.getByRole("checkbox").click();
  await waiting.getByRole("button", { name: "Gửi khách", exact: true }).click();
  await expect(waiting).toHaveCount(0);
  expect(decided).toEqual([
    { actionId: "a1", send: true, text: "Dạ 2 cái em bớt còn 470.000 đ ạ.", remember: true },
  ]);

  await view.getByRole("tab", { name: "Cách chăm khách" }).click();
  await view.getByRole("textbox", { name: /biết gì về cửa hàng/ }).fill("Áo khoác 245.000 đ.");
  await view.getByRole("switch", { name: "Trả lời khách mà không cần hỏi tôi" }).click();
  // Looking elsewhere and coming back keeps what was not saved yet.
  await view.getByRole("tab", { name: "Trang", exact: true }).click();
  await view.getByRole("tab", { name: "Cách chăm khách" }).click();
  await expect(view.getByRole("textbox", { name: /biết gì về cửa hàng/ })).toHaveValue(
    "Áo khoác 245.000 đ.",
  );
  await captureScreenshot(page, testInfo, "shop-care");
  await view.getByRole("button", { name: "Lưu", exact: true }).click();
  await expect
    .poll(() => channel.care)
    .toMatchObject({
      guide: "Áo khoác 245.000 đ.",
      replies: "review",
    });
  await view.getByRole("tab", { name: "Trang", exact: true }).click();
  await captureScreenshot(page, testInfo, "shop-pages");
  await view.getByRole("tab", { name: "Khách hàng", exact: true }).click();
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
  await page.emulateMedia({ colorScheme: "dark" });
  for (const [name, shot] of [
    ["Hôm nay", "shop-today"],
    ["Cách chăm khách", "shop-care"],
    ["Trang", "shop-pages"],
  ] as const) {
    await view.getByRole("tab", { name }).click();
    await captureScreenshot(page, testInfo, `${shot}-phone-dark`);
  }
});
