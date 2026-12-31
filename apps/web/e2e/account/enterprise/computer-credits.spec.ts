// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { Page, Route, TestInfo } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { BillingOrder, BillingStatus, ComputerSizeSetting } from "@rakazo/contracts";
import { captureScreenshot, completeOnboarding, signup } from "../../helpers/helpers";

/** Synthetic prices and quotas; the hourly rates are the computer provider's public ones. */
const plans: NonNullable<BillingStatus["byokTiers"]> = [
  {
    tier: "standard",
    name: "Standard",
    monthlyPriceCents: 100_000,
    annualPriceCents: 1_000_000,
    computerSize: "standard",
    computerHours: 100,
    computerCredits: 2000,
    memberLimit: 5,
    storageLimitBytes: 50e9,
  },
  {
    tier: "pro",
    name: "Pro",
    monthlyPriceCents: 200_000,
    annualPriceCents: 2_000_000,
    computerSize: "standard",
    computerHours: 200,
    computerCredits: 4000,
    memberLimit: 20,
    storageLimitBytes: 100e9,
  },
];

const subscribed: BillingStatus = {
  access: true,
  canManage: true,
  canPay: true,
  prepaid: true,
  funding: "byok",
  balanceUsd: 0,
  trialAvailable: false,
  trialDays: 7,
  state: "active",
  price: { amount: 100_000, currency: "vnd", interval: "month", intervalCount: 1 },
  byokPriceCents: 100_000,
  byokInterval: "month",
  byokTier: "standard",
  byokTiers: plans,
  seats: 1,
  trialEndsAt: null,
  currentPeriodEndsAt: "2030-01-15T00:00:00.000Z",
  cancelAtPeriodEnd: false,
  hasCustomer: true,
  computerUsagePercent: 32,
  computerCredits: {
    left: 1350,
    total: 2000,
    gift: { left: 130, expiresAt: "2030-03-01T00:00:00.000Z" },
    bought: { left: 200 },
  },
  topUp: {
    vndPerCredit: 300,
    minCredits: 50,
    stepCredits: 50,
    maxCredits: 1000,
    vatRatePercent: 8,
  },
  friendInvites: {
    url: "https://app.example.test/sign-up?ref=friend42",
    used: 2,
    limit: 3,
    earnedCredits: 130,
    credits: { trial: 10, standard: 40, pro: 90 },
    friendCredits: 7,
    giftMonths: 2,
    canClaim: true,
  },
  cloudPricing: {
    trialHours: 5,
    trialStorageGB: 5,
    trialCredits: 500,
    listMonthlyVnd: { standard: 100_000, pro: 200_000 },
  },
};

const choosing: BillingStatus = {
  ...subscribed,
  access: false,
  state: "none",
  trialAvailable: true,
  phoneTrialRequired: true,
  computerCredits: undefined,
  topUp: undefined,
  friendInvites: undefined,
  computerUsagePercent: undefined,
  hasCustomer: false,
};

const power: ComputerSizeSetting = {
  savedSize: "small",
  size: "small",
  available: ["small", "standard"],
  canManage: true,
  credits: {
    left: 1350,
    levels: [
      { size: "small", creditsPerHour: 10 },
      { size: "standard", creditsPerHour: 20 },
      { size: "large", creditsPerHour: 40, plan: "pro" },
    ],
    restarts: [{ botId: "bot-1", name: null, runningSize: "standard", nextSize: "small" }],
  },
};

const json = (route: Route, value: unknown) => route.fulfill({ json: { json: value } });

async function withBilling(route: Route, path: "me" | "bootstrap") {
  const response = await route.fetch();
  const body = (await response.json()) as { json?: Record<string, unknown> };
  const me = path === "me" ? body.json : (body.json?.me as Record<string, unknown> | undefined);
  if (me) Object.assign(me, { billingEnabled: true });
  await route.fulfill({ response, json: body });
}

/** Captures the screen as it is in light and dark, at desktop and phone width. */
async function captureAll(page: Page, testInfo: TestInfo, name: string) {
  const desktop = page.viewportSize()!;
  for (const [width, size] of [
    ["desktop", desktop],
    ["phone", { width: 390, height: 1600 }],
  ] as const) {
    await page.setViewportSize(size);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await captureScreenshot(page, testInfo, `${name}-${width}-${colorScheme}`);
    }
  }
  await page.setViewportSize(desktop);
  await page.emulateMedia({ colorScheme: "light" });
}

test("computer credits on the plan, power and pricing screens", async ({ page }, testInfo) => {
  await signup(page, `computer-credits-${Date.now()}@rakazo.test`, "password12", "Demo Customer");
  await completeOnboarding(page);
  const app = new URL(page.url()).pathname;

  let status = choosing;
  let setting = power;
  const restarted: string[] = [];
  await page.route("**/api/auth/capabilities", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
  });
  await page.route("**/rpc/me", (route) => withBilling(route, "me"));
  await page.route("**/rpc/bootstrap", (route) => withBilling(route, "bootstrap"));
  await page.route("**/rpc/billing/status", (route) => json(route, status));
  await page.route("**/rpc/billing/listInvoices", (route) => json(route, []));
  await page.route("**/rpc/billing/storageUsage", (route) =>
    json(route, { usedBytes: 2e9, computerBytes: 1.5e9, fileBytes: 0.5e9, limitBytes: 50e9 }),
  );
  await page.route("**/rpc/cloudComputers/size/get", (route) => json(route, setting));
  await page.route("**/rpc/computer/{stop,boot}", async (route) => {
    restarted.push(new URL(route.request().url()).pathname);
    if (route.request().url().endsWith("boot"))
      setting = { ...power, credits: { ...power.credits!, restarts: [] } };
    await json(route, {
      botId: "bot-1",
      mode: "team",
      state: "running",
      homeRevision: "empty",
      busyBotName: null,
      canControl: true,
    });
  });
  await page.addInitScript(() => localStorage.setItem("rakazo.uiLocale", "vi"));

  await page.goto(app);
  const credits = page.getByTestId("plan-credits");
  await expect(credits).toHaveText(["500", "2.000 mỗi tháng", "4.000 mỗi tháng"]);
  await expect(page.getByTestId("billing-paywall")).not.toContainText(/vCPU|GB RAM/);
  await captureAll(page, testInfo, "credits-pricing");

  status = subscribed;
  await page.goto(`${app}?settings=billing`);
  const overview = page.getByTestId("billing-overview");
  await expect(overview).toContainText("Còn 1.680 credits");
  await expect(overview).toContainText("Của gói: còn 1.350/2.000 credits");
  await expect(overview).toContainText("Trò chuyện khi máy bot đang tắt không tốn credits.");
  await expect(overview).not.toContainText(/vCPU|GB RAM|32%/);
  await captureAll(page, testInfo, "credits-plan-usage");
  await page.getByRole("button", { name: "Nạp thêm credits" }).click();
  await expect(page.getByRole("dialog", { name: "Nạp thêm credits" })).toContainText("16.200đ");
  await captureAll(page, testInfo, "credits-top-up");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Mời bạn", exact: true }).click();
  await expect(page.getByRole("dialog").getByTestId("friend-invites-total")).toContainText(
    "Đã nhận 130 credits",
  );
  await captureAll(page, testInfo, "credits-invites");
  await page.keyboard.press("Escape");

  status = {
    ...subscribed,
    state: "trialing",
    trialEndsAt: "2030-01-15T00:00:00.000Z",
    computerCredits: { left: 20, total: 500, gift: { left: 50 } },
  };
  await page.goto(`${app}?settings=billing`);
  await expect(overview).toContainText("Dùng thử miễn phí");
  await expect(overview).toContainText("Còn 70 credits");
  await expect(overview.getByRole("button", { name: "Gia hạn" })).toHaveCount(0);
  await captureAll(page, testInfo, "credits-trial");
  status = subscribed;

  await page.goto(`${app}?settings=computer`);
  const levels = page.getByRole("radiogroup", { name: "Sức mạnh máy" });
  await expect(levels.getByTestId("computer-power-small")).toContainText("10 credits mỗi giờ");
  await expect(levels.getByTestId("computer-power-standard")).toContainText("khoảng 67 giờ");
  await expect(levels.getByTestId("computer-power-large")).toContainText("Có trên gói Pro");
  await expect(page.getByTestId("user-settings")).not.toContainText(/vCPU|GB RAM/);
  const restart = page.getByRole("button", { name: "Khởi động lại ngay" });
  await restart.scrollIntoViewIfNeeded();
  await captureAll(page, testInfo, "credits-power");

  await restart.click();
  // The button also changes its label while the restart runs, so wait for both calls.
  await expect.poll(() => restarted).toEqual(["/rpc/computer/stop", "/rpc/computer/boot"]);
  await expect(page.getByText("áp dụng khi máy khởi động lại")).toBeHidden();
});

test("an order says how long its price holds and where to claim extra money", async ({
  page,
}, testInfo) => {
  await signup(page, `order-help-${Date.now()}@rakazo.test`, "password12", "Demo Customer");
  await completeOnboarding(page);
  await page.addInitScript(() => localStorage.setItem("rakazo.uiLocale", "vi"));
  let order: BillingOrder = {
    id: "open-order",
    code: "VNBEXAMPLE",
    tier: "standard",
    tierName: "Standard",
    interval: "month",
    amount: 108_000,
    vatRatePercent: 8,
    currency: "vnd",
    receivedAmount: 0,
    status: "pending",
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    paidAt: null,
    periodStartsAt: null,
    periodEndsAt: null,
    supportUrl: "https://support.example.test/chat",
    payment: {
      bankCode: "TEST",
      bankName: "Example Bank",
      accountNumber: "0123456789",
      accountHolder: "Demo",
      transferContent: "VNBEXAMPLE",
      qrUrl: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E",
    },
  };
  await page.route("**/rpc/billing/getOrder", (route) => json(route, order));
  await page.goto(`/billing/pay/${order.id}`);
  await expect(page.getByTestId("prepaid-payment-held")).toContainText("Giá và mã QR này dùng đến");
  await expect(page.getByTestId("prepaid-payment-help")).toContainText("Gửi ảnh bill cho VNBot");
  await captureAll(page, testInfo, "order-open");

  order = {
    ...order,
    status: "paid",
    receivedAmount: 108_000,
    overpaidAmount: 10_000,
    paidAt: order.createdAt,
    periodStartsAt: order.createdAt,
    periodEndsAt: "2030-01-15T00:00:00.000Z",
  };
  await page.reload();
  const paid = page.getByTestId("prepaid-payment-paid");
  await expect(paid).toContainText("Đã nhận thừa 10.000 đ");
  await expect(paid.getByRole("link", { name: "Gửi ảnh bill cho VNBot" })).toBeVisible();
  await captureAll(page, testInfo, "order-overpaid");
});

test("an owner without a plan learns who to remove and can do it", async ({ page }, testInfo) => {
  await signup(page, `too-many-${Date.now()}@rakazo.test`, "password12", "Demo Customer");
  await completeOnboarding(page);
  await page.route("**/api/auth/capabilities", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
  });
  await page.route("**/rpc/me", (route) => withBilling(route, "me"));
  await page.route("**/rpc/bootstrap", (route) => withBilling(route, "bootstrap"));
  const lapsed: BillingStatus = { ...choosing, state: "canceled", trialAvailable: false };
  await page.route("**/rpc/billing/status", (route) => json(route, lapsed));
  await page.route("**/rpc/billing/createOrder", (route) =>
    route.fulfill({
      status: 409,
      json: {
        json: {
          defined: false,
          status: 409,
          code: "PLAN_MEMBER_LIMIT",
          message: "Cần bớt 2 người trước khi chuyển sang gói Standard.",
        },
      },
    }),
  );
  await page.addInitScript(() => localStorage.setItem("rakazo.uiLocale", "vi"));
  await page.reload();
  const paywall = page.getByTestId("billing-paywall");
  await page.setViewportSize({ width: 390, height: 844 });
  await paywall.locator('[data-tier="standard"]').getByRole("button").first().click();
  await expect(paywall.getByRole("alert")).toHaveText(
    "Cần bớt 2 người trước khi chuyển sang gói Standard.",
  );
  await expect(paywall.getByRole("alert")).toBeInViewport();
  await expect(paywall.getByRole("button", { name: "Thành viên", exact: true })).toBeInViewport();
  await captureAll(page, testInfo, "plan-too-many");
  await paywall.getByRole("button", { name: "Thành viên", exact: true }).click();
  await expect(page.getByTestId("organization-members")).toContainText("Demo Customer");
  await captureAll(page, testInfo, "plan-members");
});
