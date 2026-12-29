import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, signup } from "../helpers/helpers";

const app = (slug: string, name: string) => ({
  connectorId: "sample",
  slug,
  name,
  description: `${name} for a sample shop`,
  logo: null,
  connected: false,
  noAuth: false,
});
const plugin = (name: string, description: string, included: boolean) => ({
  id: name,
  name,
  displayName: name,
  description,
  keywords: [],
  category: "sales",
  logo: null,
  homepage: null,
  domains: [],
  registry: "AIKING",
  official: true,
  includedWithSubscription: included,
  supportedHere: true,
  source: `https://plugins.example.test/${name}`,
  installedSource: `https://plugins.example.test/${name}`,
  hasConnector: true,
  skillCount: 1,
});

test("Integrations opens on popular apps, VNBot plugins and one filtered list", async ({
  page,
}, testInfo) => {
  await page.route("**/rpc/connections/catalog", (route) =>
    route.fulfill({
      json: {
        json: [
          app("notion", "Notion"),
          app("shopify", "Shopify"),
          app("github", "GitHub"),
          app("gmail", "Gmail"),
          app("googlesheets", "Google Sheets"),
          app("googlecalendar", "Google Calendar"),
          app("googledrive", "Google Drive"),
          app("facebook", "Facebook"),
          app("slack", "Slack"),
          app("hubspot", "HubSpot"),
          app("canva", "Canva"),
          app("orbit", "Orbit"),
        ],
      },
    }),
  );
  await page.route("**/rpc/marketplace/catalog", (route) =>
    route.fulfill({
      json: {
        json: {
          entries: [
            plugin("Chăm khách", "Trả lời tin mới, nhắc khách chưa chốt đơn", true),
            plugin("Báo cáo bán hàng", "Doanh thu mỗi sáng, thành một trang đẹp", false),
            plugin("Viết bài đăng", "Soạn bài và ảnh theo sản phẩm", false),
            plugin("Nhắc công nợ", "Theo dõi ai còn nợ và soạn tin nhắc", true),
          ],
          unavailableRegistries: [],
          skippedEntries: 0,
        },
      },
    }),
  );
  await signup(page, `integrations-home-${Date.now()}@rakazo.test`, "password12", "Shop Owner");
  await completeOnboarding(page);
  await page.evaluate(() => localStorage.setItem("rakazo.uiLocale", "vi"));
  await page.reload();
  await page.getByRole("button", { name: "Kết nối ứng dụng", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tích hợp", exact: true });
  const popular = dialog.getByTestId("featured-connectors");
  await expect(popular.getByRole("button").first()).toHaveAccessibleName("Thêm Zalo");
  await expect(popular.getByRole("button")).toHaveCount(6);
  await expect(dialog.getByTestId("own-plugin")).toHaveCount(3);
  await captureScreenshot(page, testInfo, "integrations-home");

  const filters = dialog.getByTestId("integration-categories");
  await filters.getByRole("button", { name: "Bán hàng", exact: true }).click();
  const list = dialog.getByTestId("plugin-section");
  await expect(list.getByRole("button", { name: "Thêm Shopify", exact: true })).toBeVisible();
  await expect(list.getByRole("button", { name: "Thêm GitHub", exact: true })).toHaveCount(0);

  await popular.getByRole("button", { name: "Thêm Gmail", exact: true }).click();
  const detail = dialog.getByTestId("connection-detail");
  await expect(detail.getByText("Đọc và soạn thư", { exact: true })).toBeVisible();
  await expect(detail.getByRole("button", { name: "Kết nối Gmail", exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "integrations-app");
  await detail.getByRole("button", { name: "Quay lại", exact: true }).click();

  await dialog.getByRole("button", { name: "Xem tất cả", exact: true }).click();
  await expect(dialog.getByText("Nhắc công nợ", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "integrations-own");
  await dialog.getByRole("button", { name: "Quay lại", exact: true }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "integrations-home-phone");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await captureScreenshot(page, testInfo, "integrations-home-dark");
});

test("a server without a Composio key asks for it first", async ({ page }, testInfo) => {
  await page.route("**/rpc/connections/catalog", (route) => route.fulfill({ json: { json: [] } }));
  await page.route("**/rpc/integrationSetup/get", (route) =>
    route.fulfill({
      json: {
        json: { canConfigure: true, providers: [{ id: "composio", configured: false }] },
      },
    }),
  );
  await signup(page, `home-key-${Date.now()}@rakazo.test`, "password12", "Key Owner");
  await completeOnboarding(page);
  await page.evaluate(() => localStorage.setItem("rakazo.uiLocale", "vi"));
  await page.reload();
  await page.getByRole("button", { name: "Kết nối ứng dụng", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tích hợp", exact: true });
  const key = dialog.getByTestId("personal-composio");
  await expect(key.getByLabel("Khóa API Composio của bạn", { exact: true })).toBeInViewport();
  await captureScreenshot(page, testInfo, "integrations-key-missing");
});
