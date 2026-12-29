import { expect, test } from "@playwright/test";
import {
  captureScreenshot,
  completeOnboarding,
  exploreAfterInterview,
  rpc,
  signup,
  useMachineOwner,
} from "../helpers/helpers";

test("the owner can save, replace, and remove a messaging credential", async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => localStorage.setItem("rakazo.uiLocale", "vi"));
  const fixture = (json: unknown) => ({ json: { json } });
  let configured = false;
  let state: "unconfigured" | "ready" | "error" = "unconfigured";
  const saved: string[] = [];
  const setup = () => ({
    canManage: true,
    connections: [{ id: "telegram", label: "Telegram", configured, state, canConfigure: true }],
  });
  // Only messaging responses are fixtures. Auth uses the existing harness outbox and real API.
  await page.route("**/rpc/messaging/configuration/list", (route) =>
    route.fulfill(fixture(setup())),
  );
  await page.route("**/rpc/messaging/configuration/set", (route) => {
    const body = route.request().postDataJSON() as { json: { credential: string } };
    saved.push(body.json.credential);
    configured = true;
    state = body.json.credential === "fixture-invalid" ? "error" : "ready";
    return route.fulfill(fixture(setup()));
  });
  await page.route("**/rpc/messaging/configuration/remove", (route) => {
    configured = false;
    state = "unconfigured";
    return route.fulfill(fixture(setup()));
  });
  await page.route("**/rpc/messaging/status", (route) =>
    route.fulfill(fixture({ enabled: false, providers: [], identities: [], openSignup: false })),
  );
  await page.route("**/rpc/messaging/installations/list", (route) =>
    route.fulfill(fixture({ available: false, installations: [] })),
  );
  await page.route("**/rpc/messaging/channels/list", (route) => route.fulfill(fixture([])));
  await page.route("**/rpc/messaging/connections/list", (route) => route.fulfill(fixture([])));

  const baseURL = testInfo.project.use.baseURL;
  if (!baseURL) throw new Error("The messaging test needs the existing web server");
  const email = `messaging-owner-${Date.now()}@example.test`;
  const headers = { origin: new URL(baseURL).origin };
  const sent = await page.request.post("/api/auth/email-otp/send-verification-otp", {
    headers,
    data: { email, type: "sign-in" },
  });
  expect(sent.ok()).toBe(true);
  const outbox = await page.request.get(`${process.env.API_URL}/__e2e/emails`);
  expect(outbox.ok()).toBe(true);
  const messages: unknown = await outbox.json();
  if (!Array.isArray(messages)) throw new Error("Invalid fixture outbox");
  const message = messages.findLast((item) => item?.to === email && typeof item.text === "string");
  const otp = message?.text.match(
    /(?:Your VNBot sign-in code|Mã đăng nhập VNBot của bạn): (\d{6})/,
  )?.[1];
  if (!otp) throw new Error("Missing fixture sign-in code");
  const signedIn = await page.request.post("/api/auth/sign-in/email-otp", {
    headers,
    data: { email, otp },
  });
  expect(signedIn.ok()).toBe(true);
  const named = await page.request.post("/api/auth/update-user", {
    headers,
    data: { name: "Người thử" },
  });
  expect(named.ok()).toBe(true);
  // Not this server's owner and no bot yet: the app offers one instead of an empty screen.
  await page.goto("/app");
  await expect(page.locator("main").getByRole("button", { name: "Bot mới" })).toBeVisible();
  await captureScreenshot(page, testInfo, "app-without-bot-offers-one");
  // The rows for apps this server has not set up are for its owner.
  await useMachineOwner(page);
  await page.goto("/onboarding");
  await exploreAfterInterview(page);
  await expect(page.getByTestId("bot-settings-trigger")).toBeVisible({ timeout: 20_000 });
  const appUrl = page.url();
  await page.goto(`${appUrl}?settings=messaging`);
  const panel = page.getByTestId("messaging-settings");
  await expect(panel).toBeVisible();
  const connection = panel.getByTestId("messaging-connection-telegram");
  const field = connection.locator('input[type="password"]');
  await expect(field).toBeVisible();
  await expect(connection.getByText("Chưa kết nối", { exact: true })).toBeVisible();
  await expect(panel.getByTestId("messaging-absent-slack")).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 860 });
  await captureScreenshot(page, testInfo, "messaging-token-empty");
  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(page, testInfo, "messaging-token-empty-phone");
  await field.fill("fixture-invalid");
  await connection.getByRole("button", { name: "Lưu", exact: true }).click();
  await expect(connection.getByText("Không thể kết nối", { exact: true })).toBeVisible();
  await expect(field).toHaveValue("");
  await field.fill("fixture-valid");
  await connection.getByRole("button", { name: "Lưu", exact: true }).click();
  await expect(connection.getByText("Đã kết nối", { exact: true })).toBeVisible();
  await expect(field).toHaveCount(0);
  await expect(panel).not.toContainText("fixture-valid");
  expect(saved).toEqual(["fixture-invalid", "fixture-valid"]);
  await captureScreenshot(page, testInfo, "messaging-token-connected-phone");
  await page.setViewportSize({ width: 1280, height: 860 });
  await captureScreenshot(page, testInfo, "messaging-token-connected");
  await connection.getByRole("button", { name: "Chỉnh sửa", exact: true }).click();
  await expect(field).toHaveValue("");
  await field.fill("fixture-replacement");
  await connection.getByRole("button", { name: "Lưu", exact: true }).click();
  await expect(field).toHaveCount(0);
  expect(saved.at(-1)).toBe("fixture-replacement");
  await connection.getByRole("button", { name: "Gỡ bỏ", exact: true }).click();
  await expect(field).toHaveValue("");
  await expect(connection.getByText("Chưa kết nối", { exact: true })).toBeVisible();
});

test.afterEach(async ({ page }) => {
  // Polling can leave a route.fetch response in use when the assertions finish.
  await page.unrouteAll({ behavior: "wait" });
});

/**
 * The messaging surface is env-gated off in E2E (no platform credentials),
 * so the surface RPCs are fulfilled with fixture data. The screen itself —
 * navigation from account settings, layout, and both action lists — renders
 * exactly as it would against a live deployment.
 */
test("messaging settings show linked chat apps, channels, connections, and team conversations", async ({
  page,
}, testInfo) => {
  await page.route("**/rpc/messaging/personal/list", (route) =>
    route.fulfill({ json: { json: { available: false, connections: [] } } }),
  );
  await page.route("**/rpc/messaging/installations/list", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        json: {
          available: true,
          installations: [
            {
              id: "install-test",
              provider: "slack",
              workspaceName: "Example workspace",
              botId: "bot-1",
            },
          ],
        },
      }),
    }),
  );
  await page.route("**/rpc/messaging/status", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        json: {
          enabled: true,
          providers: ["sendblue", "slack", "whatsapp", "telegram", "telegram-work", "lark"],
          addresses: { sendblue: "+15550001111" },
          openSignup: false,
          identities: [
            {
              id: "mi-1",
              provider: "whatsapp",
              address: "+15551230001",
              botId: "bot-1",
              botName: "Chief",
            },
            {
              id: "mi-2",
              provider: "telegram-work",
              address: "424242",
              botId: "bot-archived",
              botName: "Lead",
            },
          ],
        },
      }),
    }),
  );
  await page.route("**/rpc/messaging/link/start", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        json: { code: "ABCD-2345", expiresAt: new Date(Date.now() + 600_000).toISOString() },
      }),
    }),
  );
  await page.route("**/rpc/messaging/channels/list", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        json: [
          {
            id: "cm1",
            channelId: "ch1",
            identityId: "mi-1",
            provider: "sendblue",
            name: "Family",
            status: "invited",
            memberCount: 3,
          },
        ],
      }),
    }),
  );
  await page.route("**/rpc/messaging/connections/list", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        json: [
          {
            id: "cn1",
            botId: "bot-1",
            peerBotName: "Assistant",
            peerOwnerLabel: "Dana",
            status: "pending",
            incoming: true,
          },
        ],
      }),
    }),
  );

  await page.route("**/rpc/externalConversations/updatePolicy", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        json: {
          teamChatAmbientEnabled: true,
          teamChatRules: "Reply when asked about launch.",
          teamChatAccess: "knowledge",
          automatedSenderPolicies: {
            B_GITHUB: { name: "GitHub", mode: "rollup", rollupHours: 6 },
          },
        },
      }),
    }),
  );

  await page.route("**/rpc/spaces/list", async (route) => {
    const response = await route.fetch();
    const payload = (await response.json()) as {
      json?: {
        current?: {
          id: string;
          bots: Array<{ id: string }>;
          externalConversations?: unknown[];
        };
        spaces?: Array<{ id: string; externalConversations?: unknown[] }>;
      };
    };
    const current = payload.json?.current;
    const botId = current?.bots[0]?.id;
    if (current && botId) {
      const conversation = {
        id: "clexternal000000000000001",
        spaceId: current.id,
        botId,
        provider: "slack",
        displayName: "#launch",
        participantNames: ["Ada", "Grace"],
        teamChatAmbientEnabled: null,
        teamChatRules: null,
        teamChatAccess: "channel",
        automatedSenderPolicies: {
          B_GITHUB: { name: "GitHub", mode: "ignore" },
        },
        automatedSenders: [{ id: "B_GITHUB", name: "GitHub" }],
        threadId: "clthread00000000000000001",
        preview: "Ship Friday?",
        unread: false,
        updatedAt: new Date().toISOString(),
      };
      current.externalConversations = [conversation];
      for (const space of payload.json?.spaces ?? []) {
        if (space.id === current.id) space.externalConversations = [conversation];
      }
    }
    await route.fulfill({
      status: response.status(),
      contentType: "application/json",
      body: JSON.stringify(payload),
    });
  });

  const stamp = Date.now();
  const userName = `Messenger ${stamp}`;
  await signup(page, `messaging-${stamp}@rakazo.test`, "password12", userName);
  await completeOnboarding(page);
  // A second Space with its own bot: chat apps link to the bots of every Space.
  const work = await rpc<{ id: string }>(page, "spaces/create", { name: "Work" });
  const lead = await page.request.post("/rpc/bots/create", {
    headers: { "x-rakazo-space-id": work.id },
    data: {
      json: { name: "Lead", title: "", description: "", instructions: "", notifyOnFinish: false },
    },
  });
  expect(lead.ok()).toBe(true);

  await page.getByRole("button", { name: new RegExp(userName) }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByTestId("user-settings");
  await settings.getByTestId("settings-nav-messaging").click();

  const messagingSettings = page.getByTestId("messaging-settings");
  await expect(messagingSettings).toBeVisible();
  // One row per chat app: connected ones say which account and bot, the rest offer Connect.
  await expect(messagingSettings.getByText("Example workspace", { exact: false })).toBeVisible();
  await expect(messagingSettings.getByText("+15551230001, Chief")).toBeVisible();
  await expect(messagingSettings.getByText("424242, Lead")).toBeVisible();
  // Each request says what it asks: a group the bot was added to, or another person's bot.
  await expect(messagingSettings.getByText("Chief was invited to Family")).toBeVisible();
  await expect(messagingSettings.getByText("iMessage group")).toBeVisible();
  await expect(
    messagingSettings.getByText("Dana's Assistant wants to connect to Chief"),
  ).toBeVisible();
  await expect(messagingSettings.getByRole("button", { name: "Allow" })).toHaveCount(2);
  await expect(messagingSettings.getByRole("button", { name: "Connect Feishu" })).toBeEnabled();
  await expect(messagingSettings.getByRole("button", { name: "Connect WhatsApp" })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "messaging-slack-workspace");
  // A connected row keeps its actions in one menu.
  await messagingSettings.getByRole("button", { name: "Options for WhatsApp" }).click();
  await expect(page.getByRole("menuitem", { name: "Unlink", exact: true })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Change bot", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("menuitem", { name: /^Lead/ })).toBeVisible();
  await captureScreenshot(page, testInfo, "messaging-connected-menu");
  // The first Escape closes only the bot list, the second the menu.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem", { name: "Unlink", exact: true })).toHaveCount(0);
  // With several bots, Connect asks which one the chat app talks to.
  await messagingSettings.getByRole("button", { name: "Connect iMessage" }).first().click();
  await expect(page.getByRole("menuitem", { name: /^Lead/ })).toContainText("Work");
  await captureScreenshot(page, testInfo, "messaging-connect-bot-menu");
  await page.getByRole("menuitem", { name: /^Lead/ }).click();
  await expect(page.getByTestId("messaging-link-code")).toContainText("ABCD-2345");
  await expect(page.getByTestId("messaging-link-code")).toContainText("+15550001111");
  await captureScreenshot(page, testInfo, "messaging-link-code");

  await expect(messagingSettings.getByRole("heading", { name: "Conversations" })).toBeVisible();
  await expect(messagingSettings.getByRole("button", { name: "#launch" })).toBeVisible();
  await messagingSettings.getByRole("button", { name: "#launch" }).click();
  const conversationSettings = page.getByTestId("external-conversation-settings");
  await expect(conversationSettings).toBeVisible();
  await expect(conversationSettings.getByText("Replies to")).toBeVisible();
  await expect(conversationSettings.getByText("Others can use")).toBeVisible();
  await expect(conversationSettings.getByText("Instructions for this room")).toBeVisible();
  await expect(conversationSettings.getByText("GitHub")).toBeVisible();
  await captureScreenshot(page, testInfo, "messaging-team-conversation-settings");
  await conversationSettings.getByRole("combobox", { name: "Others can use" }).click();
  await page.getByRole("option", { name: "Bot knowledge", exact: true }).click();
  await expect(
    conversationSettings.getByText(
      "People in this room can read Chief’s memory, skills, and pages.",
    ),
  ).toBeVisible();
  await captureScreenshot(page, testInfo, "messaging-team-conversation-settings-knowledge");
  await messagingSettings.getByRole("button", { name: "Messaging" }).click();
  await settings.getByTestId("settings-nav-general").click();
  // Korean is no longer offered to new people, but a saved choice still applies.
  await page.evaluate(() => localStorage.setItem("rakazo.uiLocale", "ko"));
  await page.reload();
  await expect(settings.getByTestId("settings-nav-messaging")).toHaveText("메시징");
  await settings.getByTestId("settings-nav-messaging").click();

  await expect(messagingSettings).toBeVisible();
  await expect(messagingSettings.getByText("+15551230001, Chief")).toBeVisible();
  await expect(messagingSettings.getByText("424242, Lead")).toBeVisible();
  // The request sentences follow the new language too.
  await expect(messagingSettings.getByText("Chief이(가) Family에 초대되었습니다")).toBeVisible();
  await expect(
    messagingSettings.getByText("Dana님의 Assistant이(가) Chief에 연결하려고 합니다"),
  ).toBeVisible();
  await expect(messagingSettings.getByRole("button", { name: "허용" })).toHaveCount(2);

  await messagingSettings
    .getByRole("button", { name: /iMessage/ })
    .first()
    .click();
  await page.getByRole("menuitem", { name: /^Lead/ }).click();
  await expect(page.getByTestId("messaging-link-code")).toContainText("ABCD-2345");
  await expect(page.getByTestId("messaging-link-code")).toContainText("+15550001111");
  await captureScreenshot(page, testInfo, "messaging-settings-ko");
});

test("Slack setup asks which bot answers, then opens workspace authorization", async ({
  page,
}, testInfo) => {
  await useMachineOwner(page);
  const fixture = (json: unknown) => ({
    contentType: "application/json",
    body: JSON.stringify({ json }),
  });
  await page.route("**/rpc/messaging/status", (route) =>
    route.fulfill(
      fixture({
        enabled: true,
        providers: ["slack"],
        setupApps: ["Microsoft Teams", "Telegram"],
        identities: [],
        openSignup: false,
      }),
    ),
  );
  let personalLinkAvailable = false;
  let bots: Array<{ id: string; name: string; spaceName: string }> = [];
  await page.route("**/rpc/messaging/installations/list", (route) =>
    route.fulfill(fixture({ available: true, installations: [], bots, personalLinkAvailable })),
  );
  await page.route("**/rpc/messaging/channels/list", (route) => route.fulfill(fixture([])));
  await page.route("**/rpc/messaging/connections/list", (route) => route.fulfill(fixture([])));
  await page
    .context()
    .route("**/slack-test-authorize", (route) =>
      route.fulfill({ contentType: "text/html", body: "<h1>Slack authorization</h1>" }),
    );
  let installs = 0;
  let installedBot: string | undefined;
  let codeRequests = 0;
  await page.route("**/rpc/messaging/installations/start", (route) => {
    installs++;
    installedBot = (route.request().postDataJSON() as { json: { botId?: string } }).json.botId;
    return route.fulfill(fixture({ url: new URL("/slack-test-authorize", page.url()).href }));
  });
  await page.route("**/rpc/messaging/link/start", (route) => {
    codeRequests++;
    return route.fulfill(
      fixture({ code: "ABCD-2345", expiresAt: new Date(Date.now() + 600_000).toISOString() }),
    );
  });
  const stamp = Date.now();
  const name = `Slack setup ${stamp}`;
  await signup(page, `slack-setup-${stamp}@rakazo.test`, "password12", name);
  await completeOnboarding(page);
  // A second bot in the Space: connecting asks which one answers in the workspace.
  const scout = await rpc<{ id: string }>(page, "bots/create", {
    name: "Scout",
    title: "",
    description: "",
    instructions: "",
    notifyOnFinish: false,
  });
  bots = (await rpc<Array<{ id: string; name: string }>>(page, "bots/list", {})).map(
    ({ id, name }) => ({ id, name, spaceName: id === scout.id ? "Work" : "Personal" }),
  );
  await page.reload();
  await page.getByRole("button", { name: new RegExp(name) }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-nav-messaging").click();
  const settings = page.getByTestId("messaging-settings");
  await expect(settings.getByText("Slack", { exact: true })).toBeVisible();
  const connect = settings.getByRole("button", { name: "Connect Slack", exact: true });
  await expect(connect).toBeEnabled();
  await expect(
    settings.getByRole("button", { name: "Connect a chat app", exact: true }),
  ).toHaveCount(0);
  await expect(settings.getByText("Slack workspace", { exact: true })).toHaveCount(0);
  await expect(settings.getByRole("button", { name: "Link DMs", exact: true })).toHaveCount(0);
  await expect(settings.getByRole("link", { name: "Self-hosted setup" })).toBeVisible();
  await captureScreenshot(page, testInfo, "messaging-connect-slack");
  await connect.click();
  const scoutOption = page.getByRole("menuitem", { name: /^Scout/ });
  await expect(scoutOption.getByText("Work", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: /^Chief/ }).getByText("Personal", { exact: true }),
  ).toBeVisible();
  await captureScreenshot(page, testInfo, "messaging-connect-slack-bot");
  const popupPromise = page.waitForEvent("popup");
  await scoutOption.click();
  const popup = await popupPromise;
  await expect(popup.getByRole("heading", { name: "Slack authorization" })).toBeVisible();
  expect(installs).toBe(1);
  expect(installedBot).toBe(scout.id);
  expect(codeRequests).toBe(0);
  await popup.close();

  // A teammate installed the workspace: personal linking works without installation ownership.
  personalLinkAvailable = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(settings.getByRole("button", { name: "Link DMs", exact: true })).toBeEnabled();
  await captureScreenshot(page, testInfo, "messaging-slack-member-link");
  await settings.getByRole("button", { name: "Link DMs", exact: true }).click();
  await page.getByRole("menuitem", { name: "Scout", exact: true }).click();
  await expect(settings.getByTestId("messaging-link-code")).toContainText("ABCD-2345");
  expect(installs).toBe(1);
  expect(codeRequests).toBe(1);
});
