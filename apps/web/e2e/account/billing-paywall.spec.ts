import type { Route } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { BillingOrder, BillingStatus } from "@rakazo/contracts";
import {
  BYOK_TIERS,
  DEFAULT_MONTHLY_CREDIT_AMOUNT,
  SANDBOX_SIZE_HOURLY_COST_MICROS,
  sandboxAllowanceHours,
} from "@rakazo/contracts";
import { signupRequiresEmailVerification, VNBOT_HELP } from "@rakazo/core";
import {
  captureScreenshot,
  completeOnboarding,
  openEmailSignIn,
  openUserSettings,
  rpc,
  signup,
  verificationLink,
} from "../helpers/helpers";

const price = { amount: 1200, currency: "usd", interval: "month", intervalCount: 1 } as const;

function billingStatus(overrides: Partial<BillingStatus>): BillingStatus {
  return {
    access: false,
    canManage: true,
    trialAvailable: true,
    trialDays: 7,
    state: "none",
    price,
    seats: 1,
    trialEndsAt: null,
    currentPeriodEndsAt: null,
    cancelAtPeriodEnd: false,
    hasCustomer: false,
    ...overrides,
  };
}

const tiers: NonNullable<BillingStatus["byokTiers"]> = [
  {
    tier: "standard",
    name: "Standard",
    monthlyPriceCents: 1500,
    annualPriceCents: 14400,
    computerSize: "standard",
    computerHours: 25,
  },
  {
    tier: "pro",
    name: "Pro",
    monthlyPriceCents: 4900,
    annualPriceCents: 46800,
    computerSize: "large",
    computerHours: 100,
  },
  {
    tier: "max",
    name: "Max",
    monthlyPriceCents: 9900,
    annualPriceCents: 94800,
    computerSize: "xlarge",
    computerHours: 200,
  },
  {
    tier: "ultra",
    name: "Ultra",
    monthlyPriceCents: 19900,
    annualPriceCents: 190800,
    computerSize: "xlarge",
    computerHours: 600,
  },
];

async function enableBilling(route: Route, path: "me" | "bootstrap") {
  const response = await route.fetch();
  const body = (await response.json()) as { json?: Record<string, unknown> };
  const me = path === "me" ? body.json : (body.json?.me as Record<string, unknown> | undefined);
  if (me) Object.assign(me, { billingEnabled: true });
  await route.fulfill({ response, json: body });
}

test("choose your own key or monthly credits, then add a one-time top-up", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  await signup(page, `credit-choice-${stamp}@rakazo.test`, "password12", "Demo Customer");
  await completeOnboarding(page);
  await page.route("**/api/auth/capabilities", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
  });
  await page.route("**/rpc/me", (route) => enableBilling(route, "me"));
  await page.route("**/rpc/bootstrap", (route) => enableBilling(route, "bootstrap"));
  let status = billingStatus({
    creditPurchasesEnabled: true,
    byokPriceCents: 1500,
    byokAnnualPriceCents: 14400,
    byokTiers: tiers,
    funding: null,
    balanceUsd: 0,
    monthlyAmountCents: null,
  });
  await page.route("**/rpc/billing/status", (route) => route.fulfill({ json: { json: status } }));
  await page.reload();
  await expect(page.getByRole("heading", { name: "Choose how to use VNBot" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Plan", exact: true })).toContainText(
    "$12 / month",
  );
  await expect(
    page.getByText("Works with your ChatGPT or Claude plan.", { exact: true }),
  ).toBeVisible();
  // Only the own-key plan has a trial; credits are resold at cost.
  await expect(
    page.getByRole("button", { name: "Start 7-day free trial", exact: true }),
  ).toBeVisible();
  const planSelect = page.getByRole("combobox", { name: "Monthly plan" });
  await expect(planSelect).toHaveCSS("height", "48px");
  // VNBot keeps its own default monthly plan.
  await expect(planSelect).toContainText(`$${DEFAULT_MONTHLY_CREDIT_AMOUNT / 100} / month`);
  await planSelect.click();
  const options = page.locator('[data-slot="select-content"]');
  await expect
    .poll(async () => {
      const [trigger, menu] = await Promise.all([planSelect.boundingBox(), options.boundingBox()]);
      return trigger && menu ? Math.abs(trigger.width - menu.width) : 999;
    })
    .toBeLessThanOrEqual(2);
  const triggerBox = await planSelect.boundingBox();
  const optionsBox = await options.boundingBox();
  expect(optionsBox!.y).toBeGreaterThanOrEqual(triggerBox!.y + triggerBox!.height);
  await expect(page.getByRole("option", { name: "$50 / month 2.5× usage" })).toBeVisible();
  await captureScreenshot(page, testInfo, "billing-credit-options");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "AI included", exact: true })).toBeVisible();
  await expect(
    page.getByText("No API key needed. AI usage included.", { exact: true }),
  ).toBeVisible();
  await captureScreenshot(page, testInfo, "billing-credit-choice");
  const desktop = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 1400 });
  await expect(page.getByRole("heading", { name: "AI included", exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "billing-plan-choice-phone");
  await page.setViewportSize(desktop);
  // Leaving before choosing a plan: log out or delete the account, without reaching settings.
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Log out" })).toBeVisible();
  await captureScreenshot(page, testInfo, "billing-account-menu");
  // A log out the server rejects reports the log-out failure, not a billing error.
  await page.route("**/api/auth/sign-out", (route) => route.fulfill({ status: 500, body: "" }), {
    times: 1,
  });
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page.getByText("Could not log out. Try again.", { exact: true })).toBeVisible();
  await page.unroute("**/api/auth/sign-out");
  // The failed log out reloaded the page; reopen the menu to reach deletion.
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await page.getByRole("menuitem", { name: "Delete account" }).click();
  const deletion = page.getByRole("dialog", { name: "Delete account" });
  await expect(deletion.getByLabel("Current password")).toBeVisible();
  await captureScreenshot(page, testInfo, "billing-delete-account");
  await page.keyboard.press("Escape");
  await expect(deletion).toHaveCount(0);
  let purchase: { amountCents: number; monthly: boolean } | undefined;
  await page.route("**/rpc/billing/purchaseCredits", async (route) => {
    purchase = route.request().postDataJSON().json;
    status = billingStatus({
      access: true,
      creditPurchasesEnabled: true,
      funding: "credits",
      balanceUsd: 12.4,
      monthlyAmountCents: DEFAULT_MONTHLY_CREDIT_AMOUNT,
      planUsage: { usedPercent: 38, resetsAt: "2030-02-15T12:00:00.000Z", extraUsd: 5 },
      state: "active",
      hasCustomer: true,
      price: { ...price, amount: DEFAULT_MONTHLY_CREDIT_AMOUNT },
      computerHoursLeft: 13,
    });
    await route.fulfill({ json: { json: { url: new URL("/app", page.url()).href } } });
  });
  await page.getByRole("button", { name: "Subscribe to AI included", exact: true }).click();
  await expect(page.getByText("Chief").first()).toBeVisible();
  expect(purchase).toEqual({ amountCents: DEFAULT_MONTHLY_CREDIT_AMOUNT, monthly: true });
  const settings = await openUserSettings(page, "billing");
  await expect(
    settings.getByText("38% of this month's usage used", { exact: true }).first(),
  ).toBeVisible();
  await expect(settings.getByText("$12.40", { exact: true })).toHaveCount(0);
  await expect(settings.getByText("Computer hours left", { exact: true })).toBeVisible();
  await expect(settings.getByText("13", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "billing-credit-balance");
  await page.route("**/rpc/billing/computerUsage", (route) =>
    route.fulfill({
      json: {
        json: {
          computers: [
            { id: "team", scope: "team", botName: null, hours: 8 },
            { id: "private", scope: "dedicated", botName: "Research bot", hours: 3.5 },
          ],
          otherHours: 0,
        },
      },
    }),
  );
  await expect(settings.getByText("Research bot", { exact: true })).toBeHidden();
  await settings.getByRole("button", { name: "Hours by computer" }).click();
  await expect(settings.getByText("Research bot", { exact: true })).toBeVisible();
  await expect(settings.getByText("3.5 hr", { exact: true })).toBeInViewport({ ratio: 1 });
  await captureScreenshot(page, testInfo, "billing-hours-by-computer");
  await settings.getByRole("button", { name: "Hours by computer" }).click();
  await settings.getByRole("button", { name: "Add extra usage", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add extra usage" });
  await expect(dialog.getByRole("combobox", { name: "Amount" })).toHaveCSS("height", "48px");
  await dialog.getByRole("combobox", { name: "Amount" }).click();
  await page.getByRole("option", { name: "$50", exact: true }).click();
  await captureScreenshot(page, testInfo, "billing-add-credits");
  await Promise.all([
    page.waitForEvent("load"),
    dialog.getByRole("button", { name: "Continue to checkout" }).click(),
  ]);
  await expect(page.getByText("Chief").first()).toBeVisible();
  expect(purchase).toEqual({ amountCents: 5000, monthly: false });
  const usage = await openUserSettings(page, "usage");
  await expect(usage.getByTestId("included-usage")).toContainText("38% of this month's usage used");
  await expect(usage.getByTestId("included-usage")).toContainText("$5.00 extra usage left");
  await captureScreenshot(page, testInfo, "plan-usage-meter");

  status = billingStatus({
    creditPurchasesEnabled: true,
    funding: null,
    balanceUsd: 0,
    monthlyAmountCents: null,
  });
  await page.reload();
  await page.route("**/rpc/billing/selectFunding", async (route) => {
    status = billingStatus({
      access: true,
      creditPurchasesEnabled: true,
      funding: "byok",
      balanceUsd: 0,
      monthlyAmountCents: null,
    });
    await route.fulfill({ json: { json: { ok: true } } });
  });
  await page.getByRole("button", { name: "Connect my own", exact: true }).click();
  await expect(page.getByText("Chief").first()).toBeVisible();

  status = billingStatus({
    access: true,
    trialAvailable: false,
    creditPurchasesEnabled: true,
    byokPriceCents: 1000,
    byokFreeUntil: "2030-01-15T12:00:00.000Z",
    funding: "byok",
    balanceUsd: 0,
    monthlyAmountCents: null,
  });
  await page.reload();
  await expect(page.getByText("Chief").first()).toBeVisible();
  await expect(page.getByText("Free plan ends Jan 15, 2030")).toHaveCount(0);

  await page.goto("/app?plans");
  // The bare route redirects to the first chat and keeps the link's `plans` param.
  await expect(page).toHaveURL(/\/app\/[^/?]+\?plans$/);
  const plans = page.getByRole("dialog", { name: "Choose how to use VNBot" });
  await expect(plans).toBeVisible();
  await expect(plans.getByText("$10 / month", { exact: true })).toBeVisible();
  await expect(
    plans.getByRole("button", { name: "Subscribe with your own AI", exact: true }),
  ).toBeVisible();
  await expect(plans.getByRole("button", { name: "Account", exact: true })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "billing-upgrade-plans");
  await page.keyboard.press("Escape");
  await expect(plans).toHaveCount(0);
  await expect(page).not.toHaveURL(/[?&]plans/);
  await expect(page.getByText("Chief").first()).toBeVisible();

  await page.goto("/app?plans");
  await expect(page).toHaveURL(/\/app\/[^/?]+\?plans$/);
  await expect(plans).toBeVisible();
  let selectedFunding = false;
  await page.route("**/rpc/billing/selectFunding", async (route) => {
    selectedFunding = true;
    await route.fulfill({ json: { json: { ok: true } } });
  });
  await page.route("**/rpc/billing/checkout", (route) =>
    route.fulfill({ json: { json: { url: new URL("/app?paid", page.url()).href } } }),
  );
  await Promise.all([
    page.waitForURL(/[?&]paid/),
    plans.getByRole("button", { name: "Subscribe with your own AI", exact: true }).click(),
  ]);
  expect(selectedFunding).toBe(false);
  await page.unroute("**/rpc/billing/selectFunding");
  await expect(page.getByText("Chief").first()).toBeVisible();
  const freePlan = await openUserSettings(page, "billing");
  await expect(
    freePlan.getByText("Using your API key. Free plan ends Jan 15, 2030.", { exact: true }),
  ).toBeVisible();
  await expect(
    freePlan.getByRole("button", { name: "Subscribe for $10 / month", exact: true }),
  ).toBeVisible();
  await captureScreenshot(page, testInfo, "billing-free-plan-ends");
  await page.keyboard.press("Escape");

  status = billingStatus({
    access: true,
    creditPurchasesEnabled: true,
    funding: "byok",
    balanceUsd: 12,
    monthlyAmountCents: null,
  });
  await page.reload();
  const existingCredits = await openUserSettings(page, "billing");
  await page.route("**/rpc/billing/selectFunding", async (route) => {
    expect(route.request().postDataJSON().json).toEqual({ funding: "credits", surface: "web" });
    status = { ...status, funding: "credits" };
    await route.fulfill({ json: { json: { ok: true } } });
  });
  await captureScreenshot(page, testInfo, "billing-use-existing-credits");
  // Switching reloads the page; the URL keeps Billing open to show the result.
  await existingCredits.getByRole("button", { name: "Use VNBot credits", exact: true }).click();
  const reactivated = page.getByTestId("user-settings");
  await expect(reactivated).toHaveAttribute("data-settings-section", "billing");
  await expect(reactivated.getByText("$12.00", { exact: true })).toBeVisible();
  await expect(
    reactivated.getByRole("button", { name: "Use VNBot credits", exact: true }),
  ).toHaveCount(0);
  expect(purchase).toEqual({ amountCents: 5000, monthly: false });
});

test("only the owner can open billing from a canceled plan", async ({ page }, testInfo) => {
  await signup(page, `billing-portal-${Date.now()}@rakazo.test`, "password12", "Test Owner");
  await completeOnboarding(page);
  await page.route("**/api/auth/capabilities", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
  });
  await page.route("**/rpc/me", (route) => enableBilling(route, "me"));
  await page.route("**/rpc/bootstrap", (route) => enableBilling(route, "bootstrap"));
  const status = billingStatus({
    state: "canceled",
    funding: "byok",
    hasCustomer: true,
    byokPriceCents: 1000,
    trialAvailable: false,
    creditPurchasesEnabled: true,
  });
  await page.route("**/rpc/billing/status", (route) => route.fulfill({ json: { json: status } }));
  await page.route("**/rpc/billing/portal", (route) =>
    route.fulfill({ json: { json: { url: new URL("/app?portal-return", page.url()).href } } }),
  );
  await page.reload();

  const plans = page.getByRole("heading", { name: "Choose how to use VNBot" });
  const manage = page.getByRole("button", { name: "Manage billing", exact: true });
  await expect(plans).toBeVisible();
  await expect(manage).toBeVisible();
  await captureScreenshot(page, testInfo, "billing-paywall-manage-billing");
  const [portalResponse] = await Promise.all([
    page.waitForResponse("**/rpc/billing/portal"),
    manage.click(),
  ]);
  expect(portalResponse.ok()).toBe(true);
  await expect(page).toHaveURL(/\?portal-return$/);

  status.canManage = false;
  await page.reload();
  await expect(plans).toBeVisible();
  await expect(manage).toHaveCount(0);
});

test("delete an unpaid organization from the plan choice", async ({ page }, testInfo) => {
  await signup(page, `org-paywall-${Date.now()}@rakazo.test`, "password12", "Demo Customer");
  await completeOnboarding(page);
  const work = await rpc<{ id: string; defaultSpaceId: string }>(page, "organizations/create", {
    name: "Work",
  });
  await page.route("**/api/auth/capabilities", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
  });
  await page.route("**/rpc/me", (route) => enableBilling(route, "me"));
  await page.route("**/rpc/bootstrap", (route) => enableBilling(route, "bootstrap"));
  // Only the new organization is unpaid.
  await page.route("**/rpc/billing/status", async (route) => {
    const unpaid = route.request().headers()["x-rakazo-space-id"] === work.defaultSpaceId;
    await route.fulfill({
      json: { json: billingStatus(unpaid ? {} : { access: true, state: "active" }) },
    });
  });
  await page.evaluate(
    (spaceId) => window.localStorage.setItem("rakazo:space-id", spaceId),
    work.defaultSpaceId,
  );
  await page.reload();
  await expect(page.getByTestId("billing-paywall")).toBeVisible();

  await page.getByRole("button", { name: "Account", exact: true }).click();
  await page.getByRole("menuitem", { name: "Delete organization" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Delete Work?" });
  await confirm.getByLabel("Type Work to confirm").fill("Work");
  await captureScreenshot(page, testInfo, "billing-delete-organization");
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Chief").first()).toBeVisible();
  const { organizations } = await rpc<{ organizations: Array<{ name: string }> }>(
    page,
    "organizations/list",
    {},
  );
  expect(organizations.map((organization) => organization.name)).toEqual(["Personal"]);
});

test("start a bigger own-key plan billed yearly", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `byok-yearly-${stamp}@rakazo.test`, "password12", "Demo Customer");
  await completeOnboarding(page);
  await page.route("**/api/auth/capabilities", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
  });
  await page.route("**/rpc/me", (route) => enableBilling(route, "me"));
  await page.route("**/rpc/bootstrap", (route) => enableBilling(route, "bootstrap"));
  const status = billingStatus({
    creditPurchasesEnabled: true,
    byokPriceCents: 1500,
    byokAnnualPriceCents: 14400,
    byokTiers: tiers,
    funding: null,
    balanceUsd: 0,
    monthlyAmountCents: null,
  });
  await page.route("**/rpc/billing/status", (route) => route.fulfill({ json: { json: status } }));
  await page.reload();
  const period = page.getByRole("group", { name: "Billing period" });
  const plan = page.getByRole("combobox", { name: "Plan", exact: true });
  // Billed yearly unless changed, priced per month.
  await expect(plan).toContainText("$12 / month");
  await expect(period.getByText("−20%", { exact: true })).toBeVisible();
  await period.getByRole("button", { name: "Monthly" }).click();
  await expect(plan).toContainText("$15 / month");
  await period.getByRole("button", { name: /Yearly/ }).click();
  // Both plan cards' selects sit on the same line at the same height.
  const [planBox, creditsBox] = await Promise.all([
    plan.boundingBox(),
    page.getByRole("combobox", { name: "Monthly plan" }).boundingBox(),
  ]);
  expect(planBox?.y).toBe(creditsBox?.y);
  expect(planBox?.height).toBe(creditsBox?.height);
  await plan.click();
  await page.getByRole("option", { name: /^Pro/ }).click();
  await expect(plan).toContainText("$39 / month");
  await captureScreenshot(page, testInfo, "billing-byok-yearly");
  let selected: unknown;
  await page.route("**/rpc/billing/selectFunding", async (route) => {
    selected = route.request().postDataJSON().json;
    await route.fulfill({ json: { json: { url: new URL("/app?paid", page.url()).href } } });
  });
  await Promise.all([
    page.waitForURL(/[?&]paid/),
    page.getByRole("button", { name: "Start 7-day free trial", exact: true }).click(),
  ]);
  // The checkout is mocked, so the paywall returns; waiting lets the reload's requests settle.
  await expect(page.getByRole("heading", { name: "Choose how to use VNBot" })).toBeVisible();
  expect(selected).toEqual({ funding: "byok", interval: "year", tier: "pro" });
});

test("start a trial with the tier and billing period chosen before sign-up", async ({
  page,
}, testInfo) => {
  await page.route("**/api/auth/capabilities", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), billing: true, emailCode: false },
    });
  });
  await page.route("**/rpc/me", (route) => enableBilling(route, "me"));
  await page.route("**/rpc/bootstrap", (route) => enableBilling(route, "bootstrap"));
  const status = billingStatus({
    creditPurchasesEnabled: true,
    funding: null,
    byokPriceCents: 1500,
    byokAnnualPriceCents: 14400,
    byokTiers: tiers,
  });
  await page.route("**/rpc/billing/status", (route) => route.fulfill({ json: { json: status } }));
  await page.route("**/rpc/billing/selectFunding", (route) =>
    route.fulfill({ json: { json: { url: new URL("/app?paid", page.url()).href } } }),
  );

  const email = `pricing-trial-${Date.now()}@rakazo.test`;
  await page.goto("/app?plans=pro&interval=month");
  await openEmailSignIn(page);
  await page.getByPlaceholder("Your name").fill("Demo Customer");
  await page.getByPlaceholder("Your email address").fill(email);
  await page.getByPlaceholder("Password").fill("password12");
  const signedUp = page.waitForResponse("**/api/auth/sign-up/email");
  await page.getByRole("button", { name: "Create account" }).click();
  if (signupRequiresEmailVerification(await (await signedUp).json())) {
    const back = page.getByRole("link", { name: "Back to sign in" });
    await expect(back).toBeVisible();
    const verified = await page.request.get(await verificationLink(page, email), {
      maxRedirects: 0,
    });
    expect(verified.status()).toBeLessThan(400);
    await back.click();
    await openEmailSignIn(page);
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill("password12");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  }

  const plan = page.getByRole("combobox", { name: "Plan", exact: true });
  await expect(plan).toContainText("Pro");
  await expect(plan).toContainText("$49 / month");
  await captureScreenshot(page, testInfo, "billing-pricing-trial-selection");
  const [checkout] = await Promise.all([
    page.waitForRequest("**/rpc/billing/selectFunding"),
    page.getByRole("button", { name: "Start 7-day free trial", exact: true }).click(),
  ]);
  expect(checkout.postDataJSON().json).toEqual({ funding: "byok", interval: "month", tier: "pro" });
});

test("an early user whose free period ended can still self-host", async ({ page }, testInfo) => {
  await signup(page, `free-ended-${Date.now()}@rakazo.test`, "password12", "Demo Customer");
  await completeOnboarding(page);
  await page.route("**/api/auth/capabilities", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
  });
  await page.route("**/rpc/me", (route) => enableBilling(route, "me"));
  await page.route("**/rpc/bootstrap", (route) => enableBilling(route, "bootstrap"));
  const status = billingStatus({
    creditPurchasesEnabled: true,
    byokPriceCents: 1500,
    byokAnnualPriceCents: 14400,
    funding: "byok",
    balanceUsd: 0,
    monthlyAmountCents: null,
    trialAvailable: false,
    freePeriodEnded: true,
  });
  await page.route("**/rpc/billing/status", (route) => route.fulfill({ json: { json: status } }));
  await page.reload();
  await expect(page.getByRole("link", { name: "self-host" })).toHaveAttribute(
    "href",
    VNBOT_HELP.selfHost,
  );
  await captureScreenshot(page, testInfo, "billing-free-period-ended");
});

test("end an own-key trial early to get full computer hours", async ({ page }, testInfo) => {
  await signup(page, `trial-end-${Date.now()}@rakazo.test`, "password12", "Demo Customer");
  await completeOnboarding(page);
  await page.route("**/api/auth/capabilities", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
  });
  await page.route("**/rpc/me", (route) => enableBilling(route, "me"));
  await page.route("**/rpc/bootstrap", (route) => enableBilling(route, "bootstrap"));
  const trial = billingStatus({
    access: true,
    trialAvailable: false,
    creditPurchasesEnabled: true,
    byokPriceCents: 1000,
    funding: "byok",
    balanceUsd: 0,
    monthlyAmountCents: null,
    state: "trialing",
    trialEndsAt: "2030-01-15T12:00:00.000Z",
    currentPeriodEndsAt: "2030-01-15T12:00:00.000Z",
    hasCustomer: true,
    computerHoursLeft: 4,
  });
  await page.route("**/rpc/billing/status", (route) => route.fulfill({ json: { json: trial } }));
  let ended = false;
  await page.route("**/rpc/billing/endTrial", async (route) => {
    ended = true;
    await route.fulfill({
      json: { json: { ...trial, state: "active", trialEndsAt: null, computerHoursLeft: 25 } },
    });
  });
  await page.reload();
  const settings = await openUserSettings(page, "billing");
  const hours = settings.getByRole("heading", { name: "Computer hours left" });
  await expect(hours.locator("..").getByText("4", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "billing-trial-computer-hours");
  await settings.getByRole("button", { name: "Start plan now", exact: true }).click();
  const confirm = page.getByRole("alertdialog", { name: "Start your plan now?" });
  await expect(confirm.getByText(/charged \$10(\.00)? today/)).toBeVisible();
  await captureScreenshot(page, testInfo, "billing-end-trial-confirm");
  await confirm.getByRole("button", { name: "Start plan", exact: true }).click();
  await expect.poll(() => ended).toBe(true);
});

test("a cancelled yearly trial renews on a monthly plan", async ({ page }, testInfo) => {
  await signup(page, `trial-cancelled-${Date.now()}@rakazo.test`, "password12", "Demo Customer");
  await completeOnboarding(page);
  await page.route("**/api/auth/capabilities", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
  });
  await page.route("**/rpc/me", (route) => enableBilling(route, "me"));
  await page.route("**/rpc/bootstrap", (route) => enableBilling(route, "bootstrap"));
  let trial = billingStatus({
    access: true,
    trialAvailable: false,
    creditPurchasesEnabled: true,
    byokPriceCents: 14400,
    byokInterval: "year",
    byokAnnualPriceCents: 14400,
    byokTier: "standard",
    byokTiers: tiers.map((offer) => ({
      ...offer,
      computerSizeChoice: true,
      computerHours: sandboxAllowanceHours(
        BYOK_TIERS[offer.tier].computerAllowanceCents,
        SANDBOX_SIZE_HOURLY_COST_MICROS.standard,
      ),
    })),
    funding: "byok",
    balanceUsd: 0,
    monthlyAmountCents: null,
    state: "trialing",
    cancelAtPeriodEnd: true,
    trialEndsAt: "2030-01-15T12:00:00.000Z",
    currentPeriodEndsAt: "2030-01-15T12:00:00.000Z",
    hasCustomer: true,
    computerHoursLeft: 0,
  });
  await page.route("**/rpc/billing/status", (route) => route.fulfill({ json: { json: trial } }));
  let renewedOn: unknown = null;
  await page.route("**/rpc/billing/renewTrial", async (route) => {
    renewedOn = route.request().postDataJSON()?.json;
    trial = { ...trial, byokPriceCents: 1500, byokInterval: "month", cancelAtPeriodEnd: false };
    await route.fulfill({ json: { json: trial } });
  });
  await page.reload();
  const settings = await openUserSettings(page, "billing");
  await expect(
    settings.getByText("Cancelled trials have no computer hours.", { exact: true }),
  ).toBeVisible();
  await expect(settings.getByRole("button", { name: "Start plan now" })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "billing-cancelled-trial-computer-hours");
  await expect(settings.getByRole("button", { name: "Renew for $144 / year" })).toBeVisible();
  await settings
    .getByRole("group", { name: "Billing period" })
    .getByRole("button", { name: "Monthly" })
    .click();
  await captureScreenshot(page, testInfo, "billing-cancelled-trial-renew-monthly");
  await settings.getByRole("button", { name: "Renew for $15 / month", exact: true }).click();
  await expect.poll(() => renewedOn).toEqual({ tier: "standard", interval: "month" });
  await expect(settings.getByTestId("own-key-plan").getByText("$15 / month")).toBeVisible();
});

test("switch a monthly own-key plan to yearly", async ({ page }, testInfo) => {
  await signup(page, `byok-switch-${Date.now()}@rakazo.test`, "password12", "Demo Customer");
  await completeOnboarding(page);
  await page.route("**/api/auth/capabilities", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
  });
  await page.route("**/rpc/me", (route) => enableBilling(route, "me"));
  await page.route("**/rpc/bootstrap", (route) => enableBilling(route, "bootstrap"));
  let status = billingStatus({
    access: true,
    trialAvailable: false,
    creditPurchasesEnabled: true,
    byokPriceCents: 1500,
    byokInterval: "month",
    byokAnnualPriceCents: 14400,
    funding: "byok",
    balanceUsd: 0,
    monthlyAmountCents: null,
    state: "active",
    currentPeriodEndsAt: "2030-01-15T12:00:00.000Z",
    hasCustomer: true,
  });
  await page.route("**/rpc/billing/status", (route) => route.fulfill({ json: { json: status } }));
  let switched = false;
  await page.route("**/rpc/billing/switchToYearly", async (route) => {
    switched = true;
    status = { ...status, byokPriceCents: 14400, byokInterval: "year" };
    await route.fulfill({ json: { json: status } });
  });
  await page.reload();
  const settings = await openUserSettings(page, "billing");
  const plan = settings.getByTestId("own-key-plan");
  await expect(plan.getByText("$15 / month", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "billing-own-key-monthly");
  await plan.getByRole("button", { name: /Switch to yearly/ }).click();
  const confirm = page.getByRole("alertdialog", { name: "Switch to yearly?" });
  await expect(confirm.getByText(/charged \$144 today/)).toBeVisible();
  await captureScreenshot(page, testInfo, "billing-switch-to-yearly");
  await confirm.getByRole("button", { name: "Switch", exact: true }).click();
  await expect.poll(() => switched).toBe(true);
  await expect(plan.getByText("$144 / year", { exact: true })).toBeVisible();
  await expect(plan.getByRole("button", { name: /Switch to yearly/ })).toHaveCount(0);
});

test("move an own-key plan to a bigger tier", async ({ page }, testInfo) => {
  await signup(page, `byok-tier-${Date.now()}@rakazo.test`, "password12", "Demo Customer");
  await completeOnboarding(page);
  await page.route("**/api/auth/capabilities", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
  });
  await page.route("**/rpc/me", (route) => enableBilling(route, "me"));
  await page.route("**/rpc/bootstrap", (route) => enableBilling(route, "bootstrap"));
  let status = billingStatus({
    access: true,
    trialAvailable: false,
    creditPurchasesEnabled: true,
    byokPriceCents: 1500,
    byokInterval: "month",
    byokAnnualPriceCents: 14400,
    byokTier: "standard",
    byokTiers: tiers.map((offer) => ({
      ...offer,
      computerSizeChoice: true,
      computerHours: sandboxAllowanceHours(
        BYOK_TIERS[offer.tier].computerAllowanceCents,
        SANDBOX_SIZE_HOURLY_COST_MICROS.standard,
      ),
    })),
    standardComputerHours: true,
    funding: "byok",
    balanceUsd: 0,
    monthlyAmountCents: null,
    state: "active",
    currentPeriodEndsAt: "2030-01-15T12:00:00.000Z",
    hasCustomer: true,
  });
  await page.route("**/rpc/billing/status", (route) => route.fulfill({ json: { json: status } }));
  let changedTo: unknown = null;
  await page.route("**/rpc/billing/changeTier", async (route) => {
    changedTo = route.request().postDataJSON()?.json?.tier;
    status = {
      ...status,
      byokPriceCents: 19900,
      byokAnnualPriceCents: 190800,
      byokTier: "ultra",
      computerHoursLeft: 2400,
    };
    await route.fulfill({ json: { json: status } });
  });
  await page.route("**/rpc/billing/switchToYearly", async (route) => {
    status = { ...status, byokPriceCents: 190800, byokInterval: "year" };
    await route.fulfill({ json: { json: status } });
  });
  await page.reload();
  const settings = await openUserSettings(page, "billing");
  const plan = settings.getByTestId("own-key-plan");
  await expect(
    plan.getByText("Up to 4 vCPU and 8 GB, 100 Standard computer hours a month"),
  ).toBeVisible();
  await plan.getByRole("combobox", { name: "Plan", exact: true }).click();
  await expect(page.getByRole("option", { name: /^Max\s*\$99 \/ month/ })).toBeVisible();
  await captureScreenshot(page, testInfo, "billing-own-key-tiers");
  await page.getByRole("option", { name: /^Ultra\s*\$199 \/ month/ }).click();
  const confirm = page.getByRole("alertdialog", { name: "Switch to Ultra?" });
  await expect(
    confirm.getByText("Your card is charged the prorated difference today."),
  ).toBeVisible();
  await captureScreenshot(page, testInfo, "billing-own-key-tier-confirm");
  await confirm.getByRole("button", { name: "Switch", exact: true }).click();
  await expect.poll(() => changedTo).toBe("ultra");
  await expect(plan.getByText("$199 / month", { exact: true })).toBeVisible();
  const ultraComputer = "Up to 16 vCPU and 32 GB, 2400 Standard computer hours a month";
  await expect(plan.getByText(ultraComputer)).toBeVisible();
  await plan.getByRole("button", { name: /Switch to yearly.*20%/ }).click();
  const yearly = page.getByRole("alertdialog", { name: "Switch to yearly?" });
  await expect(yearly.getByText(/charged \$1,908 today/)).toBeVisible();
  await captureScreenshot(page, testInfo, "billing-ultra-switch-to-yearly");
  await yearly.getByRole("button", { name: "Switch", exact: true }).click();
  await expect(plan.getByText("$1,908 / year", { exact: true })).toBeVisible();
  await plan.getByRole("combobox", { name: "Plan", exact: true }).click();
  const ultra = page.getByRole("option", { name: /^Ultra\s*\$1,908 \/ year/ });
  await expect(
    ultra.getByText("2,400 bot computer hours/month at Standard size · Up to Extra large"),
  ).toBeVisible();
  await captureScreenshot(page, testInfo, "billing-own-key-tiers-yearly");
});

test("computers settings set the account's computer size, and a Space can set its own", async ({
  page,
}, testInfo) => {
  await signup(page, `computer-size-${Date.now()}@rakazo.test`, "password12", "Demo Customer");
  await completeOnboarding(page);
  await rpc(page, "spaces/create", { name: "Work" });
  await page.route("**/api/auth/capabilities", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
  });
  await page.route("**/rpc/me", (route) => enableBilling(route, "me"));
  await page.route("**/rpc/bootstrap", (route) => enableBilling(route, "bootstrap"));
  await page.route("**/rpc/billing/status", (route) =>
    route.fulfill({
      json: {
        json: billingStatus({
          access: true,
          trialAvailable: false,
          funding: "byok",
          byokTier: "pro",
          state: "active",
          hasCustomer: true,
          computerHoursLeft: 400,
          standardComputerHours: true,
        }),
      },
    }),
  );
  const available = ["standard", "large"];
  const sizes: Record<string, string | null> = { account: "standard", space: null };
  await page.route("**/rpc/cloudComputers/size/get", (route) => {
    const scope: string = route.request().postDataJSON()?.json?.scope;
    const size = sizes[scope] ?? null;
    return route.fulfill({
      json: { json: { savedSize: size, size, available, canManage: true } },
    });
  });
  let sizedTo: unknown = null;
  await page.route("**/rpc/cloudComputers/size/set", async (route) => {
    sizedTo = route.request().postDataJSON()?.json;
    const { scope, size } = sizedTo as { scope: string; size: string | null };
    sizes[scope] = size;
    await route.fulfill({ json: { json: { ok: true } } });
  });
  await page.reload();
  const settings = await openUserSettings(page, "computer");
  const accountSize = settings.getByRole("combobox", { name: "Size", exact: true });
  await expect(accountSize).toHaveText("Standard");
  await expect(settings.getByText("Team Computer")).toHaveCount(0);
  await accountSize.click();
  await expect(page.getByRole("option", { name: "Extra large (uses 4× hours)" })).toBeVisible();
  await captureScreenshot(page, testInfo, "computers-cloud-sizes");
  await page.getByRole("option", { name: "Large (uses 2× hours)" }).click();
  await expect.poll(() => sizedTo).toEqual({ scope: "account", size: "large" });
  await expect(accountSize).toHaveText("Large (uses 2× hours)");
  await expect(settings.getByText("Applies on next start.")).toBeVisible();
  await captureScreenshot(page, testInfo, "computers-account-size");

  await accountSize.click();
  await page.getByRole("option", { name: "Extra large (uses 4× hours)" }).click();
  await expect(settings.getByText("Your plan does not include this size.")).toBeVisible();
  await captureScreenshot(page, testInfo, "computers-size-upgrade");
  await settings.getByRole("button", { name: "Upgrade" }).click();
  await expect(settings).toHaveAttribute("data-settings-section", "billing");

  // A Space follows the account's size until it chooses its own.
  await page.goto("/app?settings=spaces");
  const spaces = page.getByTestId("user-settings");
  await spaces
    .getByRole("button", { name: /^Manage / })
    .first()
    .click();
  const overrides = spaces.getByTestId("space-setting-overrides");
  const spaceSize = overrides.getByRole("combobox", { name: "Computer size" });
  await expect(spaceSize).toHaveText("Same as yours");
  await spaceSize.scrollIntoViewIfNeeded();
  await captureScreenshot(page, testInfo, "space-computer-size-same");
  await spaceSize.click();
  await page.getByRole("option", { name: "Large (uses 2× hours)" }).click();
  await expect.poll(() => sizedTo).toEqual({ scope: "space", size: "large" });
  await expect(spaceSize).toHaveText("Large (uses 2× hours)");
  await captureScreenshot(page, testInfo, "space-computer-size");
});

test("yearly billing shows the monthly computer reset separately from renewal", async ({
  page,
}, testInfo) => {
  await signup(page, `annual-hours-${Date.now()}@rakazo.test`, "password12", "Demo Customer");
  await completeOnboarding(page);
  await page.route("**/api/auth/capabilities", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
  });
  await page.route("**/rpc/me", (route) => enableBilling(route, "me"));
  await page.route("**/rpc/bootstrap", (route) => enableBilling(route, "bootstrap"));
  const status = billingStatus({
    access: true,
    trialAvailable: false,
    funding: "byok",
    byokTier: "max",
    byokPriceCents: 94800,
    byokInterval: "year",
    state: "active",
    hasCustomer: true,
    currentPeriodEndsAt: "2031-01-15T12:00:00.000Z",
    computerHoursLeft: 180,
    computerHoursResetAt: "2030-02-15T12:00:00.000Z",
  });
  await page.route("**/rpc/billing/status", (route) => route.fulfill({ json: { json: status } }));
  await page.reload();
  const settings = await openUserSettings(page, "billing");
  await expect(settings.getByText("Resets Feb 15, 2030", { exact: true })).toBeVisible();
  await expect(settings.getByText("Renews Jan 15, 2031", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "billing-annual-computer-reset");
});

test("an expired upgrade offers a new quote without old transfer instructions", async ({
  page,
}, testInfo) => {
  await signup(page, `expired-upgrade-${Date.now()}@example.test`, "password12", "Demo Customer");
  await completeOnboarding(page);
  const order: BillingOrder = {
    id: "expired-upgrade",
    code: "VNBEXPIRED",
    tier: "pro",
    tierName: "Team",
    interval: "month",
    amount: 510_000,
    credit: 289_000,
    currency: "vnd",
    receivedAmount: 0,
    status: "expired",
    createdAt: "2026-06-02T00:00:00Z",
    expiresAt: "2026-06-03T00:00:00Z",
    paidAt: null,
    periodStartsAt: null,
    periodEndsAt: null,
    payment: {
      bankCode: "TEST",
      bankName: "Example Bank",
      accountNumber: "0123456789",
      accountHolder: "Demo",
      transferContent: "VNBEXPIRED",
      qrUrl: "https://example.test/expired-qr",
    },
  };
  await page.route("**/rpc/billing/getOrder", (route) => route.fulfill({ json: { json: order } }));
  await page.goto(`/billing/pay/${order.id}`);
  const payment = page.getByTestId("prepaid-payment-page");
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(payment.getByRole("button", { name: "Create new payment order" })).toBeVisible();
    await expect(payment.getByRole("img", { name: "Bank transfer QR code" })).toHaveCount(0);
    await expect(payment.getByRole("button", { name: /^Copy/ })).toHaveCount(0);
    await expect(payment).not.toContainText(order.payment.accountNumber);
    await expect(payment).not.toContainText("510,000");
    expect(await payment.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await captureScreenshot(page, testInfo, `prepaid-expired-${width}`);
  }
});

test("prepaid pricing showcase at desktop and phone widths", async ({ page }, testInfo) => {
  await signup(page, `plan-cards-${Date.now()}@example.test`, "password12", "Demo Customer");
  await completeOnboarding(page);
  await page.route("**/api/auth/capabilities", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
  });
  await page.route("**/rpc/me", (route) => enableBilling(route, "me"));
  await page.route("**/rpc/bootstrap", (route) => enableBilling(route, "bootstrap"));
  const status = billingStatus({
    funding: null,
    prepaid: true,
    phoneTrialRequired: true,
    creditPurchasesEnabled: false,
    trialDays: 12,
    cloudPricing: {
      trialHours: 17,
      trialStorageGB: 7,
      vatRatePercent: 5,
      foundingEndsAt: new Date(Date.now() + 273_929_000).toISOString(),
      foundingMonths: 3,
      foundingRemainingSlots: 17,
      listMonthlyVnd: { standard: 333_900, pro: 667_800 },
      foundingTotalSlots: 33,
      showcase: {
        banner: {
          lead: "Ưu đãi thử nghiệm",
          title: "So sánh các gói minh họa của VNBot Cloud",
          subtitle: "Ưu đãi minh họa cho kỳ đăng ký đầu tiên",
          cta: "So sánh các gói",
        },
        tiers: {
          trial: { tagline: "Khám phá với nhóm nhỏ" },
          standard: { tagline: "Dành cho nhóm đang phát triển" },
          pro: { tagline: "Thêm dung lượng cho công việc hằng ngày", badge: "Mở rộng" },
        },
        rows: [
          {
            group: "Tính năng minh họa",
            label: "Ví dụ: thư viện bot",
            values: { trial: true, standard: true, pro: true },
          },
          {
            label: "Ví dụ: tùy chọn nâng cao",
            values: { trial: false, standard: true, pro: true },
          },
          {
            label: "Ví dụ: bộ gợi ý",
            values: { trial: "Cơ bản", standard: "Mở rộng", pro: "Đầy đủ" },
            accent: ["standard", "pro"],
          },
          {
            group: "Cộng tác",
            label: "Ví dụ: mẫu chia sẻ",
            values: { trial: false, standard: false, pro: true },
          },
        ],
        comparison: { text: "Ví dụ so sánh", strike: "Mức cũ", highlight: "Mức minh họa" },
      },
    },
    price: { ...price, currency: "vnd" },
    byokTiers: [
      {
        ...tiers[0]!,
        name: "Standard",
        monthlyPriceCents: 222_600,
        annualPriceCents: 3_339_000,
        computerHours: 80,
        memberLimit: 4,
        storageLimitBytes: 31e9,
      },
      {
        ...tiers[1]!,
        name: "Pro",
        monthlyPriceCents: 445_200,
        annualPriceCents: 6_678_000,
        computerHours: 160,
        memberLimit: 12,
        storageLimitBytes: 61e9,
      },
    ],
  });
  await page.route("**/rpc/billing/status", (route) => route.fulfill({ json: { json: status } }));
  await page.evaluate(() => localStorage.setItem("rakazo.uiLocale", "vi"));
  await page.reload();
  const paywall = page.getByTestId("billing-paywall");
  await expect(
    paywall.getByRole("heading", { name: "So sánh các gói minh họa của VNBot Cloud" }),
  ).toBeVisible();
  await expect(paywall.getByRole("timer").getByText("Ngày", { exact: true })).toBeVisible();
  await expect(paywall.getByText("Trải nghiệm", { exact: true })).toBeVisible();
  await expect(paywall.getByText("1X", { exact: true })).toBeVisible();
  await expect(paywall.getByText("2X", { exact: true })).toBeVisible();
  await expect(paywall.locator("s").first()).toHaveText("318.000đ");
  await expect(paywall.getByText("Giá chưa gồm VAT (+5%)")).toBeVisible();
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await paywall.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      const rows = paywall.locator(".pricing-card .pricing-usage");
      const boxes = await rows.evaluateAll((elements) =>
        elements.map((element) => {
          const box = element.getBoundingClientRect();
          return { x: box.x, y: box.y };
        }),
      );
      expect(boxes).toHaveLength(3);
      expect(new Set(boxes.map(({ x }) => x)).size).toBe(width === 1280 ? 3 : 1);
      expect(new Set(boxes.map(({ y }) => y)).size).toBe(width === 1280 ? 1 : 3);
      await captureScreenshot(page, testInfo, `pricing-${theme}-${width}`);
    }
  }
  await page.setViewportSize({ width: 360, height: 900 });
  expect(await paywall.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.getByRole("button", { name: /^Hằng năm/ }).click();
  await expect(paywall.getByText("3.180.000đ", { exact: true })).toBeVisible();
  await expect(paywall.getByText("212.000đ", { exact: true })).toHaveCount(0);
  await expect(paywall.getByText(/^≈ 9\.000đ\/ngày/)).toBeVisible();
  status.state = "canceled";
  status.trialAvailable = false;
  status.retentionEndsAt = "2027-01-02T12:00:00Z";
  await page.reload();
  await expect(page.getByRole("heading", { name: "Cách tiếp tục" })).toBeVisible();
  await page.getByRole("button", { name: "Đưa bot về máy của bạn" }).click();
  await captureScreenshot(page, testInfo, "prepaid-continuation");
});

test("prepaid trial invites return after an extension ends", async ({ page }, testInfo) => {
  await signup(page, `trial-invite-${Date.now()}@example.test`, "password12", "Demo Customer");
  await completeOnboarding(page);
  await page.route("**/api/auth/capabilities", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
  });
  await page.route("**/rpc/me", (route) => enableBilling(route, "me"));
  await page.route("**/rpc/bootstrap", (route) => enableBilling(route, "bootstrap"));
  const status = billingStatus({
    access: false,
    prepaid: true,
    funding: "byok",
    phoneTrialRequired: true,
    trialAvailable: false,
    state: "canceled",
    hasCustomer: true,
    trialEndsAt: "2026-02-21T12:00:00Z",
    retentionEndsAt: "2026-03-23T12:00:00Z",
    price: { ...price, currency: "vnd" },
    byokTiers: tiers.slice(0, 2),
  });
  const invite = {
    url: "https://example.test/sign-up?ref=demo",
    used: 0,
    limit: 3,
    extensionDays: 5,
    extensionComputerPercent: 25,
  };
  await page.route("**/rpc/billing/status", (route) => route.fulfill({ json: { json: status } }));
  await page.evaluate(() => localStorage.setItem("rakazo.uiLocale", "vi"));
  const offer = page.getByRole("button", { name: "Mời bạn để nhận thêm 5 ngày" });
  const dialog = page.getByRole("dialog", { name: "Mời bạn dùng VNBot" });
  for (const round of ["ended-trial", "ended-extension"]) {
    status.prepaidTrialInvite = { ...invite, used: round === "ended-trial" ? 0 : 1 };
    await page.reload();
    await expect(offer).toBeVisible();
    await expect(
      page.getByText(`Đã dùng ${status.prepaidTrialInvite.used}/3 lượt mời`),
    ).toBeVisible();
    await expect(page.getByText("Thêm 25% hạn mức máy Cloud", { exact: true })).toBeVisible();
    if (round === "ended-extension") {
      await offer.click();
      await expect(dialog).toContainText("25% hạn mức máy Cloud");
      await expect(dialog.getByRole("textbox", { name: "Link mời" })).toHaveValue(invite.url);
    }
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 900 });
        if (round === "ended-trial") await offer.scrollIntoViewIfNeeded();
        await captureScreenshot(page, testInfo, `trial-invite-${round}-${theme}-${width}`);
      }
    }
    if (round === "ended-trial") {
      status.state = "trialing";
      status.access = true;
      status.prepaidTrialInvite = { ...invite, used: 1 };
      status.trialEndsAt = "2026-02-26T12:00:00Z";
      status.retentionEndsAt = "2026-03-28T12:00:00Z";
      await page.goto("/app?plans");
      await expect(offer).toBeVisible();
      await expect(page.getByText("Đã dùng 1/3 lượt mời")).toBeVisible();
      status.state = "canceled";
      status.access = false;
    }
  }
  status.prepaidTrialInvite = { ...invite, used: 3, url: undefined };
  await page.reload();
  await expect(page.getByText("Đã dùng hết 3 lượt mời")).toBeVisible();
  await expect(offer).toHaveCount(0);
});

test("Free members can discover their benefits in Settings", async ({ page }, testInfo) => {
  await signup(page, `free-benefits-${Date.now()}@example.test`, "password12", "Free Member");
  await completeOnboarding(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  const settings = await openUserSettings(page);
  await settings.getByTestId("settings-nav-benefits").click();
  await expect(settings.getByRole("heading", { name: "Hệ sinh thái AIKING" })).toBeVisible();
  await expect(settings.getByText("VNBot Cloud is coming soon.", { exact: true })).toBeVisible();
  await expect(settings.getByRole("link", { name: /Khám phá gói Standard/ })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "benefits-desktop");
  await settings.getByTestId("settings-nav-general").click();
  await settings.getByTestId("ui-locale-select").click();
  await page.getByRole("option", { name: "Tiếng Việt", exact: true }).click();
  await settings.getByTestId("settings-nav-benefits").click();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(settings.getByRole("heading", { name: "Hệ sinh thái AIKING" })).toBeVisible();
  await expect(settings.getByRole("heading", { name: "Miễn phí" })).toBeVisible();
  await expect(settings.getByText("VNBot Cloud sắp ra mắt.")).toBeVisible();
  await captureScreenshot(page, testInfo, "benefits-narrow");
});

test("trial refusal shows a support reference and returns to plans", async ({ page }, testInfo) => {
  await signup(page, `trial-limit-${Date.now()}@example.test`, "password12", "Demo Customer");
  await completeOnboarding(page);
  await page.route("**/api/auth/capabilities", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
  });
  await page.route("**/rpc/me", (route) => enableBilling(route, "me"));
  await page.route("**/rpc/bootstrap", (route) => enableBilling(route, "bootstrap"));
  const status = billingStatus({
    prepaid: true,
    funding: null,
    phoneTrialRequired: true,
    price: { ...price, currency: "vnd" },
    byokTiers: tiers.slice(0, 2),
  });
  await page.route("**/rpc/billing/status", (route) => route.fulfill({ json: { json: status } }));
  await page.route("**/rpc/billing/requestTrialCode", (route) =>
    route.fulfill({
      status: 409,
      json: {
        json: {
          defined: false,
          status: 409,
          code: "TRIAL_START_LIMIT",
          message: "A free trial has already been used here. Choose a plan or contact support.",
          data: { reference: "a1234567890bcd" },
        },
      },
    }),
  );
  await page.evaluate(() => localStorage.setItem("rakazo.uiLocale", "vi"));
  await page.reload();
  const paywall = page.getByTestId("billing-paywall");
  await paywall.getByTestId("phone-trial-banner").getByRole("button").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("0912345678");
  await dialog.locator("button[type=submit]").click();
  await expect(dialog.getByRole("alert")).toContainText("a1234567890bcd");
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await captureScreenshot(page, testInfo, `trial-refusal-${theme}-${width}`);
    }
  }
  await dialog.getByRole("button", { name: "Chọn gói" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(paywall).toBeVisible();
});

for (const script of ["blocked", "served"] as const) {
  test(`the device check loads only at the phone step, and a ${script} script lets the trial finish`, async ({
    page,
  }) => {
    let asked = 0;
    let loaded = 0;
    await page.route("**/rpc/billing/trialDeviceCheck", (route) => {
      asked += 1;
      return route.fulfill({ json: { json: { script: "/api/trial-device.js" } } });
    });
    await page.route("**/api/trial-device.js*", (route) => {
      loaded += 1;
      return script === "blocked"
        ? route.abort("blockedbyclient")
        : route.fulfill({
            contentType: "text/javascript",
            body: 'export default async () => async () => "synthetic-event";',
          });
    });
    await signup(page, `trial-device-${script}-${Date.now()}@example.test`, "password12", "Demo");
    await completeOnboarding(page);
    await page.route("**/api/auth/capabilities", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
    });
    await page.route("**/rpc/me", (route) => enableBilling(route, "me"));
    await page.route("**/rpc/bootstrap", (route) => enableBilling(route, "bootstrap"));
    const status = billingStatus({
      prepaid: true,
      funding: null,
      phoneTrialRequired: true,
      price: { ...price, currency: "vnd" },
      byokTiers: tiers.slice(0, 2),
    });
    await page.route("**/rpc/billing/status", (route) => route.fulfill({ json: { json: status } }));
    const sent: unknown[] = [];
    await page.route("**/rpc/billing/requestTrialCode", (route) => {
      sent.push(route.request().postDataJSON().json);
      return route.fulfill({
        json: { json: { ok: true, expiresInSeconds: 600, resendAfterSeconds: 60 } },
      });
    });
    await page.route("**/rpc/billing/verifyTrialCode", (route) => {
      sent.push(route.request().postDataJSON().json);
      return route.fulfill({ json: { json: { ...status, access: true, state: "trialing" } } });
    });

    await page.reload();
    const paywall = page.getByTestId("billing-paywall");
    await expect(paywall.getByTestId("phone-trial-banner")).toBeVisible();
    expect([asked, loaded]).toEqual([0, 0]);

    await paywall.getByTestId("phone-trial-banner").getByRole("button").click();
    const dialog = page.getByRole("dialog");
    await expect.poll(() => loaded).toBe(1);
    await dialog.getByRole("textbox").fill("0912345678");
    await dialog.locator("button[type=submit]").click();
    await dialog.getByPlaceholder("000000").fill("123456");
    await dialog.locator("button[type=submit]").click();
    await expect(dialog).toHaveCount(0);
    expect([asked, loaded]).toEqual([1, 1]);

    const event = script === "served" ? { deviceEvent: "synthetic-event" } : {};
    expect(sent).toEqual([
      { phone: "0912345678", ...event },
      { phone: "0912345678", code: "123456", ...event },
    ]);
  });
}

test("VAT invoice details are optional and remain available after payment", async ({
  page,
}, testInfo) => {
  await signup(page, `vat-invoice-${Date.now()}@example.test`, "password12", "Demo Buyer");
  await completeOnboarding(page);
  await page.evaluate(() => localStorage.setItem("rakazo.uiLocale", "vi"));
  const details = {
    buyerName: "Người mua mẫu",
    companyName: "",
    taxId: "000000000000",
    address: "Địa chỉ mẫu",
    phone: "0900000000",
    email: "vat@example.test",
  };
  let order: BillingOrder = {
    id: "vat-form-example",
    code: "VNBEXAMPLE",
    tier: "standard",
    tierName: "Standard",
    interval: "month",
    amount: 100,
    receivedAmount: 0,
    currency: "vnd",
    status: "pending",
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    paidAt: null,
    periodStartsAt: null,
    periodEndsAt: null,
    payment: {
      bankCode: "TEST",
      bankName: "Ngân hàng mẫu",
      accountNumber: "0000000000",
      accountHolder: "VNBot",
      transferContent: "VNBEXAMPLE",
      qrUrl: "/icon-192.png",
    },
  };
  await page.route("**/rpc/billing/getOrder", (route) => route.fulfill({ json: { json: order } }));
  await page.route("**/rpc/billing/requestCompanyInvoice", async (route) => {
    expect(route.request().postDataJSON().json).toEqual({ orderId: order.id, details });
    order = { ...order, companyInvoice: "requested", invoiceDetails: details };
    await route.fulfill({ json: { json: { ok: true } } });
  });
  await page.goto(`/billing/pay/${order.id}`);
  await page.getByText("Tôi cần hóa đơn VAT", { exact: true }).click();
  const fields = page.locator("form").getByRole("textbox");
  await expect(fields).toHaveCount(6);
  await page.getByRole("button", { name: "Lưu thông tin hóa đơn" }).click();
  await expect(page.getByLabel("Mã số thuế hoặc CCCD")).toHaveAttribute("aria-invalid", "true");
  for (const [label, value] of [
    ["Tên người mua", details.buyerName],
    ["Mã số thuế hoặc CCCD", "0000 0000 0000"],
    ["Địa chỉ", details.address],
    ["Số điện thoại", details.phone],
    ["Email", details.email],
  ] as const) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await page.getByRole("button", { name: "Lưu thông tin hóa đơn" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Đã lưu thông tin hóa đơn VAT" }),
  ).toBeVisible();
  order = {
    ...order,
    status: "paid",
    paidAt: new Date().toISOString(),
    receivedAmount: order.amount,
  };
  await page.reload();
  await page.getByText("Đã lưu thông tin hóa đơn VAT").click();
  await expect(page.getByLabel("Tên người mua")).toHaveValue(details.buyerName);
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const form = page.locator("form");
      expect(await form.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await captureScreenshot(page, testInfo, `vat-invoice-${theme}-${width}`);
    }
  }
  order = { ...order, companyInvoice: "issued", invoiceIssuedAt: new Date().toISOString() };
  await page.reload();
  await page.getByText(/^Đã xuất hóa đơn ngày/).click();
  await expect(page.getByLabel("Tên người mua")).not.toBeEditable();
  await expect(page.getByRole("button", { name: "Lưu thông tin hóa đơn" })).toHaveCount(0);
  await page.route("**/rpc/billing/eraseInvoiceDetails", async (route) => {
    order = { ...order, invoiceDetails: undefined };
    await route.fulfill({ json: { json: { ok: true } } });
  });
  await page.getByRole("button", { name: "Xóa thông tin đã lưu" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Xóa thông tin hóa đơn đã lưu?");
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await captureScreenshot(page, testInfo, `vat-invoice-erase-${width}`);
  }
  await confirm.getByRole("button", { name: "Xóa", exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByLabel("Tên người mua")).toHaveCount(0);
  await expect(page.getByText(/^Đã xuất hóa đơn ngày/)).toBeVisible();
});
