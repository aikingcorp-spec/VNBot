import { expect, test } from "@playwright/test";
import type {
  Bot,
  CustomerAction,
  CustomerChannel,
  CustomerChat,
  CustomerMessage,
} from "@rakazo/contracts";
import { DEFAULT_CUSTOMER_CARE } from "@rakazo/contracts";
import {
  activeBotId,
  captureScreenshot,
  completeOnboarding,
  rpc,
  signup,
} from "../helpers/helpers";

test("the owner reads a customer's chat, takes it over and gives it back", async ({
  page,
}, testInfo) => {
  test.slow();
  await signup(page, `customers-${Date.now()}@rakazo.test`, "password12", "Shop Owner");
  await completeOnboarding(page);
  const [bot] = await rpc<Bot[]>(page, "bots/list", undefined);
  // A page the bot made earlier, from the shop's live lists.
  const source = `/* page-sources
{"customers":{"collection":"shop-customers"}}
*/
export default function Shop() {
  const customers = useCollection("customers");
  const count = String(customers.records.length);
  return (
    <Page title="Hôm nay" lang="vi">
      <Metrics variant="card" metrics={[{ value: count, label: "Khách", icon: "users" }]} />
      <Section heading="Mọi người"><RecordTable list={customers} add={false} /></Section>
    </Page>
  );
}`;
  await page
    .getByTestId("composer-bar")
    .locator("textarea")
    .fill(`call save_page with ${JSON.stringify({ title: "Hôm nay", source })}\nthen say Done.`);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("page-card")).toHaveCount(1, { timeout: 30_000 });
  const { items } = await rpc<{ items: { id: string }[] }>(page, "pages/list", {
    botId: activeBotId(page),
  });
  const [made] = items;
  const now = Date.now();
  const chat = (id: string, name: string, preview: string, minutes: number): CustomerChat => ({
    id,
    provider: "zalo~sample",
    name,
    accountOwner: id === "c2" ? { id: "staff", name: "Hà" } : { id: "owner", name: "An" },
    botId: bot!.id,
    botName: bot!.name,
    preview,
    unread: minutes < 5,
    paused: false,
    note: null,
    group: id === "c2",
    shopOff: false,
    channelId: id === "c2" ? "zalo/bot" : "zalo/sample",
    isNew: id === "c3",
    about: null,
    ...(id === "c1" && { order: { code: "DHDEMO", total: 12345, state: "waiting" as const } }),
    waitingSince: null,
    createdAt: new Date(now - minutes * 60_000).toISOString(),
    updatedAt: new Date(now - minutes * 60_000).toISOString(),
  });
  const chats = [
    chat("c1", "Lan Anh", "Áo này còn size M không ạ?", 2),
    chat("c2", "Minh Quân", "Cảm ơn shop", 45),
    chat("c3", "Hải Yến", "Shop có bán sỉ không ạ?", 60),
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
    way: "personal",
    connected: true,
    chats: 2,
    canEditCare: true,
    care: DEFAULT_CUSTOMER_CARE,
  };
  const other: CustomerChannel = { ...channel, id: "zalo/bot", way: "bot", chats: 1 };
  const action = (id: string, patch: Partial<CustomerAction>): CustomerAction => ({
    id,
    chatId: "c1",
    customer: "Lan Anh",
    provider: "zalo",
    channelId: "zalo/sample",
    botName: bot!.name,
    kind: "reply",
    status: "pending",
    reason: null,
    summary: "Mua 2 cái bớt cho chị nha em?",
    text: null,
    fileName: null,
    pictureId: null,
    botId: bot!.id,
    dueAt: null,
    createdAt: new Date(now - 3 * 60_000).toISOString(),
    ...patch,
  });
  let actions = [
    action("a1", { reason: "review_replies", text: "Dạ 2 cái em để chị 450.000 đ nha." }),
    action("a4", {
      chatId: "c3",
      customer: "Hải Yến",
      kind: "new_customer",
      summary: "Shop có bán sỉ không ạ?",
    }),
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
    if (name === "setPaused") {
      row!.paused = input.paused;
      row!.isNew = false;
      actions = actions.filter((entry) => entry.id !== "a4" || input.chatId !== "c3");
    }
    if (name === "setOrderState") row!.order!.state = input.state;
    if (name === "setAbout") row!.about = input.about;
    if (name === "reply") messages.push({ ...line(4, "shop", input.text), delivery: "failed" });
    if (name === "setAnswering")
      for (const each of [channel, other])
        each.care = { ...each.care, replies: input.on ? "review" : "off" };
    if (name === "saveCare") channel.care = { ...channel.care, ...input.care };
    if (name === "decide") {
      decided.push(input);
      actions = actions.map((entry) =>
        entry.id === input.actionId ? { ...entry, status: "sent", text: input.text } : entry,
      );
    }
    const others: Record<string, unknown> = {
      setOrderState: true,
      channels: [channel, other],
      setAnswering: [channel, other],
      saveCare: channel,
      actions,
      decide: actions[0],
      pages: [
        {
          id: made!.id,
          title: "Hôm nay",
          icon: null,
          iconColor: null,
          pinned: true,
          updatedAt: new Date(now).toISOString(),
        },
      ],
    };
    const answer = others[name]
      ? others[name]
      : name === "list"
        ? chats
        : name === "setPaused" || name === "setAbout"
          ? row
          : name === "reply"
            ? row
            : { messages, olderCursor: null };
    await route.fulfill({ json: { json: answer } });
  });
  await page.route("**/rpc/bots/getAccess", async (route) => {
    const { json } = await (await route.fetch()).json();
    const spaceMembers = [{ userId: "staff", name: "Hà", email: "staff@rakazo.test", image: null }];
    await route.fulfill({ json: { json: { ...json, access: "space", spaceMembers } } });
  });
  await page.evaluate(() => localStorage.setItem("rakazo.uiLocale", "vi"));
  await page.goto("/app/customers");
  const view = page.getByTestId("customers-page");
  // The first visit offers a walk, which can be sent away at any step and does not come back.
  const tour = page.locator("[data-tour]");
  await expect(tour).toContainText("1/5");
  await captureScreenshot(page, testInfo, "shop-tour");
  await tour.getByRole("button", { name: "Tiếp", exact: true }).click();
  // The person presses each tab themselves, and nothing else meanwhile.
  await expect(tour).toContainText("Bấm vào “Khách hàng”");
  await expect(
    view.getByRole("tab", { name: "Chăm khách" }).click({ timeout: 1000 }),
  ).rejects.toThrow();
  await view.getByRole("tab", { name: "Khách hàng", exact: true }).click();
  await expect(tour).toContainText("Mọi khách");
  await tour.getByRole("button", { name: "Bỏ qua hết" }).click();
  await expect(tour).toHaveCount(0);
  await page.reload();
  const waiting = view.getByTestId("shop-waiting");
  await expect(waiting).toHaveCount(1);
  await expect(waiting).toContainText("Bot đã soạn câu này, chờ bạn gửi");
  await expect(view.getByTestId("shop-journal")).toHaveCount(2);
  await captureScreenshot(page, testInfo, "shop-today");
  // New people can be decided about together, from the list.
  await view.getByRole("tab", { name: "Khách hàng", exact: true }).click();
  await view.getByRole("button", { name: "Mới (1)", exact: true }).click();
  await expect(view.getByTestId("customer-row")).toHaveCount(1);
  await expect(view.getByTestId("customers-decide")).toContainText("Bot nhắn (1)");
  await captureScreenshot(page, testInfo, "customers-new");
  await view.getByRole("tab", { name: "Hôm nay" }).click();
  const fresh = view.getByTestId("shop-new-customer");
  await expect(fresh).toContainText("Shop có bán sỉ không ạ?");
  await fresh.getByRole("button", { name: /^Cho .+ trả lời$/ }).click();
  await expect(fresh).toHaveCount(0);
  await waiting.getByRole("textbox").fill("Dạ 2 cái em bớt còn 470.000 đ ạ.");
  await waiting.getByRole("checkbox").click();
  await waiting.getByRole("button", { name: "Gửi khách", exact: true }).click();
  await expect(waiting).toHaveCount(0);
  expect(decided).toEqual([
    { actionId: "a1", send: true, text: "Dạ 2 cái em bớt còn 470.000 đ ạ.", remember: true },
  ]);

  await view.getByRole("tab", { name: "Chăm khách" }).click();
  await view.getByRole("textbox", { name: /làm gì ở đây/ }).fill("Áo khoác 245.000 đ.");
  await view.getByRole("radio", { name: "Tôi trả lời" }).click();
  // Looking elsewhere and coming back keeps what was not saved yet.
  await view.getByRole("tab", { name: "Trang", exact: true }).click();
  await view.getByRole("tab", { name: "Chăm khách" }).click();
  await expect(view.getByRole("textbox", { name: /làm gì ở đây/ })).toHaveValue(
    "Áo khoác 245.000 đ.",
  );
  await expect(view.getByText("nên cũng xem và trả lời được các cuộc chat này")).toBeVisible();
  await captureScreenshot(page, testInfo, "shop-care");
  await view.getByRole("button", { name: "Cài đặt thêm" }).click();
  await view.getByRole("combobox", { name: "Ngân hàng" }).click();
  await page.getByRole("option", { name: "Vietcombank" }).click();
  await view.getByRole("textbox", { name: "Số tài khoản" }).fill("0000000000");
  await view.getByRole("textbox", { name: "Chủ tài khoản" }).fill("SHOP MAU");
  await captureScreenshot(page, testInfo, "shop-care-more");
  await view.getByRole("button", { name: "Lưu", exact: true }).click();
  await expect
    .poll(() => channel.care)
    .toMatchObject({
      receivingAccount: { bank: "Vietcombank", number: "0000000000", holder: "SHOP MAU" },
      guide: "Áo khoác 245.000 đ.",
      replies: "review",
    });
  const desktop = page.viewportSize()!;
  const accountNumber = view.getByRole("textbox", { name: "Số tài khoản" });
  await expect(accountNumber).toHaveValue("0000000000");
  await page.emulateMedia({ colorScheme: "dark" });
  await captureScreenshot(page, testInfo, "shop-transfer-dark");
  await page.setViewportSize({ width: 390, height: 844 });
  await accountNumber.scrollIntoViewIfNeeded();
  await captureScreenshot(page, testInfo, "shop-transfer-phone-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await captureScreenshot(page, testInfo, "shop-transfer-phone");
  await page.setViewportSize(desktop);
  // Two accounts never read the same, and one switch stops the bot on both.
  await view.getByRole("combobox", { name: "Kênh" }).click();
  await expect(page.getByRole("option")).toHaveText([/^Zalo cá nhân/, /^Zalo Bot/]);
  await captureScreenshot(page, testInfo, "shop-accounts");
  await page.keyboard.press("Escape");
  const all = view.getByRole("switch", { name: "Bot trả lời khách", exact: true });
  await all.click();
  await expect(view.getByText("Bot đang tắt")).toBeVisible();
  expect([channel, other].map(({ care }) => care.replies)).toEqual(["off", "off"]);
  await captureScreenshot(page, testInfo, "shop-off");
  await view.getByRole("button", { name: "Bật lại", exact: true }).click();
  await expect(all).toBeChecked();
  await expect(view.getByRole("button", { name: "Bật lại", exact: true })).toHaveCount(0);
  await view.getByRole("tab", { name: "Trang", exact: true }).click();
  // It opens inside the shop, not in another tab.
  const drawn = view
    .getByTestId("shop-page")
    .locator("iframe")
    .contentFrame()
    .locator("iframe#preview")
    .contentFrame();
  await expect(drawn.getByText("Khách", { exact: true })).toBeVisible({ timeout: 20_000 });
  await captureScreenshot(page, testInfo, "shop-pages");
  await view.getByRole("button", { name: "Tất cả trang" }).click();
  await captureScreenshot(page, testInfo, "shop-pages-all");
  await view.getByRole("tab", { name: "Khách hàng", exact: true }).click();
  await expect(view.getByTestId("customer-row")).toHaveCount(3);
  const person = view.getByRole("combobox", { name: "Người phụ trách" });
  await person.click();
  await page.getByRole("option", { name: "Hà", exact: true }).click();
  await expect(view.getByTestId("customer-row")).toHaveCount(1);
  await expect(view.getByTestId("customer-row")).toContainText("Minh Quân");
  await expect(view.getByTestId("customer-row")).toContainText("Hà");
  await person.click();
  await page.getByRole("option", { name: "Mọi người", exact: true }).click();
  await view.getByRole("button", { name: /Lan Anh/ }).click();
  await view.getByRole("button", { name: "Thêm", exact: true }).click();
  await view.getByRole("textbox", { name: "Về khách này" }).fill("Khách sỉ, áo khoác 180.000 đ.");
  await view.getByRole("button", { name: "Lưu", exact: true }).click();
  await expect(view.getByText("Khách sỉ, áo khoác 180.000 đ.")).toBeVisible();
  await expect(view.getByTestId("customer-messages")).toContainText("245.000 đ");
  const answering = view.getByTestId("customer-answering");
  await expect(answering.getByRole("status")).toContainText("đang trả lời");
  const order = view.getByRole("combobox", { name: "Tình trạng đơn" });
  await expect(order).toContainText("Chờ chuyển khoản");
  await order.click();
  await page.getByRole("option", { name: "Đã nhận tiền" }).click();
  await expect(order).toContainText("Đã nhận tiền");
  await captureScreenshot(page, testInfo, "customers");
  await page.emulateMedia({ colorScheme: "dark" });
  await captureScreenshot(page, testInfo, "customers-dark");
  await page.emulateMedia({ colorScheme: "light" });
  const who = view.getByTestId("customer-answers");
  await expect(who.getByRole("button", { name: "Bot nhắn" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await who.getByRole("button", { name: "Tôi nhắn" }).click();
  await expect(answering.getByRole("status")).toContainText("Bạn đang trả lời");
  await expect(view.getByTestId("customer-row").first()).toContainText("Bạn trả lời");
  await answering.getByRole("textbox").fill("Dạ còn 2 cái size M, em giữ cho chị nha");
  await answering.getByRole("textbox").press("Enter");
  await expect(view.locator('[data-from="shop"]')).toContainText("em giữ cho chị nha");
  await expect(answering.getByRole("textbox")).toHaveValue("");
  await expect(view.getByRole("button", { name: "Gửi lại", exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "customers-taken-over");
  await who.getByRole("button", { name: "Bot nhắn" }).click();
  await expect(who.getByRole("button", { name: "Bot nhắn" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "customers-phone-chat");
  await page.emulateMedia({ colorScheme: "dark" });
  await captureScreenshot(page, testInfo, "customers-phone-dark");
  await view.getByRole("button", { name: "Quay lại danh sách khách", exact: true }).click();
  await expect(view.getByTestId("customer-row").first()).toBeVisible();
  await captureScreenshot(page, testInfo, "customers-phone-list");
  await page.emulateMedia({ colorScheme: "dark" });
  for (const [name, shot] of [
    ["Hôm nay", "shop-today"],
    ["Chăm khách", "shop-care"],
    ["Trang", "shop-pages"],
  ] as const) {
    await view.getByRole("tab", { name }).click();
    await captureScreenshot(page, testInfo, `${shot}-phone-dark`);
  }
  // Every tab is in sight on a narrow phone too.
  await page.setViewportSize({ width: 360, height: 780 });
  const last = await view.getByRole("tab", { name: "Trang", exact: true }).boundingBox();
  expect(last!.x + last!.width).toBeLessThanOrEqual(360);
  await captureScreenshot(page, testInfo, "shop-tabs-narrow");

  channel.canEditCare = false;
  other.canEditCare = false;
  messages.push({ ...line(5, "shop", "Chị nhận hàng lúc nào ạ?"), sender: "Hà" });
  await page.goto("/app/customers?tab=care");
  await expect(view.getByTestId("shop-journal").first()).toBeVisible();
  await expect(view.getByRole("tab", { name: "Chăm khách" })).toHaveCount(0);
  await expect(view.getByTestId("shop-answering")).toHaveCount(0);
  await view.getByRole("tab", { name: "Khách hàng", exact: true }).click();
  await view.getByRole("button", { name: /Lan Anh/ }).click();
  await expect(view.locator('[data-from="shop"]').last()).toContainText("Hà");
});
