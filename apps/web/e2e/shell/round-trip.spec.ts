import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type {
  CustomerChannel,
  ListedBot,
  McpServer,
  MemoryDocument,
  ModelRoleSettings,
  Routine,
  RoutineHistory,
} from "@rakazo/contracts";
import { shopAnswering } from "../../src/pages/space/enterprise/shop/shop-status";
import {
  chooseOption,
  clickAndWaitForRpc,
  completeOnboarding,
  createSpaceBot,
  openBotPanel,
  openBotSettings,
  rpc,
  signup,
  useExistingOnboarding,
} from "../helpers/helpers";

type Value = string | boolean | number;
type Control = (page: Page) => Locator;
type Screen = { ready?: Control; path: string; open?: (page: Page) => Promise<void> };
type Setting = Screen & {
  prepare?: () => Promise<void>;
  name: string;
  expected: Value;
  change: (page: Page) => Promise<void>;
  read: (page: Page) => Promise<Value>;
  server: "per-device" | (() => Promise<Value | undefined | null>);
};
const byId = (id: string) => (p: Page) => p.getByTestId(id);
const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const settings = (section: string) => ({ path: `/app?settings=${section}` });
const general = settings("general");
const pressed = (control: Control) => (p: Page) =>
  control(p)
    .getAttribute("aria-pressed")
    .then((value) => value === "true");
const checked = (control: Control) => (p: Page) => control(p).isChecked();
const contains = (control: Control, value: string) => async (p: Page) =>
  (await control(p).textContent())?.includes(value) ?? false;
const click = (control: Control) => (p: Page) => control(p).click();
const field = (control: Control, value: string) => async (p: Page) => {
  await control(p).fill(value);
  await control(p).blur();
};
const routineName = "Kiểm tra hằng ngày";
const row = (p: Page) => p.getByRole("button", { name: new RegExp(routineName) });
const routineToggle = (p: Page) => p.getByRole("switch", { name: new RegExp(routineName) });
const memory = (p: Page) => p.getByTestId("space-memory-documents");
const mcp = (p: Page) => p.getByTestId("mcp-server");
const access = (p: Page) => mcp(p).getByTestId("agent-access");
async function saveRoutine(p: Page, action: string) {
  await clickAndWaitForRpc(p, button(p, "Lưu"), `routines/${action}`);
  await expect(button(p, "Lưu")).toBeEnabled();
  await button(p, "Quay lại").click();
}

// Repeated reloads of the dev bundle otherwise exhaust the browser worker's trace storage.
test.use({ trace: "off" });
test("owner settings agree with the server, a reload and another open browser", async ({
  page,
  browser,
}) => {
  test.setTimeout(900_000);
  await useExistingOnboarding(page);
  await signup(page, `round-${Date.now()}@example.test`, "password12", "Lan");
  await completeOnboarding(page);
  await rpc(page, "onboarding/dismissGuide", undefined);
  await page.evaluate(() => localStorage.setItem("rakazo.uiLocale", "vi"));
  const me = () =>
    rpc<{
      name: string;
      spaceId: string;
      timezone: string;
      chatPreferences: Record<string, boolean>;
    }>(page, "me", {});
  const { spaceId } = await me();
  const botId = await createSpaceBot(page, "Trợ lý");
  await rpc(page, "spaces/create", { name: "Kho" });
  const server = await rpc<McpServer>(page, "mcp/servers/create", {
    name: "Tra cứu",
    slug: "lookup",
    transport: "streamable_http",
    endpoint: "https://lookup.example.test/mcp",
    secret: "fake-mcp-credential",
  });
  const channels = () => rpc<CustomerChannel[]>(page, "messaging/customers/channels", {});
  const bot = async () =>
    (await rpc<ListedBot[]>(page, "bots/list", {})).find((b) => b.id === botId);
  const routine = async () =>
    (await rpc<Routine[]>(page, "routines/list", { botId })).find((r) => r.name === routineName);
  const mcpServer = async () =>
    (await rpc<McpServer[]>(page, "mcp/servers/list", {})).find((s) => s.id === server.id);
  const botScreen = { path: `/app/${botId}`, open: openBotSettings };
  const routines = { path: botScreen.path, open: openBotPanel };
  const space = { ...settings(`space&space=${spaceId}`), ready: byId("space-settings") };
  const integrations = { ready: mcp, path: "/app?mcp=" };
  const botControl = (suffix: string) => (p: Page) =>
    p.getByTestId("bot-settings").locator(`[id$="-${suffix}"]`);
  const pref = (key: string) => async () => (await me()).chatPreferences[key];
  const toggle = (
    screen: Screen,
    name: string,
    control: Control,
    server: Setting["server"],
    expected = true,
  ): Setting => ({
    ...screen,
    ready: control,
    name,
    expected,
    change: click(control),
    read: checked(control),
    server,
  });
  const chat = (id: string, key: string, expected: boolean) =>
    toggle(general, id.replaceAll("-", " "), byId(`${id}-toggle`), pref(key), expected);
  const appearance = (id: string, name: string): Setting => ({
    ...general,
    ready: byId(id),
    name,
    expected: true,
    change: click(byId(id)),
    read: pressed(byId(id)),
    server: "per-device",
  });
  const confirmation = (mode: string, label: string, group = "mode"): Setting => {
    const control = (p: Page) =>
      p
        .getByTestId(group === "mode" ? "approval-mode" : "approval-away-mode")
        .getByText(label, { exact: true });
    return {
      ...settings("confirmations"),
      ready: control,
      name: `confirmations ${group} ${mode}`,
      expected: true,
      change: click(control),
      read: pressed(control),
      server: async () =>
        (await rpc<Record<string, string>>(page, "autoReview/get", { scope: "account" }))[group] ===
        mode,
    };
  };
  const override = (name: string): Setting => {
    const control = (p: Page) => p.getByTestId(`space-setting-${name}`).getByRole("button").first();
    return {
      ...space,
      ready: control,
      name: `Space ${name}`,
      expected: true,
      change: click(control),
      read: contains(control, "Dùng cài đặt tài khoản"),
      server: async () => (await rpc<string[]>(page, "spaceSettings/overrides", {})).includes(name),
    };
  };
  const model = (role: string, id: string, backup = false): Setting => {
    const section = byId(`model-role-${role}`);
    const slot = (p: Page) =>
      section(p).getByTestId(backup ? "model-role-row-2" : "model-role-row-1");
    return {
      ...settings("models"),
      prepare:
        role === "main" && !backup
          ? async () => {
              await rpc(page, "models/connect", {
                provider: "openai-compatible",
                baseUrl: "http://127.0.0.1:8090/v1",
                apiKey: "fake-round-key",
                modelId: "round-one",
                enabledModelIds: ["round-one", "round-two"],
                supportsImages: true,
                reasoning: true,
                thinkingLevel: "low",
              });
            }
          : undefined,
      ready: section,
      open: async (p) => {
        if (role === "computer") {
          await p.getByTestId("model-role-main").waitFor();
          if (!(await section(p).isVisible()))
            await p.getByTestId("more-models-section").getByRole("button").first().click();
        }
      },
      name: role + (backup ? " backup" : " model"),
      expected: true,
      change: async (p) => {
        const trigger = backup
          ? section(p).getByRole("button", { name: "Thêm mô hình dự phòng" })
          : section(p)
              .locator('[data-testid="model-role-default"],[data-testid="model-role-row-1"]')
              .first()
              .getByRole("button")
              .first();
        await trigger.click();
        await p.getByRole("option").filter({ hasText: id }).first().click();
      },
      read: async (p) => (await slot(p).count()) > 0 && (await contains(slot, id)(p)),
      server: async () => {
        const result = await rpc<ModelRoleSettings>(page, "models/role", {
          scope: "account",
          role,
        });
        return (backup ? result.backups[0] : result.primary)?.modelId === id;
      },
    };
  };
  const spaceName = (p: Page) => p.getByTestId("space-settings").getByLabel("Tên", { exact: true });
  const memoryEditor = (p: Page) => memory(p).locator("textarea");
  const voice = (p: Page) => p.getByTestId("voice-settings");
  const voiceProvider = (p: Page) => voice(p).getByRole("combobox", { name: "Nhà cung cấp" });
  const perDevice: Setting[] = [
    toggle(general, "Enter to send", byId("composer-enter-to-send-toggle"), "per-device", false),
    toggle(general, "tool activity", byId("tool-activity-toggle"), "per-device"),
    toggle(general, "web images", byId("remote-images-toggle"), "per-device"),
    appearance("ui-appearance-dark", "dark appearance"),
    appearance("ui-theme-paper", "paper theme"),
    appearance("bots-sidebar-density-compact", "compact sidebar"),
    appearance("collections-rail-hide", "hide CRM rail"),
    toggle(
      settings("voice"),
      "automatic call language",
      (p) => p.getByRole("switch", { name: "Tự nhận diện ngôn ngữ cuộc gọi" }),
      "per-device",
    ),
  ];
  const cases: Setting[] = [
    {
      ...general,
      name: "account name",
      ready: byId("account-card"),
      expected: true,
      change: async (p) => {
        const account = p.getByTestId("account-card");
        await account.getByRole("button", { name: "Chỉnh sửa", exact: true }).click();
        await account.getByLabel("Tên", { exact: true }).fill("Lan Anh");
        await account.getByRole("button", { name: "Lưu", exact: true }).click();
      },
      read: contains(byId("account-card"), "Lan Anh"),
      server: async () => (await me()).name === "Lan Anh",
    },
    toggle(
      general,
      "notification sounds",
      (p) => p.getByRole("switch", { name: "Âm thanh thông báo" }),
      pref("notificationSounds"),
      false,
    ),
    chat("composer-model-picker", "composerModelPicker", false),
    chat("short-replies", "shortReplies", false),
    chat("response-streaming", "streamReplies", true),
    chat("chat-suggestions", "chatSuggestions", false),
    chat("open-links-without-prompt", "openLinksWithoutPrompt", false),
    ...perDevice,
    {
      ...settings("voice"),
      ready: voiceProvider,
      name: "voice provider",
      expected: true,
      change: async (p) => {
        await chooseOption(voiceProvider(p), "Scripted");
        await voice(p).getByLabel("Khóa API", { exact: true }).fill("fake-voice-key");
        await button(p, "Kết nối").click();
      },
      read: contains(voiceProvider, "Scripted"),
      server: async () =>
        (await rpc<{ provider: string }[]>(page, "voice/credentials", { scope: "account" })).some(
          (c) => c.provider === "scripted",
        ),
    },
    {
      ...settings("memory"),
      name: "personal memory",
      open: async (p) => {
        await p.getByTestId(`space-memory-${spaceId}`).click({ timeout: 20_000 });
        await memoryEditor(p).waitFor();
      },
      expected: "Gói hàng bằng giấy",
      change: async (p) => {
        await memoryEditor(p).fill("Gói hàng bằng giấy");
        await button(p, "Lưu").click();
      },
      read: (p) => memoryEditor(p).inputValue(),
      server: async () =>
        (await rpc<MemoryDocument[]>(page, "memory/list", { scope: "user" }))
          .find((d) => d.path === "MEMORY.md")
          ?.content.trim(),
    },
    {
      ...space,
      name: "Space name",
      expected: "Cửa hàng",
      change: field(spaceName, "Cửa hàng"),
      read: (p) => spaceName(p).inputValue(),
      server: async () =>
        (
          await rpc<{ spaces: { id: string; name: string }[] }>(page, "spaces/list", {})
        ).spaces.find((s) => s.id === spaceId)?.name,
    },
    override("confirmations"),
    override("voice"),
    override("credentials"),
    {
      ...botScreen,
      name: "bot name",
      expected: true,
      change: async (p) => {
        await button(p, "Sửa tên").click();
        const input = p.getByRole("textbox", { name: "Tên", exact: true });
        await input.fill("Tư vấn");
        await input.press("Enter");
      },
      read: contains(byId("bot-profile-header"), "Tư vấn"),
      server: async () => (await bot())?.name === "Tư vấn",
    },
    {
      ...botScreen,
      name: "bot description",
      expected: "Chọn quà",
      change: field(botControl("description"), "Chọn quà"),
      read: (p) => botControl("description")(p).inputValue(),
      server: async () => (await bot())?.description,
    },
    toggle(
      botScreen,
      "bot notifications",
      (p) => p.getByTestId("bot-settings").getByRole("switch", { name: "Thông báo", exact: true }),
      async () => (await bot())?.notifyOnFinish,
      false,
    ),
    toggle(
      botScreen,
      "own computer",
      (p) =>
        p.getByTestId("bot-settings").getByRole("switch", { name: "Máy bot riêng", exact: true }),
      async () => (await bot())?.computerMode === "dedicated",
    ),
    {
      ...botScreen,
      name: "bot skills",
      expected: "Không có",
      change: async (p) => {
        await p.getByTestId("bot-skills-picker").click();
        await p.getByRole("menuitemcheckbox", { name: "Tất cả kỹ năng", exact: true }).click();
        await p.keyboard.press("Escape");
      },
      read: async (p) => (await p.getByTestId("bot-skills-picker").textContent())?.trim() ?? "",
      server: async () => {
        const b = await bot();
        return b?.allSkills === false && !b.allowedSkillIds?.length ? "Không có" : "Tất cả";
      },
    },
    {
      ...routines,
      ready: byId("routine-create-button"),
      name: "create routine",
      expected: true,
      change: async (p) => {
        await p.getByTestId("routine-create-button").click();
        await p.getByLabel("Tên", { exact: true }).fill(routineName);
        await p.getByLabel("Chỉ dẫn", { exact: true }).fill("Ghi kết quả kiểm tra");
        await button(p, "Thêm điều kiện kích hoạt").click();
        await p.getByRole("menuitem", { name: "Theo lịch" }).press("ArrowRight");
        await p.getByRole("menuitem", { name: "Ngày trong tuần", exact: true }).click();
        await saveRoutine(p, "create");
      },
      read: contains(row, "Ngày trong tuần"),
      server: async () => (await routine())?.crons.includes("0 9 * * 1-5"),
    },
    {
      ...routines,
      ready: row,
      name: "edit routine schedule",
      expected: true,
      change: async (p) => {
        await row(p).click();
        await chooseOption(p.getByLabel("Tần suất"), "Mỗi ngày");
        await saveRoutine(p, "update");
      },
      read: contains(row, "Mỗi ngày"),
      server: async () => (await routine())?.crons.includes("0 9 * * *"),
    },
    toggle(routines, "routine off", routineToggle, async () => (await routine())?.active, false),
    toggle(routines, "routine on", routineToggle, async () => (await routine())?.active),
    {
      ...routines,
      name: "run routine now",
      open: async (p) => {
        await openBotPanel(p);
        await row(p).click();
      },
      ready: byId("routine-run-history"),
      expected: 1,
      change: (p) => button(p, "Chạy ngay").click(),
      read: (p) => p.getByTestId("routine-run-row").getByRole("link").count(),
      server: async () =>
        (
          await rpc<RoutineHistory>(page, "routines/history", { routineId: (await routine())?.id })
        ).runs.filter((r) => r.status === "completed").length,
    },
    {
      ...integrations,
      name: "MCP name",
      expected: true,
      change: async (p) => {
        await mcp(p)
          .getByRole("button", { name: /Thao tác/ })
          .click();
        await p.getByRole("menuitem", { name: "Chỉnh sửa" }).click();
        await p.getByLabel("Tên máy chủ").fill("Danh mục");
        await button(p, "Lưu").click();
      },
      read: contains(mcp, "Danh mục"),
      server: async () => (await mcpServer())?.name === "Danh mục",
    },
    {
      ...integrations,
      ready: access,
      name: "MCP bots",
      expected: true,
      change: async (p) => {
        await access(p).getByRole("button").click();
        await p.getByRole("menuitemcheckbox", { name: "Chief", exact: true }).click();
        await p.keyboard.press("Escape");
      },
      read: contains(access, "Tư vấn"),
      server: async () => {
        const ids = (
          await rpc<{ botId: string; serverId: string }[]>(page, "mcp/assignments/all", {})
        ).filter((a) => a.serverId === server.id);
        return (
          (await mcpServer())?.allBots === false && ids.length === 1 && ids[0]?.botId === botId
        );
      },
    },
    model("main", "round-two"),
    model("approval", "round-one"),
    confirmation("never", "Không bao giờ hỏi"),
    confirmation("ask", "Hỏi", "awayMode"),
    confirmation("ask", "Hỏi"),
    confirmation("auto", "Tự động"),
    model("computer", "round-one"),
    model("main", "round-one", true),
    {
      ...botScreen,
      ready: botControl("model"),
      name: "bot model",
      expected: true,
      change: async (p) => {
        await botControl("model")(p).click();
        await p
          .getByRole("option", { name: /round-one/ })
          .first()
          .click();
      },
      read: contains(botControl("model"), "round-one"),
      server: async () => (await bot())?.modelId === "round-one",
    },
    {
      ...botScreen,
      ready: botControl("thinking"),
      name: "bot thinking level",
      expected: "Cao",
      change: (p) => chooseOption(botControl("thinking")(p), "Cao"),
      read: async (p) => (await botControl("thinking")(p).textContent())?.trim() ?? "",
      server: async () => ((await bot())?.thinkingLevel === "high" ? "Cao" : "Khác"),
    },
  ];
  const problems: string[] = [];
  const other = await browser.newContext({ storageState: await page.context().storageState() });
  const peer = await other.newPage();
  await useExistingOnboarding(peer);
  for (const p of [page, peer]) {
    p.setDefaultTimeout(10_000);
    await p.addInitScript(() => {
      if (location.search.includes("settings=general"))
        Object.defineProperty(window, "rakazoDesktop", { value: { platform: "darwin" } });
    });
  }
  const check = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (error) {
      problems.push(`${name} ${String(error).split("\n").slice(0, 5).join(" ")}`);
    }
  };
  await check("shop fixture", async () => {
    if (shopAnswering(await channels()).answering)
      cases.push(
        toggle(
          { path: "/app/customers" },
          "shop replies",
          (p) => p.getByTestId("shop-answering").getByRole("switch"),
          async () => shopAnswering(await channels()).answering,
          false,
        ),
      );
  });
  // Changing the account zone can prompt the other device on its next navigation.
  cases.push({
    ...general,
    ready: byId("timezone-select"),
    name: "timezone",
    expected: "Asia/Tokyo",
    change: (p) => chooseOption(p.getByTestId("timezone-select"), "Asia/Tokyo"),
    read: async (p) => (await p.getByTestId("timezone-select").textContent())?.trim() ?? "",
    server: async () => (await me()).timezone,
  });
  let previous: Setting | undefined;
  for (const item of cases) {
    const local = item.server === "per-device";
    const name = local ? `${item.name} (per-device)` : item.name;
    await test.step(name, async () => {
      const verify = async (label: string, read: () => Promise<unknown>) =>
        check(`${name} ${label}`, async () => {
          await expect
            .poll(read, { timeout: item.name === "run routine now" ? 30_000 : 5_000 })
            .toBe(item.expected);
        });
      await check(`${name} change`, async () => {
        const alreadyOpen =
          (local || previous?.server !== "per-device") &&
          item.path === previous?.path &&
          item.open === previous.open &&
          !item.prepare;
        previous = undefined;
        await item.prepare?.();
        await Promise.all(
          (local ? [page] : [page, peer]).map(async (p) => {
            if (!alreadyOpen) {
              await p.goto(item.path);
              await item.open?.(p);
            }
            await item.ready?.(p).waitFor({ timeout: 20_000 });
          }),
        );
        await item.change(page);
        await verify("screen", () => item.read(page));
        if (item.server !== "per-device") await verify("server", item.server);
        await check(`${name} reload`, async () => {
          await page.reload();
          await item.open?.(page);
          await item.ready?.(page).waitFor({ timeout: 20_000 });
          await verify("after reload", () => item.read(page));
          previous = item;
        });
        if (!local) await verify("already open browser", () => item.read(peer));
      });
    });
  }
  await check("close observer", () => other.close());
  expect(problems).toEqual([]);
});
