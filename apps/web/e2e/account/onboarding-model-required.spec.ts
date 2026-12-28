import { expect, test } from "@playwright/test";
import type { BillingStatus } from "@rakazo/contracts";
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
