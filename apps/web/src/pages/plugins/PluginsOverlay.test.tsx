// @vitest-environment ctrl-dom
import { i18n } from "@lingui/core";
import { deferred, flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement, ReactNode } from "react";
import { act, cloneElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppBots } from "./app-bots";
import { PluginsOverlay } from "./PluginsOverlay";
import { SourceFormView, useSourceForm } from "./source-form";
import { usePluginConnections } from "./use-plugin-connections";

const billing = vi.hoisted(() => ({
  status: null as { state: string; access: boolean; funding: string } | null,
}));
vi.mock("../../components/billing/SubscriptionGate", () => ({ useBilling: () => billing }));

const api = vi.hoisted(() => ({
  integrationSetup: { get: async () => ({ canConfigure: false, providers: [] }) },
  connections: {
    catalog: vi.fn(),
    list: vi.fn(),
    tools: vi.fn(),
    rename: vi.fn(),
  },
  capabilities: {
    list: vi.fn(),
    catalogSearch: vi.fn(),
    install: vi.fn(),
    sourcePresets: vi.fn(),
    checkPluginUpdates: vi.fn(),
    updatePlugin: vi.fn(),
  },
  agentSkills: { list: vi.fn() },
  mcp: { servers: { list: vi.fn() }, assignments: { list: vi.fn() } },
  marketplace: { catalog: vi.fn() },
  bots: { list: vi.fn().mockResolvedValue([]) },
  messaging: {
    zalo: { list: async () => ({ connections: [] }) },
    status: vi.fn(async () => ({ enabled: true, providers: ["telegram"], identities: [] })),
  },
  me: vi.fn(),
}));

vi.mock("../../lib/query/rpc", () => ({
  rpc: api,
  rpcForSpace: () => api,
  createSpaceRpc: () => api,
  selectedSpaceId: () => null,
}));
vi.mock("../../lib/integrations/mcp-connect", () => ({
  connectMcpOauth: vi.fn(),
  mcpOAuthRedirectUri: () => "https://app.example.test/mcp/oauth/callback",
}));
vi.mock("../../components/integrations/space-availability", () => ({
  AvailabilityControl: () => null,
  AvailabilityLabel: () => null,
  reachesOtherSpaces: () => false,
  useOwnSpaces: () => [],
}));
vi.mock("@rakazo/ui-web", async () => {
  const { createElement } = await import("react");
  const container = ({ children }: { children?: ReactNode }) =>
    createElement("div", null, children);
  return Object.fromEntries([
    ...[
      "AlertDialog",
      "AlertDialogContent",
      "AlertDialogDescription",
      "AlertDialogHeader",
      "AlertDialogFooter",
      "AlertDialogTitle",
      "AlertDialogCancel",
      "Badge",
      "Dialog",
      "DialogContent",
      "DialogHeader",
      "DialogTitle",
      "DropdownMenu",
      "DropdownMenuContent",
      "DropdownMenuSeparator",
      "Empty",
      "EmptyContent",
      "EmptyHeader",
      "EmptyTitle",
      "Field",
      "FieldDescription",
      "FieldLabel",
      "FormActions",
      "OptionSelect",
      "SectionHeading",
      "Spinner",
    ].map((name) => [name, container]),
    ["BotAvatar", () => null],
    [
      "Checkbox",
      ({ onCheckedChange }: { onCheckedChange: () => void }) =>
        createElement("button", { type: "button", onClick: onCheckedChange }),
    ],
    [
      "AlertDialogAction",
      ({ onClick, children }: { onClick: () => void; children: ReactNode }) =>
        createElement("button", { type: "button", onClick }, children),
    ],
    ["Disclosure", (await import("@rakazo/ui-web/components/ui/disclosure")).Disclosure],
    ["useCopyText", () => [false, () => {}]],
    [
      "DropdownMenuItem",
      ({ children, onClick }: { children?: ReactNode; onClick?: () => void }) =>
        createElement("div", { role: "menuitem", onClick }, children),
    ],
    [
      "DropdownMenuTrigger",
      ({ children, render }: { children?: ReactNode; render?: ReactElement }) =>
        render ? cloneElement(render, undefined, children) : createElement("div", null, children),
    ],
    [
      "DialogClose",
      ({ children, render }: { children?: ReactNode; render: ReactElement }) =>
        cloneElement(render, undefined, children),
    ],
    [
      "Button",
      ({
        children,
        onClick,
        disabled,
        type,
        "aria-label": label,
      }: {
        children?: ReactNode;
        onClick?: () => void;
        disabled?: boolean;
        type?: "button" | "submit";
        "aria-label"?: string;
      }) =>
        createElement(
          "button",
          { type: type ?? "button", onClick, disabled, "aria-label": label },
          children,
        ),
    ],
    [
      "Input",
      (props: {
        id?: string;
        type?: string;
        value?: string;
        disabled?: boolean;
        placeholder?: string;
        onChange?: () => void;
        "aria-label"?: string;
      }) =>
        createElement("input", {
          id: props.id,
          type: props.type,
          value: props.value,
          disabled: props.disabled,
          placeholder: props.placeholder,
          onChange: props.onChange,
          "aria-label": props["aria-label"],
        }),
    ],
  ]);
});

let client: QueryClient;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  // The plugin catalog text both apps share is translated at run time, so it needs a locale.
  billing.status = null;
  i18n.load("en", {});
  i18n.activate("en");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  api.messaging.status
    .mockReset()
    .mockResolvedValue({ enabled: true, providers: ["telegram"], identities: [] });
  api.connections.catalog.mockReset().mockResolvedValue([]);
  api.connections.list.mockReset().mockResolvedValue([]);
  api.connections.tools.mockReset().mockResolvedValue([]);
  api.capabilities.list.mockReset().mockResolvedValue([]);
  api.capabilities.sourcePresets.mockReset().mockResolvedValue([]);
  api.capabilities.install.mockReset().mockResolvedValue({ id: "cap-1" });
  api.capabilities.catalogSearch
    .mockReset()
    .mockImplementation(async (input: { usePublicCatalog?: boolean }) =>
      input.usePublicCatalog
        ? {
            enabled: true,
            results: [
              {
                domain: "canva.example.test",
                name: "Canva",
                description: "",
                pageUrl: null,
                surfaces: [
                  {
                    kind: "mcp",
                    slug: "canva",
                    source: "https://mcp.canva.example.test/mcp",
                    auth: null,
                  },
                ],
              },
            ],
          }
        : { enabled: false, results: [] },
    );
  api.mcp.servers.list.mockReset().mockResolvedValue([]);
  api.mcp.assignments.list.mockReset().mockResolvedValue([]);
  api.marketplace.catalog.mockReset().mockResolvedValue({ entries: [], unavailableRegistries: [] });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function searchBox() {
  return host.querySelector<HTMLInputElement>('input[aria-label="Search apps"]')!;
}

async function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function publicCatalogRow() {
  return Array.from(host.querySelectorAll("button")).find((button) =>
    button.textContent?.startsWith("Search public MCP directory for"),
  );
}

function publicSearches() {
  return api.capabilities.catalogSearch.mock.calls
    .map(([input]) => input as { usePublicCatalog?: boolean })
    .filter((input) => input.usePublicCatalog);
}

it("auto-searches the public catalog when local catalogs have no match, and waits for a click when they do", async () => {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <PluginsOverlay
          onClose={() => {}}
          renderMcpForm={({ catalog }) => <output>{catalog?.source}</output>}
        />
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() => expect(searchBox().disabled).toBe(false));

  await type(searchBox(), "c");
  expect(publicCatalogRow()).toBeUndefined();

  // Longer than the catalog search accepts: nothing to offer.
  await type(searchBox(), "x".repeat(254));
  expect(publicCatalogRow()).toBeUndefined();

  await type(searchBox(), " canva ");
  await vi.waitFor(() => expect(host.textContent).toContain("Canva"));
  expect(host.textContent).not.toContain("No matches in your current catalogs.");
  expect(searchBox().value).toBe(" canva ");
  expect(publicSearches()).toEqual([{ query: "canva", usePublicCatalog: true }]);

  const add = host.querySelector<HTMLButtonElement>('button[aria-label="Add Canva"]');
  expect(add).not.toBeNull();
  await act(async () => add?.click());
  expect(host.querySelector("output")?.textContent).toBe("https://mcp.canva.example.test/mcp");
});

it("shows progress while retrying a failed public directory search", async () => {
  const retry = deferred<{ enabled: true; results: [] }>();
  let searches = 0;
  api.capabilities.catalogSearch.mockImplementation(async ({ usePublicCatalog }) => {
    if (!usePublicCatalog) return { enabled: false, results: [] };
    if (++searches === 1) throw new Error("Lookup failed");
    return retry.promise;
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <PluginsOverlay onClose={() => {}} />
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() => expect(searchBox().disabled).toBe(false));
  await type(searchBox(), "tracker");
  await act(async () => publicCatalogRow()?.click());
  await vi.waitFor(() => expect(host.textContent).toContain("Could not load MCP servers."));

  await act(async () => publicCatalogRow()?.click());
  await act(flush);
  const searching = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Searching…",
  );
  expect(searching?.disabled).toBe(true);
  expect(host.textContent).not.toContain("Could not load MCP servers.");

  await act(async () => retry.resolve({ enabled: true, results: [] }));
  await vi.waitFor(() => expect(host.textContent).toContain("No apps match your search."));
});

it("opens Manage for an already-added direct MCP source", async () => {
  const managedCatalog = deferred<[]>();
  api.connections.catalog.mockReturnValue(managedCatalog.promise);
  const url = "https://mcp.tracker.example.test/mcp";
  api.capabilities.sourcePresets.mockResolvedValue([
    { id: "tracker", name: "Tracker", url, featured: true },
  ]);
  api.capabilities.list.mockResolvedValue([
    { id: "tracker-source", kind: "mcp", source: url, name: "Tracker" },
  ]);
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <PluginsOverlay onClose={() => {}} />
      </QueryClientProvider>,
    ),
  );
  await act(flush);
  expect(api.capabilities.sourcePresets).toHaveBeenCalled();
  expect(host.querySelector('button[aria-label="Add Tracker"]')).toBeNull();

  await act(async () => managedCatalog.resolve([]));
  const added = () => host.querySelector<HTMLButtonElement>('button[aria-label="Added: Tracker"]');
  await vi.waitFor(() => expect(added()).not.toBeNull());
  await act(async () => added()?.click());
  expect(host.querySelector('[data-testid="integrations-source-form"]')).toBeNull();
  expect(host.textContent).toContain("Remove");
});

it("keeps complete Unicode initials in the connected-app marks", async () => {
  api.connections.catalog.mockResolvedValue(
    ["🦞 OpenClaw", "𠮷野", "notes"].map((name, i) => ({
      connectorId: "fixture",
      slug: `app-${i}`,
      name,
      logo: null,
      connected: true,
      noAuth: false,
    })),
  );
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <PluginsOverlay onClose={() => {}} />
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() => expect(searchBox().disabled).toBe(false));
  const marks = [...host.querySelectorAll("span[aria-hidden] .place-items-center")].map(
    (mark) => mark.textContent,
  );
  expect(marks).toEqual(["🦞", "𠮷", "N"]);
});

it("opens both Unicode fallback screenshot targets through browse and manage", async () => {
  api.connections.catalog.mockResolvedValue([
    {
      connectorId: "fixture",
      slug: "unicode",
      name: "𠮷野",
      logo: null,
      connected: true,
      noAuth: false,
    },
  ]);
  api.marketplace.catalog.mockResolvedValue({
    entries: [
      {
        id: "openclaw",
        name: "openclaw",
        displayName: "🦞 OpenClaw",
        description: "Fixture integration",
        keywords: [],
        category: "productivity",
        logo: null,
        homepage: null,
        domains: [],
        registry: "fixture",
        source: "https://example.test/plugin",
        installedSource: "https://example.test/plugin",
        hasConnector: true,
        skillCount: 0,
      },
    ],
    unavailableRegistries: [],
    skippedEntries: 0,
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <PluginsOverlay onClose={() => {}} />
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() => expect(searchBox().disabled).toBe(false));
  expect(
    [...host.querySelectorAll(".place-items-center")].some((el) => el.textContent === "🦞"),
  ).toBe(true);
  const connected = host.querySelector("span[aria-hidden]")!.closest("button")!;
  await act(async () => connected.click());
  const apps = host.querySelector('[data-testid="connected-apps"]')!;
  expect(
    [...apps.querySelectorAll(".place-items-center")].some((el) => el.textContent === "𠮷"),
  ).toBe(true);
  const appRow = [...apps.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("𠮷野"),
  )!;
  await act(async () => appRow.click());
  expect(
    host.querySelector('[data-testid="connection-detail"] .place-items-center')?.textContent,
  ).toBe("𠮷");
  const back = host.querySelector<HTMLButtonElement>(
    '[data-testid="connection-detail"] button[aria-label="Back"]',
  )!;
  await act(async () => back.click());
  expect(host.querySelector('[data-testid="connection-detail"]')).toBeNull();
});

it("opens a sign-in preset with its address filled in and no token to paste", async () => {
  const preset = {
    id: "gateway",
    name: "Gateway",
    defaultUrl: "https://gateway.example.test/mcp",
    signIn: true,
  };
  let form: ReturnType<typeof useSourceForm> | null = null;
  function Harness() {
    form = useSourceForm();
    return (
      <SourceFormView
        form={form}
        installing={false}
        sourceError={null}
        onBack={() => {}}
        onSubmit={() => {}}
      />
    );
  }
  await act(async () => root.render(<Harness />));
  await act(async () => form?.start("mcp", preset));

  // Name and address only: a token preset would add a third field for the token.
  expect([...host.querySelectorAll("input")].map((input) => input.value)).toEqual([
    "Gateway",
    "https://gateway.example.test/mcp",
  ]);
  expect(host.textContent).toContain("Save and sign in");
});

it("retries a failed messaging read and shows the recovered chat app", async () => {
  api.messaging.status.mockRejectedValueOnce(new Error("Read failed"));
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <PluginsOverlay onClose={() => {}} onOpenMessaging={() => {}} />
      </QueryClientProvider>,
    ),
  );
  const alert = () => host.querySelector('[role="alert"]');
  await vi.waitFor(() => expect(alert()).not.toBeNull());
  await act(async () => alert()!.querySelector("button")!.click());
  await vi.waitFor(() => expect(host.textContent).toContain("Telegram"));
  expect(alert()).toBeNull();
});

it("leads from an app that is also a chat app here to messaging, and says nothing for other apps", async () => {
  api.connections.catalog.mockResolvedValue(
    [
      { slug: "chatty", name: "Chatty", chatApp: true },
      { slug: "notes", name: "Notes" },
    ].map((app) => ({
      connectorId: "fixture",
      logo: null,
      connected: false,
      noAuth: false,
      ...app,
    })),
  );
  const onOpenMessaging = vi.fn();
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <PluginsOverlay onClose={() => {}} onOpenMessaging={onOpenMessaging} />
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() => expect(host.textContent).toContain("Notes"));

  const openApp = async (label: string) => {
    await act(async () =>
      host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click(),
    );
    return host.querySelector('[data-testid="chat-app-hint"] button') as HTMLButtonElement | null;
  };
  expect(await openApp("Add Notes")).toBeNull();
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('[data-testid="connection-detail"] [aria-label="Back"]')!
      .click(),
  );
  const chat = await openApp("Add Chatty");
  expect(chat?.textContent).toBe("Chat from Chatty");
  await act(async () => chat!.click());
  expect(onOpenMessaging).toHaveBeenCalledOnce();
  // A chat app without tools opens where it is set up.
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('[data-testid="connection-detail"] [aria-label="Back"]')!
      .click(),
  );
  await act(async () =>
    host.querySelector<HTMLButtonElement>('button[aria-label="Telegram"]')!.click(),
  );
  expect(onOpenMessaging).toHaveBeenCalledTimes(2);
});

it("keeps Close outside the wrapping action group so narrow screens still reach it", async () => {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <PluginsOverlay onClose={() => {}} />
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() => expect(searchBox().disabled).toBe(false));
  const close = host.querySelector('button[aria-label="Close integrations"]');
  expect(close).not.toBeNull();
  const addCustom = host.querySelector('button[aria-label="Add custom"]')!;
  expect(addCustom.parentElement!.contains(close!)).toBe(false);
});

it("leaves no empty action row above a form that has no header actions", async () => {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <PluginsOverlay onClose={() => {}} />
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() => expect(searchBox().disabled).toBe(false));
  const github = [...host.querySelectorAll('[role="menuitem"]')].find(
    (item) => item.textContent === "From GitHub",
  )!;
  await act(async () => (github as HTMLElement).click());
  const close = host.querySelector('button[aria-label="Close integrations"]')!;
  expect(close.parentElement!.querySelector(":scope > div:empty")).toBeNull();
  expect(host.querySelector('button[aria-label="Add custom"]')).toBeNull();
});

it("checks and confirms an installed plugin update from Plugins", async () => {
  const source = "https://github.com/example/notes";
  const currentVersion = "a".repeat(40);
  const currentDigest = `sha256:${"a".repeat(64)}`;
  const digest = `sha256:${"b".repeat(64)}`;
  const pinnedSource = `${source}@${"b".repeat(40)}`;
  const install = {
    id: "notes-install",
    kind: "plugin",
    name: "Notes",
    source,
    version: currentVersion,
    digest: currentDigest,
    config: { parts: ["skills"] },
  };
  const shared = { ...install, id: "notes-org", organization: true, manageable: false };
  api.capabilities.list.mockResolvedValue([
    shared,
    { ...install, config: { ...install.config, examples: ["Summarize today"] } },
  ]);
  api.marketplace.catalog.mockResolvedValue({ entries: [], unavailableRegistries: ["AIKING"] });
  api.capabilities.checkPluginUpdates.mockResolvedValue({
    status: "available",
    currentVersion,
    currentDigest,
    preview: { version: "2.0.0", pinnedSource, digest, mcpServers: [] },
  });
  api.capabilities.updatePlugin.mockImplementation(async () => {
    api.capabilities.list.mockResolvedValue([
      shared,
      { ...install, version: "b".repeat(40), digest },
    ]);
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <PluginsOverlay onClose={() => {}} />
      </QueryClientProvider>,
    ),
  );
  const button = (label: string) =>
    [...host.querySelectorAll("button")].find((el) => el.textContent === label);
  const click = async (label: string) => {
    const el = await vi.waitFor(() => {
      const match = button(label);
      if (!match) throw new Error(`Missing button ${label}`);
      return match;
    });
    await act(async () => el.click());
  };
  await click("All plugins");
  await click("Installed (2)");
  await type(host.querySelector('input[aria-label="Search plugins"]')!, "summarize");
  const rows = host.querySelectorAll('[data-testid="plugin-row"]');
  expect(rows).toHaveLength(1);
  expect(rows[0]?.textContent).toContain("Personal");
  const personal = rows[0]?.querySelector("button");
  await act(async () => personal!.click());
  expect(button("Cập nhật")).toBeUndefined();
  await click("Kiểm tra cập nhật");
  expect(api.capabilities.checkPluginUpdates.mock.calls[0]?.[0]).toEqual({ id: install.id });
  await vi.waitFor(() => expect(host.textContent).toContain("2.0.0"));
  expect(api.capabilities.updatePlugin).not.toHaveBeenCalled();
  await click("Cập nhật");
  expect(api.capabilities.updatePlugin).toHaveBeenCalledWith({
    id: install.id,
    source: pinnedSource,
    digest,
    currentVersion,
    currentDigest,
  });
  await vi.waitFor(() => expect(button("Cập nhật")).toBeUndefined());
});

it.each(["active", "trialing", "past_due"])(
  "only labels usable official subscription plugins for active subscribers (%s)",
  async (state) => {
    billing.status = { state, access: true, funding: "byok" };
    const entries = ["Daily", "Local", "News"].map((name) => ({
      name,
      displayName: name,
      registry: "AIKING",
      official: true,
      description: "",
      id: name,
      source: `https://github.com/example/${name}`,
      installedSource: `https://github.com/example/${name}`,
      keywords: [],
      domains: [],
      category: null,
      logo: null,
      homepage: null,
      hasConnector: false,
      skillCount: 1,
      supportedHere: name !== "Local",
      runtimes: name === "Local" ? ["cloud"] : undefined,
      includedWithSubscription: name !== "News",
      examples: name === "Daily" ? ["Condense a report"] : undefined,
    }));
    api.marketplace.catalog.mockResolvedValue({ entries, unavailableRegistries: [] });
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <PluginsOverlay onClose={() => {}} />
        </QueryClientProvider>,
      ),
    );
    const open = await vi.waitFor(() => {
      const button = [...host.querySelectorAll("button")].find(
        (el) => el.textContent === "All plugins",
      );
      if (!button) throw new Error("Missing Plugins");
      return button;
    });
    await act(async () => open.click());
    await vi.waitFor(() => expect(host.textContent).toContain("Daily"));
    const included = [...host.querySelectorAll("section")].find((el) =>
      el.textContent?.includes("Included in your plan"),
    );
    expect(Boolean(included)).toBe(state === "active");
    expect(host.textContent).toContain("VNBot Cloud");
    expect(
      [...host.querySelectorAll("button")].some((el) => el.textContent?.includes("Local")),
    ).toBe(false);
    if (included) expect(included.querySelectorAll('[data-testid="plugin-row"]')).toHaveLength(1);
    await type(host.querySelector('input[aria-label="Search plugins"]')!, "condense");
    expect(host.textContent).toContain("Daily");
    expect(host.textContent).not.toContain("News");
  },
);

it("keeps community plugins visible and finds advanced sources without expanding them", async () => {
  const entries = ["AIKING", "VNBot", "Cursor", "xAI"].map((registry, i) => ({
    name: `pack${i}`,
    displayName: ["Daily", "Team notes", "Terminal tools", "Data tools"][i],
    registry,
    official: registry === "AIKING",
    description: "",
    id: registry,
    source: `https://github.com/example/pack${i}`,
    installedSource: `https://github.com/example/pack${i}`,
    keywords: [],
    domains: [],
    category: null,
    logo: null,
    homepage: null,
    hasConnector: registry === "Cursor",
    skillCount: 1,
  }));
  api.marketplace.catalog.mockResolvedValue({ entries, unavailableRegistries: [] });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <PluginsOverlay onClose={() => {}} />
      </QueryClientProvider>,
    ),
  );
  const open = await vi.waitFor(() => {
    const button = [...host.querySelectorAll("button")].find(
      (el) => el.textContent === "All plugins",
    );
    if (!button) throw new Error("Missing Plugins");
    return button;
  });
  await act(async () => open.click());
  await vi.waitFor(() => expect(host.textContent).toContain("Daily"));
  expect(host.textContent).toContain("Team notes");
  expect(host.textContent).not.toContain("Terminal tools");
  expect(host.textContent).not.toContain("Data tools");
  const search = host.querySelector<HTMLInputElement>('input[aria-label="Search plugins"]')!;
  await type(search, "tools");
  expect(host.textContent).toContain("Terminal tools");
  expect(host.textContent).toContain("Data tools");
  await type(search, "");
  expect(host.textContent).not.toContain("Terminal tools");
  const expand = [...host.querySelectorAll("button")].find((el) =>
    el.textContent?.includes("Advanced"),
  );
  await act(async () => expand!.click());
  expect(host.textContent).toContain("Data tools");
  expect(host.querySelectorAll('[data-testid="plugin-row"]')).toHaveLength(4);
  await act(async () => expand!.click());
  expect(host.textContent).not.toContain("Data tools");
});

it.each([true, false])(
  "waits for confirmation before switching organization access from allBots=%s",
  async (allBots) => {
    api.bots.list.mockResolvedValueOnce([
      { id: "a", name: "Ada" },
      { id: "b", name: "Bea" },
    ]);
    const onChange = vi.fn();
    const row = {
      id: "account",
      connectorId: "fixture",
      provider: "mail",
      displayName: "Team",
      createdAt: "",
      capabilities: [],
      status: "connected" as const,
      organization: true,
      allBots,
      botIds: ["b"],
    };
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <AppBots row={row} disabled={false} named={false} onChange={onChange} />
        </QueryClientProvider>,
      ),
    );
    await vi.waitFor(() => expect(host.querySelectorAll("button")).toHaveLength(3));
    await act(async () => host.querySelectorAll("button")[allBots ? 1 : 0]!.click());
    expect(onChange).not.toHaveBeenCalled();
    expect(host.textContent).toContain(allBots ? "other Spaces" : "every Space");
    await act(async () => host.querySelectorAll("button")[3]!.click());
    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      allBots: !allBots,
      botIds: allBots ? ["b"] : [],
      expectedAccess: { allBots, botIds: allBots ? ["a", "b"] : ["b"] },
    });
  },
);

it("refuses a stale organization confirmation after another manager narrows access", async () => {
  api.bots.list.mockResolvedValueOnce([
    { id: "a", name: "Ada" },
    { id: "b", name: "Bea" },
  ]);
  const onChange = vi.fn();
  const render = (allBots: boolean) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <AppBots
            row={{
              id: "account",
              connectorId: "fixture",
              provider: "mail",
              displayName: "Team",
              createdAt: "",
              capabilities: [],
              status: "connected",
              organization: true,
              allBots,
              botIds: ["a"],
            }}
            disabled={false}
            named={false}
            onChange={onChange}
          />
        </QueryClientProvider>,
      ),
    );
  await render(true);
  await vi.waitFor(() => expect(host.querySelectorAll("button")).toHaveLength(3));
  await act(async () => host.querySelectorAll("button")[1]!.click());
  expect(host.textContent).toContain("bots you cannot see");
  await render(false);
  await act(async () => host.querySelectorAll("button")[3]!.click());
  expect(onChange).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(host.querySelectorAll("button")).toHaveLength(3);
});

it("keeps edits made while an earlier account rename is saving", async () => {
  const saved = deferred<{ id: string }>();
  api.connections.rename.mockReturnValueOnce(saved.promise);
  let state!: ReturnType<typeof usePluginConnections>;
  function Harness() {
    state = usePluginConnections({ detailKey: null, closeDetail: () => {} });
    return null;
  }
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>,
    ),
  );
  const row = { id: "row", displayName: "Original" } as Parameters<typeof state.renameAccount>[0];
  await act(async () => state.setLabelDrafts({ row: "First" }));
  await act(async () => state.renameAccount(row));
  await act(async () => state.setLabelDrafts({ row: "Second" }));
  await act(async () => saved.resolve({ id: row.id }));
  await vi.waitFor(() => expect(state.pending).toBeNull());
  expect(state.labelDrafts.row).toBe("Second");
});

it("installs a self-hosted Postiz API preset with an encrypted API key instead of MCP OAuth", async () => {
  api.capabilities.sourcePresets.mockResolvedValue([
    {
      id: "postiz-api",
      name: "Postiz",
      kind: "api",
      description: "Schedule and publish social media posts",
      site: "https://postiz.com",
      url: "https://api.postiz.com/public/v1",
      credentialHelpUrl: "https://platform.postiz.com/settings",
    },
  ]);

  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <PluginsOverlay onClose={() => {}} />
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() => expect(host.textContent).toContain("Postiz"));

  const postizButton = [...host.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Postiz"),
  )!;
  await act(async () => postizButton.click());

  await vi.waitFor(() =>
    expect(host.querySelector('[data-testid="integrations-source-form"]')).not.toBeNull(),
  );
  expect(host.textContent).toContain("https://api.postiz.com/public/v1");
  expect(host.textContent).toContain("API key");
  expect(host.textContent).toContain("Get your API key");
  expect(host.textContent).not.toContain("Save and sign in");
  expect(host.querySelector('a[href="https://platform.postiz.com/settings"]')).not.toBeNull();

  const keyInput = host.querySelector<HTMLInputElement>("input#source-credential")!;
  expect(keyInput.type).toBe("password");
  await type(keyInput, "synthetic-postiz-api-key");

  const submit = [...host.querySelectorAll("button")].find(
    (button) => button.getAttribute("type") === "submit",
  )!;
  await act(async () => submit.click());
  await flush();

  expect(api.capabilities.install).toHaveBeenCalledWith({
    kind: "api",
    name: "Postiz",
    source: "https://api.postiz.com/public/v1",
    credential: "synthetic-postiz-api-key",
    config: { preset: "postiz-api" },
  });
});
