import { expect, test } from "@playwright/test";
import type { McpServer } from "@rakazo/contracts";
import { VNBOT_HELP } from "@rakazo/core";
import { deferred } from "@rakazo/core/test-async";
import {
  captureScreenshot,
  completeOnboarding,
  openIntegrationsAdd,
  openUserSettings,
  signup,
} from "../helpers/helpers";
import { searchConsoleServer } from "./mcp-server-fixture";

test("a self-hosted member can find the server admin command without receiving access", async ({
  page,
}, testInfo) => {
  const email = `setup-${Date.now()}@rakazo.test`;
  await signup(page, email, "password12", "Server setup");
  await completeOnboarding(page);
  const settings = await openUserSettings(page);
  const search = settings.getByRole("searchbox");
  await search.fill("Server admin");
  await search.press("Enter");
  const setup = settings.getByRole("button", { name: "Set up admin", exact: true });
  await expect(setup).toBeFocused();
  await setup.click();
  await expect(settings.locator("code").filter({ hasText: "server-admin grant" })).toContainText(
    email,
  );
  await expect(
    settings.locator("code").filter({ hasText: "server-admin grant" }),
  ).not.toContainText("/run/rakazo-secrets");
  await expect(settings.getByRole("link", { name: "Open admin" })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "server-admin-setup");
});

test("ordinary accounts can add personal MCP connections without server setup", async ({
  page,
}, testInfo) => {
  await signup(page, `personal-mcp-${Date.now()}@rakazo.test`, "password12", "Personal MCP");
  await completeOnboarding(page);
  await page.goto("/integrations/setup");
  await expect(page.getByRole("heading", { name: "Add MCP server" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Search apps", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Server integrations" })).toBeHidden();
  for (const name of ["Composio", "Pipedream", "Executor"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeHidden();
  }
  const browserOrigin = new URL(page.url()).origin;
  const servers: McpServer[] = [];
  let mismatch = true;
  await page.context().route("**/rpc/capabilities/catalogSearch", (route) =>
    route.fulfill({
      json: {
        json: {
          enabled: true,
          results: [
            {
              domain: "notion.example.test",
              name: "Notion",
              description: "",
              pageUrl: null,
              surfaces: [
                {
                  kind: "mcp",
                  slug: "notion",
                  source: "https://mcp.notion.example.test/mcp",
                  auth: { type: "oauth", headerName: null, note: null },
                },
              ],
            },
            {
              domain: "keyed.example.test",
              name: "Keyed tool",
              description: "",
              pageUrl: null,
              surfaces: [
                {
                  kind: "mcp",
                  slug: "keyed",
                  source: "https://mcp.keyed.example.test/mcp",
                  auth: { type: "header", headerName: "x-api-key", note: null },
                },
              ],
            },
          ],
        },
      },
    }),
  );
  await page
    .context()
    .route("**/rpc/mcp/servers/list", (route) => route.fulfill({ json: { json: servers } }));
  await page
    .context()
    .route("**/rpc/mcp/assignments/all", (route) => route.fulfill({ json: { json: [] } }));
  await page.context().route("**/rpc/mcp/servers/create*", async (route) => {
    const body = route.request().postDataJSON().json;
    const config = body.config ?? body;
    const created: McpServer = {
      id: "mcp-notion-personal",
      spaceId: "personal-space",
      slug: "notion",
      name: config.name,
      description: "",
      transport: "streamable_http",
      endpoint: config.endpoint,
      command: null,
      hasArgs: false,
      envKeys: [],
      fileKeys: [],
      headerKeys: [],
      hasSecret: false,
      oauthStatus: "none",
      oauthClientId: null,
      enabled: true,
      verbatimResults: false,
      revision: 1,
      health: { status: "unknown", message: null, toolCount: null, checkedAt: null },
      createdAt: "2026-08-24T00:00:00.000Z",
      updatedAt: "2026-08-24T00:00:00.000Z",
    };
    servers.push(created);
    await route.fulfill({ json: { json: created } });
  });
  const message = "The sign-in address does not match this server's configuration.";
  await page.context().route("**/rpc/mcp/oauth/begin", async (route) => {
    if (mismatch) {
      await route.fulfill({
        status: 400,
        json: {
          json: { defined: false, code: "MCP_OAUTH_REDIRECT_MISMATCH", status: 400, message },
        },
      });
      return;
    }
    await route.fulfill({
      json: {
        json: {
          status: "authorization_required",
          sessionId: "mcp-oauth-session",
          authorizationUrl: `${browserOrigin}/mcp/oauth/callback?code=fake-code&state=mcp-oauth-session`,
        },
      },
    });
  });
  await page.context().route("**/rpc/mcp/oauth/complete", async (route) => {
    const created = servers[0];
    if (created) servers[0] = { ...created, oauthStatus: "connected" };
    await route.fulfill({ json: { json: { ok: true } } });
  });
  await page.getByRole("textbox", { name: "Search apps", exact: true }).fill("Notion");
  await page.getByRole("button", { name: "Search integrations.sh", exact: true }).click();
  await expect(page.getByText("Notion", { exact: true })).toBeVisible();
  await expect(page.getByText("Keyed tool", { exact: true })).toBeVisible();
  const catalogRow = page.getByText("Notion", { exact: true }).locator("..");
  await catalogRow.getByRole("button", { name: "Connect", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "MCP servers", exact: true });
  await expect(dialog.getByLabel("Server name", { exact: true })).toHaveValue("Notion");
  await expect(dialog.getByLabel("Server URL", { exact: true })).toHaveValue(
    "https://mcp.notion.example.test/mcp",
  );
  await dialog.getByRole("button", { name: "Save and sign in", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText(message);
  await expect(dialog.getByRole("link", { name: "Troubleshoot", exact: true })).toHaveAttribute(
    "href",
    VNBOT_HELP.mcpRedirect,
  );
  await captureScreenshot(page, testInfo, "personal-mcp-callback-mismatch");
  mismatch = false;
  const popupPromise = page.waitForEvent("popup");
  await dialog.getByRole("button", { name: "Connect OAuth", exact: true }).click();
  const popup = await popupPromise;
  await expect.poll(() => popup.isClosed()).toBe(true);
  await expect(dialog.getByRole("button", { name: "Connect OAuth", exact: true })).toBeHidden();
  await expect(dialog.getByText("Notion", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "personal-mcp-without-server-admin");
});

test("GitHub is discoverable without a managed app catalog", async ({ page }, testInfo) => {
  await signup(page, `direct-mcp-${Date.now()}@rakazo.test`, "password12", "Direct MCP");
  await completeOnboarding(page);
  await page.route("**/rpc/connections/catalog", (route) => route.fulfill({ json: { json: [] } }));
  await page.getByRole("button", { name: "Connect apps", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Integrations" })
    .getByRole("textbox", { name: "Search apps" })
    .fill("GitHub");
  const github = page.getByRole("button", { name: "Add GitHub", exact: true });
  await expect(github).toBeVisible();
  await captureScreenshot(page, testInfo, "integrations-github-search");
  await github.click();
  await expect(page.getByLabel("Personal access token", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "integrations-github-connect");
});

test("MCP deletion stays pending until the server is removed", async ({ page }, testInfo) => {
  await signup(page, `mcp-delete-${Date.now()}@rakazo.test`, "password12", "MCP removal");
  await completeOnboarding(page);
  const servers = [searchConsoleServer];
  await page
    .context()
    .route("**/rpc/mcp/servers/list", (route) => route.fulfill({ json: { json: servers } }));
  await page.getByRole("button", { name: "Connect apps", exact: true }).click();
  await openIntegrationsAdd(page, "Manage MCP servers");

  const removal = deferred<void>();
  await page.context().route("**/rpc/mcp/servers/remove", async (route) => {
    await removal.promise;
    servers.length = 0;
    await route.fulfill({ json: { json: null } });
  });
  await page.getByRole("button", { name: "Actions for Search Console" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  const dialog = page.getByRole("alertdialog");
  const confirm = dialog.getByRole("button", { name: "Delete" });
  await confirm.click();
  try {
    await expect(confirm).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await captureScreenshot(page, testInfo, "mcp-server-delete-pending");
  } finally {
    removal.resolve();
  }
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("mcp-server")).toHaveCount(0);
});
