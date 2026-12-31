// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { expect, test } from "@playwright/test";
import { captureScreenshot, signup } from "../../helpers/helpers";

test("accounting reviews and marks a Cloud invoice at desktop and phone widths", async ({
  page,
}, testInfo) => {
  await signup(
    page,
    `operations-${Date.now()}@example.test`,
    "fixture-password12",
    "Fixture operator",
  );
  await page.route("**/rpc/me", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { json: { ...body.json, cloudOperationsRole: "accounting" } },
    });
  });
  let issuedAt: string | null = null;
  await page.route("**/rpc/cloudOperations/**", async (route) => {
    const path = new URL(route.request().url()).pathname.split("/").at(-1);
    const now = new Date();
    if (path === "passkeyStatus")
      return route.fulfill({
        json: { json: { hasDevice: true, expiresAt: new Date(+now + 60_000).toISOString() } },
      });
    if (path === "keepOpen")
      return route.fulfill({
        json: { json: { expiresAt: new Date(+now + 60_000).toISOString() } },
      });
    if (path === "issueInvoice") {
      issuedAt = now.toISOString();
      return route.fulfill({ json: { json: { ok: true } } });
    }
    if (path === "buyer")
      return route.fulfill({
        json: {
          json: {
            buyer: {
              buyerName: "Fixture buyer",
              companyName: null,
              taxId: null,
              address: null,
              phone: "•••047",
              email: "buyer@example.test",
            },
            erasedAt: null,
          },
        },
      });
    if (path === "orders") {
      const waiting = route.request().postDataJSON()?.json?.waiting;
      return route.fulfill({
        json: {
          json: {
            next: null,
            rows:
              issuedAt && waiting
                ? []
                : [
                    {
                      code: "VNBTESTCLOUD",
                      status: "paid",
                      amountMinor: 100,
                      currency: "vnd",
                      vatRatePercent: 10,
                      paidAt: now.toISOString(),
                      issuedAt,
                      erasedAt: null,
                      hasBuyer: true,
                    },
                  ],
          },
        },
      });
    }
    return route.fallback();
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/cloud\/orders$/);
  await expect(page.getByRole("navigation").getByRole("link")).toHaveCount(1);
  await expect(page.getByText("VNBTESTCLOUD", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "cloud-operations-orders-desktop");
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByRole("button", { name: /Buyer details|Thông tin người mua/ }).click();
  await expect(page.getByText("•••047")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await captureScreenshot(page, testInfo, "cloud-operations-orders-phone");
  await page.getByRole("button", { name: /Mark as issued|Đánh dấu đã xuất/ }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: /Mark as issued|Đánh dấu đã xuất/ })
    .click();
  await expect(page.getByText(/^(Issued|Đã xuất)$/)).toBeVisible();
  await page.getByRole("button", { name: /Awaiting invoice|Chờ xuất hóa đơn/ }).click();
  await expect(
    page.getByText(/No orders are awaiting an invoice|Không có đơn chờ xuất hóa đơn/),
  ).toBeVisible();
});

test("an admin reads every operations page in Vietnamese at desktop and phone widths", async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => localStorage.setItem("rakazo.uiLocale", "vi"));
  await signup(
    page,
    `operations-admin-${Date.now()}@example.test`,
    "fixture-password12",
    "Fixture admin",
  );
  await page.route("**/rpc/me", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { json: { ...body.json, isAdmin: true, cloudOperationsRole: "admin" } },
    });
  });
  const at = "2026-05-04T03:20:00.000Z";
  const customer = {
    phone: "•••047",
    endsAt: at,
    giftCredits: 0,
    boughtCredits: 0,
    invitedFriends: 0,
    computer: null,
    lastActivityAt: at,
  };
  const pages: Record<string, unknown> = {
    summary: {
      newTrials: 12,
      phoneCodes: { used: 46, limit: 300 },
      runningComputers: 9,
      waitingInvoices: 3,
      machineCostMicros: 1_250_000,
    },
    customers: {
      next: null,
      rows: [
        {
          ...customer,
          id: "one",
          name: "Cửa hàng hoa Fixture",
          email: "flowers@example.test",
          status: "active",
          plan: "pro",
          planCredits: 420,
          giftCredits: 50,
          invitedFriends: 2,
          computer: { state: "running", size: "large" },
        },
        {
          ...customer,
          id: "two",
          name: "Nguyễn Fixture",
          email: "a-rather-long-customer-address@subdomain.example.test",
          status: "trialing",
          plan: "trial",
          planCredits: 65,
          computer: { state: "suspended", size: "small" },
        },
        {
          ...customer,
          id: "three",
          name: "Fixture no plan",
          email: "three@example.test",
          phone: null,
          status: "none",
          plan: null,
          endsAt: null,
          planCredits: null,
          giftCredits: null,
          boughtCredits: null,
        },
      ],
    },
    orders: {
      next: null,
      rows: (["paid", "refunded", "pending"] as const).map((status, index) => ({
        code: `VNBTEST${index}`,
        status,
        amountMinor: 110_000,
        currency: "vnd",
        vatRatePercent: 10,
        paidAt: status === "pending" ? null : at,
        issuedAt: null,
        erasedAt: null,
        hasBuyer: status === "paid",
      })),
    },
    computers: {
      next: null,
      rows: [
        {
          id: "one",
          name: "Cửa hàng hoa Fixture",
          email: "flowers@example.test",
          size: "large",
          runningSince: at,
          creditsUsed: 36.5,
        },
      ],
    },
    audit: {
      next: null,
      rows: [
        {
          id: "2",
          action: "invoiceIssued",
          actorEmail: "accounting@example.test",
          target: "VNBTEST0",
          role: null,
          createdAt: at,
        },
        {
          id: "1",
          action: "roleAdded",
          actorEmail: "admin@example.test",
          target: "accounting@example.test",
          role: "accounting",
          createdAt: at,
        },
      ],
    },
    grants: { next: null, rows: [{ email: "accounting@example.test", role: "accounting" }] },
  };
  let confirmed = false;
  await page.route("**/rpc/cloudOperations/**", async (route) => {
    const path = new URL(route.request().url()).pathname.split("/").at(-1)!;
    const expiresAt = new Date(Date.now() + 600_000).toISOString();
    if (path === "keepOpen") return route.fulfill({ json: { json: { expiresAt } } });
    if (path === "passkeyStatus")
      return route.fulfill({
        json: { json: { hasDevice: confirmed, expiresAt: confirmed ? expiresAt : null } },
      });
    return path in pages
      ? route.fulfill({ json: { json: pages[path] } })
      : route.fulfill({ status: 404 });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/admin/cloud");
  await expect(page.getByRole("textbox")).toBeVisible();
  await captureScreenshot(page, testInfo, "cloud-operations-locked");
  confirmed = true;
  const sections = {
    summary: "46 / 300",
    customers: "flowers@example.test",
    orders: "VNBTEST0",
    computers: "36,5",
    audit: "VNBTEST0",
    grants: "accounting@example.test",
  };
  for (const [width, height, colorScheme] of [
    [1280, 800, "light"],
    [360, 740, "dark"],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme });
    for (const [section, text] of Object.entries(sections)) {
      await page.goto(section === "summary" ? "/admin/cloud" : `/admin/cloud/${section}`);
      await expect(page.getByText(text).first()).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        section,
      ).toBeLessThanOrEqual(width);
      await captureScreenshot(page, testInfo, `cloud-operations-${section}-${width}`);
    }
  }
});
