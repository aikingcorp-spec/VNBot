import { expect, test } from "@playwright/test";
import { captureScreenshot, signup } from "../helpers/helpers";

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
