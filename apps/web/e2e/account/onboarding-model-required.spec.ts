import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { BillingStatus } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import { captureScreenshot, exploreAfterInterview, signup } from "../helpers/helpers";

test.afterEach(async ({ page }) => {
  // Not "wait": a handler whose fulfill() lost a race to the route teardown never settles,
  // and "wait" would then hang the test to its timeout.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("onboarding cannot continue with an empty or failed model catalog", async ({ page }) => {
  let unavailable: "empty" | "failed" = "empty";
  await page.route("**/rpc/me", async (route) => {
    // The reload below can cancel a profile read at any point while it is being rewritten.
    try {
      const response = await route.fetch();
      const body = (await response.json()) as { json: Record<string, unknown> };
      await route.fulfill({ response, json: { json: { ...body.json, needsModel: true } } });
    } catch {
      await route.abort().catch(() => {});
    }
  });
  await page.route("**/rpc/models/list", (route) =>
    unavailable === "failed" ? route.abort() : route.fulfill({ json: { json: [] } }),
  );
  const stamp = Date.now();
  await signup(page, `catalog-${stamp}@rakazo.test`, "password12", "Model setup");
  await exploreAfterInterview(page);

  await expect(page.getByRole("heading", { name: "Connect your AI account" })).toBeVisible();
  await expect(page.getByTestId("onboarding-model-skip")).toHaveCount(0);
  for (const next of ["empty", "failed"] as const) {
    if (next === "failed") {
      unavailable = next;
      await page.reload();
      await page.getByRole("button", { name: "I use another AI" }).click();
    }
    await expect(page.getByRole("heading", { name: "Connect your AI account" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeDisabled();
    await expect(page.getByRole("heading", { name: "Create your first bot" })).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Message Chief" })).toHaveCount(0);
  }
});

test("hosted compatible providers appear in onboarding and require a key", async ({
  page,
}, testInfo) => {
  await page.route("**/rpc/me", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { json: Record<string, unknown> };
    await route.fulfill({ response, json: { json: { ...body.json, needsModel: true } } });
  });
  const probes: Array<{ baseUrl: string; apiKey?: string }> = [];
  await page.route("**/rpc/models/probeOpenAiCompatible", (route) => {
    const input = route.request().postDataJSON().json as (typeof probes)[number];
    probes.push(input);
    const label = input.baseUrl.includes("concentrate.ai") ? "Concentrate Chat" : "Ollama Chat";
    return route.fulfill({
      json: {
        json: {
          models: ["first-model", "second-model"],
          modelLabels: { "first-model": label, "second-model": `${label} 2` },
        },
      },
    });
  });
  const stamp = Date.now();
  await signup(page, `hosted-models-${stamp}@rakazo.test`, "password12", "Model setup");
  await exploreAfterInterview(page);
  await expect(page.getByRole("heading", { name: "Connect your AI account" })).toBeVisible();
  await page.getByRole("button", { name: "More providers", exact: true }).click();
  const providerPicker = page.getByRole("combobox", { name: "Provider" });
  const continueButton = page.getByRole("button", { name: "Continue", exact: true });
  const apiKey = page.getByLabel("API key", { exact: true });
  // Named for its choice once one is made.
  const models = page.getByRole("button", { name: /^(Models from server|Choose a model)$/ });
  await providerPicker.click();
  await page.getByRole("option", { name: "Concentrate AI", exact: true }).click();
  await expect(page.getByLabel("OpenAI-compatible server URL", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Find models", exact: true })).toHaveCount(0);
  await expect(models).toHaveText("Choose a model");
  expect(probes).toEqual([{ baseUrl: "https://api.concentrate.ai/v1", apiProtocol: "responses" }]);
  await expect(continueButton).toBeDisabled();
  await captureScreenshot(page, testInfo, "onboarding-concentrate");
  await apiKey.fill("fake-concentrate-key");
  await models.click();
  await page.getByText("Concentrate Chat 2", { exact: true }).click();
  await expect(models).toHaveText("Concentrate Chat 2");
  await expect(continueButton).toBeEnabled();

  await providerPicker.click();
  await page.getByRole("option", { name: "Ollama Cloud", exact: true }).click();
  await expect(page.getByLabel("OpenAI-compatible server URL", { exact: true })).toHaveCount(0);
  await expect(continueButton).toBeDisabled();
  await apiKey.fill("   ");
  await expect(continueButton).toBeDisabled();
  await apiKey.fill("fake-ollama-key");
  await expect(models).toHaveText("Choose a model");
  expect(probes.at(-1)).toMatchObject({
    baseUrl: "https://ollama.com/v1",
    apiKey: "fake-ollama-key",
  });
  await expect(continueButton).toBeDisabled();
  await models.click();
  await page.getByText("Ollama Chat", { exact: true }).click();
  await expect(models).toHaveText("Ollama Chat");
  await expect(continueButton).toBeEnabled();
  await apiKey.fill("");
  await expect(continueButton).toBeDisabled();
});

test("Included AI is chosen like a provider, with nothing else to fill in", async ({
  page,
}, testInfo) => {
  await page.route("**/api/auth/capabilities", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), billing: true } });
  });
  for (const path of ["me", "bootstrap"]) {
    await page.route(`**/rpc/${path}`, async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { json?: Record<string, unknown> };
      const me = path === "me" ? body.json : body.json?.me;
      if (me)
        Object.assign(me, { needsModel: true, billingEnabled: true, needsGuidedOnboarding: false });
      await route.fulfill({ response, json: body });
    });
  }
  const status: BillingStatus = {
    access: true,
    canManage: true,
    creditPurchasesEnabled: true,
    funding: null,
    balanceUsd: 0,
    trialAvailable: false,
    trialDays: 0,
    state: "active",
    price: null,
    seats: 1,
    trialEndsAt: null,
    currentPeriodEndsAt: null,
    cancelAtPeriodEnd: false,
    hasCustomer: true,
  };
  await page.route("**/rpc/billing/status", (route) => route.fulfill({ json: { json: status } }));
  let funding: unknown = null;
  await page.route("**/rpc/billing/selectFunding", async (route) => {
    funding = route.request().postDataJSON().json;
    await route.fulfill({ json: { json: { ok: true } } });
  });
  await signup(page, `credits-${Date.now()}@rakazo.test`, "password12", "Credits");
  await exploreAfterInterview(page);
  await expect(page.getByRole("heading", { name: "Connect a model" })).toBeVisible({
    timeout: 20_000,
  });
  const creditsOption = page.getByRole("button", { name: "VNBot credits", exact: true });
  await expect(creditsOption).toBeVisible();
  await captureScreenshot(page, testInfo, "onboarding-provider-choices");
  await creditsOption.click();
  await expect(page.getByRole("combobox", { name: "Model", exact: true })).toHaveCount(0);
  await expect(page.getByLabel(/API key/)).toHaveCount(0);
  await captureScreenshot(page, testInfo, "onboarding-vnbot-credits");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect.poll(() => funding).toEqual({ funding: "credits", surface: "web" });
});

// Exercise the first screen users see after choosing an account. Playwright can
// click offscreen controls, so check their position before interacting with them.
async function subscriptionSetup(page: Page, provider: string) {
  await page.setViewportSize({ width: 390, height: 740 });
  const approval = deferred<void>();
  let finished = false;
  await page.route("**/rpc/me", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { json: Record<string, unknown> };
    body.json.needsModel = !finished;
    body.json.needsSignupSurvey = false;
    body.json.needsGuidedOnboarding = false;
    await route.fulfill({ response, json: body });
  });
  // Release the in-flight status request when the simulated provider approves.
  await page.route("**/rpc/models/completeOAuth", async (route) => {
    await approval.promise;
    await route.fulfill({ json: { json: { status: "ready" } } });
  });
  await page.route("**/rpc/models/finishOAuth", (route) => {
    finished = true;
    return route.fulfill({
      json: {
        json: {
          id: "test-account",
          provider,
          label: "Test account",
          hasKey: true,
          isDefault: true,
        },
      },
    });
  });
  return () => approval.resolve();
}

async function expectBeforeKeyChoices(page: Page, control: Locator) {
  await expect(control).toBeInViewport({ ratio: 1 });
  const alternative = page.getByText("Or use an API key", { exact: true });
  await expect(alternative).toBeVisible();
  const bottom = await control.evaluate((node) => node.getBoundingClientRect().bottom);
  expect(bottom).toBeLessThanOrEqual(
    await alternative.evaluate((node) => node.getBoundingClientRect().top),
  );
}

test("a device-code sign-in shows its setup before issuing the code", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  const authorize = await subscriptionSetup(page, "openai-codex");
  let codesIssued = 0;
  await page.route("**/rpc/models/beginOAuth", (route) => {
    codesIssued += 1;
    return route.fulfill({
      json: {
        json: {
          mode: "device-code",
          loginId: "login-e2e",
          provider: "openai-codex",
          verificationUri: "https://auth.example.test/device",
          userCode: "TI9B-J5KAM",
          expiresInSeconds: 900,
        },
      },
    });
  });
  await signup(page, `device-code-${stamp}@rakazo.test`, "password12", "Device Code Preview");
  await page.getByRole("button", { name: "Sign in with ChatGPT", exact: true }).click();
  await expect(
    page.getByText("Turn on device code sign-in in ChatGPT security settings"),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Open settings" })).toHaveAttribute(
    "href",
    "https://chatgpt.com/#settings/Security",
  );
  await expect(page.getByText("Workspace accounts need an admin to turn this on.")).toBeVisible();
  // The setting comes first, so the code's clock starts only once the person is ready.
  expect(codesIssued).toBe(0);
  await expectBeforeKeyChoices(page, page.getByRole("button", { name: "Get code" }));
  await captureScreenshot(page, testInfo, "onboarding-device-code-setup");
  const opened = page.waitForEvent("popup", { timeout: 1000 }).catch(() => null);
  await page.getByRole("button", { name: "Get code" }).click();
  await expect(page.getByText("TI9B-J5KAM")).toBeVisible();
  // The page opens only when the person asks, so they never land there without the code.
  expect(await opened).toBeNull();
  await expect(page.getByRole("link", { name: "Copy code and open" })).toHaveAttribute(
    "href",
    "https://auth.example.test/device",
  );
  await captureScreenshot(page, testInfo, "onboarding-device-code-sign-in");
  expect(codesIssued).toBe(1);
  authorize();
  await expect(page).toHaveURL(/\/app\//, { timeout: 20_000 });
});

test("a pasted-code sign-in opens its page from a click and then takes the code", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  const authorize = await subscriptionSetup(page, "anthropic");
  await page.route("**/rpc/models/submitOAuthCode", (route) => {
    expect(route.request().postDataJSON().json).toEqual({
      loginId: "login-e2e",
      code: "test-code",
    });
    authorize();
    return route.fulfill({ json: { json: { ok: true } } });
  });
  await page.route("**/rpc/models/beginOAuth", (route) =>
    route.fulfill({
      json: {
        json: {
          mode: "auth-url",
          loginId: "login-e2e",
          provider: "anthropic",
          verificationUri: "https://auth.example.test/oauth/authorize?state=e2e",
          expiresInSeconds: 900,
        },
      },
    }),
  );
  await signup(page, `paste-code-${stamp}@rakazo.test`, "password12", "Paste Code Preview");
  await page.getByRole("button", { name: "Claude subscription", exact: true }).click();
  await page.getByRole("button", { name: "Sign in with Claude", exact: true }).click();
  const open = page.getByRole("link", { name: "Open auth.example.test" });
  await expect(open).toHaveAttribute("href", "https://auth.example.test/oauth/authorize?state=e2e");
  const code = page.getByRole("textbox", { name: "Code from auth.example.test" });
  await expectBeforeKeyChoices(page, code);
  // The sign-in moves on by itself once the code is in.
  await expect(page.getByRole("button", { name: "Continue" })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "onboarding-paste-code-sign-in");
  await code.fill("test-code");
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page).toHaveURL(/\/app\//, { timeout: 20_000 });
});
