// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.mock("@rakazo/ui-web", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@rakazo/ui-web")>()),
  Button: ({ children, ...props }: React.ComponentProps<"button">) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
  Dialog: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogClose: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogContent: ({
    children,
    showCloseButton: _showCloseButton,
    initialFocus: _initialFocus,
    ...props
  }: { children?: ReactNode; showCloseButton?: boolean; initialFocus?: unknown } & Omit<
    React.ComponentProps<"div">,
    "children"
  >) => <div {...props}>{children}</div>,
  DialogTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
}));

vi.mock("../../components/audit/AuditLog", () => ({
  AuditLog: ({
    organizationId,
    spaceId,
    embedded,
  }: {
    organizationId: string;
    spaceId: string;
    embedded?: boolean;
  }) => (
    <div data-testid="audit-log" data-embedded={embedded ? "true" : "false"}>
      {organizationId}:{spaceId}
    </div>
  ),
}));
const org = vi.hoisted(() => ({ role: "owner" }));
vi.mock("./OrganizationSettingsPanel", () => ({
  OrganizationOptionsMenu: ({ onActivityLog }: { onActivityLog: () => void }) => (
    <button type="button" aria-label="Organization options" onClick={onActivityLog} />
  ),
  OrganizationSettingsPanel: ({
    page,
    onPageChange,
  }: {
    page: string;
    onPageChange: (page: "main" | "members" | "log") => void;
  }) => (
    <div data-testid="organization-page" data-page={page}>
      <div data-testid="organization-panel" />
      <button type="button" onClick={() => onPageChange("members")}>
        Members
      </button>
    </div>
  ),
}));
vi.mock("../../lib/spaces/organizations", () => ({
  useOrganizations: () => ({
    organizations: [{ id: "org-1", defaultSpaceId: "space-a", role: org.role }],
    activeOrganizationId: "org-1",
  }),
}));
vi.mock("../../components/RemoteSettings", () => ({
  RemoteSettings: () => null,
  RemoteHostControls: () => null,
}));
vi.mock("./AccountSettingsOverlay", () => ({
  ComputerSettingsPanel: ({ children }: { children?: ReactNode }) => <>{children}</>,
  GeneralSettingsPanels: () => null,
  UpdatesSettingsPanel: () => null,
}));

vi.mock("./UsageSettingsPanel", () => ({ UsageSettingsPanel: () => null }));
const { providerConfig, updaterStatus, remoteList } = vi.hoisted(() => ({
  remoteList: vi.fn(
    async (): Promise<{ kind: "unavailable"; edition?: "free" | "team"; devices: never[] }> => ({
      kind: "unavailable" as const,
      devices: [],
    }),
  ),

  providerConfig: vi.fn(async (_spaceId: string | null): Promise<unknown> => null),
  updaterStatus: vi.fn(async (): Promise<unknown> => ({ installKind: "compose" })),
}));
vi.mock("../../lib/query/rpc", () => ({
  rpc: { updater: { status: updaterStatus }, remoteHosts: { list: remoteList } },
  createSpaceRpc: (spaceId: string | null) => ({
    memory: { providerConfig: () => providerConfig(spaceId) },
  }),
  selectedSpaceId: () => null,
  rpcForSpace: (spaceId: string) => ({
    memory: { providerConfig: () => providerConfig(spaceId) },
  }),
}));
vi.mock("./BillingSettingsPanel", () => ({ BillingSettingsPanel: () => null }));
vi.mock("./PaymentWalletSettingsPanel", () => ({ PaymentWalletSettingsPanel: () => null }));
vi.mock("./MemorySettingsOverlay", async () => {
  const { useSpaceRpc } = await import("../../lib/query/space-rpc");
  return {
    MemorySettingsOverlay: () => {
      void useSpaceRpc().memory.providerConfig();
      return null;
    },
  };
});
vi.mock("../../components/spaces/SpaceMembersSettings", () => ({
  SpaceMembersSettings: ({ space }: { space: { id: string } }) => (
    <div data-testid="space-members">{space.id}</div>
  ),
}));
vi.mock("./SpaceSettingOverrides", () => ({ SpaceSettingOverrides: () => null }));
vi.mock("./SpaceSettingsPanel", () => ({
  SpaceSettingsPanel: ({
    space,
    onDelete,
  }: {
    space: { name: string };
    onDelete: () => Promise<void>;
  }) => (
    <button type="button" data-testid="space-settings" onClick={() => void onDelete()}>
      {space.name}
    </button>
  ),
}));
const { scopes, recordScope } = vi.hoisted(() => {
  const scopes: string[] = [];
  return {
    scopes,
    recordScope:
      (name: string) =>
      ({ scope }: { scope: string }) => {
        scopes.push(`${name}:${scope}`);
        return null;
      },
  };
});
vi.mock("../model-settings/ModelSettingsOverlay", () => ({
  ModelSettingsOverlay: recordScope("models"),
}));
vi.mock("./VoiceSettingsOverlay", () => ({ VoiceSettingsOverlay: recordScope("voice") }));
vi.mock("../../components/settings/ApprovalRulesSettings", () => ({
  ApprovalRulesSettings: recordScope("confirmations"),
}));
vi.mock("../../components/vault/VaultSettings", () => ({ VaultSettings: recordScope("vault") }));

const { cloudComputerSize, pairedPhones } = vi.hoisted(() => ({
  cloudComputerSize: { current: false },
  pairedPhones: { current: [] as { deviceId: string; name: string }[] },
}));
vi.mock("../../components/computers/CloudComputerSizes", () => ({
  CloudComputerSizes: () => <div data-testid="cloud-computers" />,
  useCloudComputers: () => ({
    data: cloudComputerSize.current ? { savedSize: "standard" } : null,
    isError: false,
  }),
}));
vi.mock("../../components/computers/ComputerDeviceSettings", () => ({
  ComputerDeviceSettings: () => <div data-testid="computer-devices" />,
  useThisComputer: () => ({ thisComputer: null, plainHttp: false }),
  userDevicesQuery: () => ({
    queryKey: ["user:", "userDevices"],
    queryFn: async () => ({ devices: [], phones: pairedPhones.current }),
  }),
}));
vi.mock("../../components/computers/ComputersUnavailableHint", () => ({
  computersAreUnavailable: () => false,
}));

vi.mock("./MessagingSettingsPanel", () => ({
  MessagingSettingsPanel: () => <div data-testid="messaging-panel" />,
}));

import { setRemoteEdition } from "../../lib/remote-edition";
import { SettingsOverlay } from "./SettingsOverlay";
import { useSettingsNavItems } from "./settings-nav";

const acme = { id: "space-a", name: "Acme" };
const spaces = [acme, { id: "space-b", name: "Beta" }];

async function render(props: Partial<React.ComponentProps<typeof SettingsOverlay>>) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const rerender = async (next: Partial<React.ComponentProps<typeof SettingsOverlay>>) => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <SettingsOverlay
            name="Jamie"
            timezone={null}
            onTimezoneChange={async () => undefined}
            labs={[]}
            labsAvailable={["board"]}
            onLabToggle={async () => undefined}
            onClose={() => undefined}
            section="general"
            onSectionChange={() => undefined}
            shellRpc={{} as never}
            {...next}
          />
        </QueryClientProvider>,
      );
    });
  };
  await rerender(props);
  return {
    container,
    rerender,
    cleanup: async () => {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    },
  };
}

function button(container: HTMLElement, label: string) {
  const match = [...container.querySelectorAll("button")].find(
    (item) => item.getAttribute("aria-label") === label,
  );
  if (!match) throw new Error(`Missing ${label}`);
  return match;
}

it("shows a phone the section list or one section, and names the dialog after it", async () => {
  vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  const onSectionChange = vi.fn();
  const { container, rerender, cleanup } = await render({ onSectionChange });
  const title = () => container.querySelector("h2")?.textContent;
  const backs = () =>
    [...container.querySelectorAll("button")].filter(
      (item) => item.getAttribute("aria-label") === "Back",
    ).length;
  try {
    expect(title()).toBe("Settings");
    await act(async () =>
      container.querySelector<HTMLElement>('[data-testid="settings-nav-spaces"]')!.click(),
    );
    expect(onSectionChange).toHaveBeenCalledWith("spaces");
    await rerender({ onSectionChange, section: "spaces" });
    expect(title()).toBe("Spaces");
    expect(backs()).toBe(1);
    await act(async () => button(container, "Back").click());
    expect(title()).toBe("Settings");
    // A space's page leads back to Spaces, not to the list.
    await rerender({ onSectionChange, spaces, space: acme, section: "space" });
    onSectionChange.mockClear();
    await act(async () =>
      container.querySelector<HTMLElement>('[data-testid="settings-nav-spaces"]')!.click(),
    );
    await act(async () => button(container, "Back").click());
    expect(onSectionChange).toHaveBeenLastCalledWith("spaces");
  } finally {
    await cleanup();
  }
});

it("opens the section list on a phone when requestedSection changes to general externally, without changing manual navigation", async () => {
  vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  const onSectionChange = vi.fn();
  const { container, rerender, cleanup } = await render({
    onSectionChange,
    section: "models",
    billingEnabled: true,
  });
  const title = () => container.querySelector("h2")?.textContent;
  try {
    expect(title()).toBe("Models");
    await rerender({ onSectionChange, section: "general", billingEnabled: true });
    expect(title()).toBe("Settings");
    const billingNav = container.querySelector<HTMLElement>('[data-testid="settings-nav-billing"]');
    expect(billingNav).not.toBeNull();
    // Navigating to General by hand keeps the General panel open instead of jumping back to the list.
    await act(async () =>
      container.querySelector<HTMLElement>('[data-testid="settings-nav-general"]')!.click(),
    );
    expect(onSectionChange).toHaveBeenCalledWith("general");
    expect(title()).toBe("General");
    await rerender({ onSectionChange, section: "models", billingEnabled: true });
    // Even after returning to Models and clicking General from the list, manual navigation opens General.
    await act(async () =>
      container.querySelector<HTMLElement>('[data-testid="settings-nav-general"]')!.click(),
    );
    await rerender({ onSectionChange, section: "general", billingEnabled: true });
    expect(title()).toBe("General");
  } finally {
    await cleanup();
  }
});

it("lists the spaces under Spaces and opens the one picked", async () => {
  const onOpenSpace = vi.fn();
  const { container, cleanup } = await render({ spaces, onOpenSpace, section: "spaces" });
  try {
    const list = container.querySelector('[data-testid="settings-spaces"]');
    expect(list?.textContent).toContain("Acme");
    expect(list?.textContent).toContain("Beta");
    await act(async () => button(container, "Manage Beta").click());
    expect(onOpenSpace).toHaveBeenCalledWith("space-b");
  } finally {
    await cleanup();
  }
});

it("lists a lone space by name and opens its own page", async () => {
  const onOpenSpace = vi.fn();
  const { container, cleanup } = await render({
    space: acme,
    spaces: [acme],
    onOpenSpace,
    section: "spaces",
  });
  try {
    expect(container.querySelector('[data-testid="settings-spaces"]')?.textContent).toContain(
      "Acme",
    );
    expect(container.querySelector('[data-testid="space-members"]')).toBeNull();
    await act(async () => button(container, "Manage Acme").click());
    expect(onOpenSpace).toHaveBeenCalledWith("space-a");
  } finally {
    await cleanup();
  }
});

it("titles a space's page with its name and leads back to Spaces", async () => {
  const onDeleteSpace = vi.fn(async () => undefined);
  const onSectionChange = vi.fn();
  const { container, cleanup } = await render({
    space: { ...acme, canDelete: true },
    spaces,
    onDeleteSpace,
    onSectionChange,
    section: "space",
  });
  try {
    expect(container.querySelector("h2")?.textContent).toBe("Acme");
    expect(
      container.querySelector('[data-testid="settings-nav-spaces"]')?.getAttribute("aria-current"),
    ).toBe("page");
    const panel = container.querySelector<HTMLButtonElement>('[data-testid="space-settings"]');
    await act(async () => panel?.click());
    expect(onDeleteSpace).toHaveBeenCalledWith("space-a");
    await act(async () => button(container, "Back").click());
    expect(onSectionChange).toHaveBeenCalledWith("spaces");
  } finally {
    await cleanup();
  }
});

it("reports a section picked in the nav so the shell can keep it in the URL", async () => {
  const onSectionChange = vi.fn();
  const { container, cleanup } = await render({ onSectionChange });
  try {
    const usage = container.querySelector<HTMLButtonElement>('[data-testid="settings-nav-usage"]');
    if (!usage) throw new Error("Missing Usage nav item");
    await act(async () => usage.click());
    expect(onSectionChange).toHaveBeenCalledWith("usage");
  } finally {
    await cleanup();
  }
});

it("opens a linked billing section once billing turns out to be on", async () => {
  const { container, rerender, cleanup } = await render({
    section: "billing",
    billingEnabled: false,
  });
  const shown = () =>
    container.querySelector("[data-settings-section]")?.getAttribute("data-settings-section");
  try {
    expect(shown()).toBe("general");
    await rerender({ section: "billing", billingEnabled: true });
    expect(shown()).toBe("billing");
  } finally {
    await cleanup();
  }
});

it("edits the account's models, voice, confirmations, and vault", async () => {
  scopes.length = 0;
  const props = { space: acme, spaces };
  const { container, rerender, cleanup } = await render({ ...props, section: "models" });
  try {
    for (const section of ["models", "voice", "confirmations", "vault"] as const) {
      await rerender({ ...props, section });
    }
    const vaultNav = container.querySelector('[data-testid="settings-nav-vault"]');
    expect(vaultNav?.textContent).toBe("Vault");
    expect(vaultNav?.getAttribute("aria-current")).toBe("page");
    expect(container.querySelector("h2")?.textContent).toBe("Vault");
    expect(new Set(scopes)).toEqual(
      new Set(["models:account", "voice:account", "confirmations:account", "vault:account"]),
    );
  } finally {
    await cleanup();
  }
});

it("reads account settings without naming the Space the app is showing", async () => {
  providerConfig.mockReset();
  const { cleanup } = await render({ space: spaces[1], spaces, section: "memory" });
  try {
    expect(providerConfig).toHaveBeenCalledWith(null);
    expect(providerConfig).not.toHaveBeenCalledWith(spaces[1]!.id);
  } finally {
    await cleanup();
  }
});

const updatesNav = (container: HTMLElement) =>
  container.querySelector('[data-testid="settings-nav-updates"]');

function NavProbe({ updates }: { updates: boolean }) {
  const items = useSettingsNavItems({
    messaging: false,
    wallet: false,
    computer: false,
    billing: false,
    updates,
    labs: false,
  });
  return <div>{items.map((item) => item.id).join(" ")}</div>;
}

it("leaves Updates out of the menu where it is not offered", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(<NavProbe updates={false} />);
    });
    expect(container.textContent).not.toContain("updates");
    expect(container.textContent).toContain("messaging");
    expect(container.textContent).not.toContain("billing");
    expect(container.textContent).not.toContain("organization");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it("shows Updates without a desktop bridge and keeps the requested section", async () => {
  const onSectionChange = vi.fn();
  const { container, cleanup } = await render({ section: "updates", onSectionChange });
  try {
    expect(updatesNav(container)).not.toBeNull();
    expect(
      container.querySelector("[data-settings-section]")?.getAttribute("data-settings-section"),
    ).toBe("updates");
    expect(container.querySelector('[data-testid="settings-nav-billing"]')).toBeNull();
    expect(container.querySelector('[data-testid="settings-nav-organization"]')).toBeNull();
    expect(updaterStatus).not.toHaveBeenCalled();
    await act(async () => {
      (updatesNav(container) as HTMLButtonElement).click();
    });
    expect(onSectionChange).toHaveBeenCalledWith("updates");
  } finally {
    await cleanup();
  }
});

it("shows Updates in the desktop app", async () => {
  vi.stubGlobal("rakazoDesktop", { update: {} });
  const { container, cleanup } = await render({ section: "updates" });
  try {
    expect(updatesNav(container)).not.toBeNull();
    expect(
      container.querySelector("[data-settings-section]")?.getAttribute("data-settings-section"),
    ).toBe("updates");
  } finally {
    await cleanup();
  }
});

it("leaves Updates out of the hosted service, even for its admins", async () => {
  const { container, cleanup } = await render({
    section: "updates",
    billingEnabled: true,
    isMachineOwner: true,
  });
  try {
    expect(updatesNav(container)).toBeNull();
    expect(
      container.querySelector("[data-settings-section]")?.getAttribute("data-settings-section"),
    ).toBe("general");
  } finally {
    await cleanup();
  }
});

it("offers Wallet only when the deployment has a wallet provider", async () => {
  const { container, rerender, cleanup } = await render({ section: "wallet" });
  const shown = () =>
    container.querySelector("[data-settings-section]")?.getAttribute("data-settings-section");
  try {
    expect(container.querySelector('[data-testid="settings-nav-wallet"]')).toBeNull();
    expect(shown()).toBe("general");
    await rerender({ section: "wallet", paymentWalletProvider: { id: "link", name: "Link" } });
    expect(container.querySelector('[data-testid="settings-nav-wallet"]')).not.toBeNull();
    expect(shown()).toBe("wallet");
  } finally {
    await cleanup();
  }
});

it("opens Messaging when no chat provider is mounted", async () => {
  const { container, cleanup } = await render({ section: "messaging", messagingEnabled: false });
  try {
    expect(container.querySelector('[data-testid="settings-nav-messaging"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="messaging-panel"]')).not.toBeNull();
    expect(
      container.querySelector("[data-settings-section]")?.getAttribute("data-settings-section"),
    ).toBe("messaging");
  } finally {
    await cleanup();
  }
});

it("hides Labs when the deployment turns every feature on", async () => {
  const { container, rerender, cleanup } = await render({ section: "labs", labsAvailable: [] });
  const shown = () =>
    container.querySelector("[data-settings-section]")?.getAttribute("data-settings-section");
  try {
    expect(container.querySelector('[data-testid="settings-nav-labs"]')).toBeNull();
    expect(shown()).toBe("general");
    await rerender({ section: "labs", labsAvailable: ["board"] });
    expect(container.querySelector('[data-testid="settings-nav-labs"]')).not.toBeNull();
    expect(shown()).toBe("labs");
  } finally {
    await cleanup();
  }
});

it("says what a page is for only where its name does not", async () => {
  const general = await render({ section: "general" });
  try {
    expect(general.container.querySelector("h2 + p")).toBeNull();
  } finally {
    await general.cleanup();
  }
  const voice = await render({ section: "voice" });
  try {
    expect(voice.container.querySelector("h2 + p")?.textContent).toBe(
      "Calls, dictation, and replies read aloud.",
    );
  } finally {
    await voice.cleanup();
  }
});

it("hides connection settings for free edition and shows them for team edition", async () => {
  setRemoteEdition(undefined);
  remoteList.mockResolvedValueOnce({ kind: "unavailable", edition: "free", devices: [] });
  const freeView = await render({ section: "connection" });
  try {
    expect(freeView.container.querySelector('[data-testid="settings-nav-connection"]')).toBeNull();
    expect(
      freeView.container
        .querySelector("[data-settings-section]")
        ?.getAttribute("data-settings-section"),
    ).toBe("general");
  } finally {
    await freeView.cleanup();
    setRemoteEdition(undefined);
  }

  remoteList.mockResolvedValueOnce({ kind: "unavailable", edition: "team", devices: [] });
  const teamView = await render({ section: "connection" });
  try {
    expect(
      teamView.container.querySelector('[data-testid="settings-nav-connection"]'),
    ).not.toBeNull();
    expect(
      teamView.container
        .querySelector("[data-settings-section]")
        ?.getAttribute("data-settings-section"),
    ).toBe("connection");
  } finally {
    await teamView.cleanup();
    setRemoteEdition(undefined);
  }
});

it("leaves remote machines out of a hosted plan's settings", async () => {
  setRemoteEdition(undefined);
  remoteList.mockResolvedValueOnce({ kind: "unavailable", devices: [] });
  const view = await render({ section: "connection", billingEnabled: true });
  try {
    expect(view.container.querySelector('[data-testid="settings-nav-connection"]')).toBeNull();
  } finally {
    await view.cleanup();
    setRemoteEdition(undefined);
  }
});

it("offers Computers once the account has a cloud computer, with its size and paired computers", async () => {
  const none = await render({ section: "computer" });
  try {
    expect(none.container.querySelector('[data-testid="settings-nav-computer"]')).toBeNull();
    expect(none.container.querySelector('[data-testid="cloud-computers"]')).toBeNull();
  } finally {
    await none.cleanup();
  }
  cloudComputerSize.current = true;
  const some = await render({ section: "computer" });
  try {
    expect(some.container.querySelector('[data-testid="settings-nav-computer"]')?.textContent).toBe(
      "Bot computer",
    );
    expect(some.container.querySelector('[data-testid="settings-header"]')?.textContent).toContain(
      "The computer your bots work on.",
    );
    expect(some.container.querySelector('[data-testid="cloud-computers"]')).not.toBeNull();
    expect(some.container.querySelector('[data-testid="computer-devices"]')).not.toBeNull();
  } finally {
    cloudComputerSize.current = false;
    await some.cleanup();
  }
});

it("offers Computers to an account whose only paired device is a phone", async () => {
  pairedPhones.current = [{ deviceId: "phone-1", name: "Pixel 9" }];
  const shown = await render({ section: "computer" });
  try {
    await vi.waitFor(() =>
      expect(shown.container.querySelector('[data-testid="computer-devices"]')).not.toBeNull(),
    );
  } finally {
    pairedPhones.current = [];
    await shown.cleanup();
  }
});

it("keeps the organization options in the page header, on the main Organization page only", async () => {
  setRemoteEdition("team");
  const { container, rerender, cleanup } = await render({ section: "organization" });
  const header = () => container.querySelector('[data-testid="settings-header"]')!;
  const options = () => header().querySelector('button[aria-label="Organization options"]');
  const page = () =>
    container.querySelector('[data-testid="organization-page"]')?.getAttribute("data-page");
  try {
    expect(options()).not.toBeNull();

    await act(async () =>
      header()
        .querySelector<HTMLButtonElement>("button[aria-label='Organization options']")!
        .click(),
    );
    expect(page()).toBe("log");
    expect(options()).toBeNull();

    // Leaving the section resets the page, so coming back shows the main page and its menu.
    await rerender({ section: "general" });
    expect(options()).toBeNull();
    await rerender({ section: "organization" });
    expect(page()).toBe("main");
    expect(options()).not.toBeNull();

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[data-testid="organization-page"] button')!
        .click(),
    );
    expect(page()).toBe("members");
    expect(options()).toBeNull();
  } finally {
    await cleanup();
    setRemoteEdition(undefined);
  }
});

it("shows Activity log only to the Team machine owner and hides it for Free and members", async () => {
  setRemoteEdition(undefined);
  remoteList.mockResolvedValueOnce({ kind: "unavailable", edition: "team", devices: [] });
  const teamOwner = await render({ section: "activity", isMachineOwner: true });
  try {
    expect(
      teamOwner.container.querySelector('[data-testid="settings-nav-activity"]')?.textContent,
    ).toBe("Activity log");
    expect(
      teamOwner.container.querySelector('[data-testid="settings-nav-organization"]'),
    ).not.toBeNull();
    expect(
      teamOwner.container
        .querySelector("[data-settings-section]")
        ?.getAttribute("data-settings-section"),
    ).toBe("activity");
    const log = teamOwner.container.querySelector('[data-testid="audit-log"]');
    expect(log?.getAttribute("data-embedded")).toBe("true");
    expect(log?.textContent).toBe("org-1:space-a");
  } finally {
    await teamOwner.cleanup();
    setRemoteEdition(undefined);
  }

  remoteList.mockResolvedValueOnce({ kind: "unavailable", edition: "free", devices: [] });
  const freeOwner = await render({ section: "activity", isMachineOwner: true });
  try {
    expect(freeOwner.container.querySelector('[data-testid="settings-nav-activity"]')).toBeNull();
    expect(
      freeOwner.container
        .querySelector("[data-settings-section]")
        ?.getAttribute("data-settings-section"),
    ).toBe("general");
    expect(freeOwner.container.querySelector('[data-testid="audit-log"]')).toBeNull();
  } finally {
    await freeOwner.cleanup();
    setRemoteEdition(undefined);
  }

  setRemoteEdition("team");
  const member = await render({
    section: "activity",
    isMachineOwner: false,
    canCreateSpace: false,
  });
  try {
    expect(member.container.querySelector('[data-testid="settings-nav-activity"]')).toBeNull();
    expect(
      member.container
        .querySelector("[data-settings-section]")
        ?.getAttribute("data-settings-section"),
    ).toBe("general");
    expect(member.container.querySelector('[data-testid="audit-log"]')).toBeNull();
  } finally {
    await member.cleanup();
    setRemoteEdition(undefined);
  }
});
it("groups visible sections and omits empty groups", async () => {
  remoteList.mockResolvedValueOnce({ kind: "unavailable", edition: "team", devices: [] });
  const view = await render({
    billingEnabled: true,
    computerSettingsEnabled: true,
    canConfigureComputers: true,
    paymentWalletProvider: { id: "wallet", name: "Wallet" },
  });
  const headings = () =>
    [...view.container.querySelectorAll("nav h3[data-slot='section-heading']")].map(
      (node) => node.textContent,
    );
  try {
    expect(headings()).toEqual(["Account", "Bot", "Computer", "Plan", "Advanced"]);
    expect(
      [...view.container.querySelectorAll("nav button")].map((row) => row.textContent),
    ).toEqual([
      "General",
      "Activity log",
      "Spaces",
      "Organization",
      "Models",
      "Voice",
      "Memory",
      "Approvals",
      "Messaging",
      "Vault",
      "Bot computer",
      "Remote access",
      "Billing",
      "Benefits",
      "Usage",
      "Wallet",
      "Labs",
    ]);
    expect(
      view.container.querySelector('[data-testid="settings-nav-connection"]')?.textContent,
    ).toBe("Remote access");
    expect(
      view.container.querySelector('[data-testid="settings-nav-organization"]'),
    ).not.toBeNull();
    await view.rerender({ isMachineOwner: false, labsAvailable: [] });
    expect(headings()).toEqual(["Account", "Bot", "Plan"]);
  } finally {
    await view.cleanup();
    setRemoteEdition(undefined);
  }
});

it.each([
  ["free", false, false, "owner", false],
  ["team", false, false, "owner", true],
  ["team", false, false, "member", false],
  [undefined, true, true, "admin", true],
  [undefined, true, false, "admin", false],
  [undefined, true, false, "owner", false],
  [undefined, true, true, "member", false],
] as const)(
  "gates the Organization deep link for %s, billing %s, paid plan %s, role %s",
  async (edition, billingEnabled, hasPaidPlan, role, visible) => {
    setRemoteEdition(edition);
    org.role = role;
    const view = await render({
      section: "organization",
      billingEnabled,
      hasPaidPlan,
      canCreateSpace: false,
    });
    try {
      for (const id of ["settings-nav-organization", "organization-panel"])
        expect(Boolean(view.container.querySelector(`[data-testid="${id}"]`))).toBe(visible);
    } finally {
      await view.cleanup();
      setRemoteEdition(undefined);
      org.role = "owner";
    }
  },
);

it("finds a desktop shortcut from a different section and clears search on selection", async () => {
  vi.stubGlobal("rakazoDesktop", { pointAskSettings: {} });
  const onSectionChange = vi.fn();
  const { container, cleanup } = await render({ section: "spaces", onSectionChange });
  try {
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    const nav = container.querySelector("nav")!;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    const search = (query: string) =>
      act(async () => {
        set.call(input, query);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await search("no-such-setting");
    expect(nav.querySelector("button")).toBeNull();
    await search("SHORTCUT");
    expect(nav.querySelectorAll("button")).toHaveLength(1);
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onSectionChange).toHaveBeenCalledWith("general");
    expect(input.value).toBe("");
    expect(nav.querySelectorAll("button").length).toBeGreaterThan(1);
  } finally {
    await cleanup();
  }
});

it("moves focus to the matching setting after its page mounts", async () => {
  const onSectionChange = vi.fn();
  const { container, rerender, cleanup } = await render({ section: "general", onSectionChange });
  try {
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "kanban",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => container.querySelector<HTMLButtonElement>("nav button")!.click());
    expect(onSectionChange).toHaveBeenCalledWith("labs");
    await rerender({ section: "labs" });
    const toggle = container.querySelector('[data-testid="lab-board-toggle"]');
    expect(toggle).not.toBeNull();
    expect(document.activeElement).toBe(toggle);
  } finally {
    await cleanup();
  }
});

it("finds a desktop shortcut from a different section and clears search on selection", async () => {
  vi.stubGlobal("rakazoDesktop", { pointAskSettings: {} });
  const onSectionChange = vi.fn();
  const { container, cleanup } = await render({ section: "spaces", onSectionChange });
  try {
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    const nav = container.querySelector("nav")!;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    const search = (query: string) =>
      act(async () => {
        set.call(input, query);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await search("no-such-setting");
    expect(nav.querySelector("button")).toBeNull();
    await search("SHORTCUT");
    expect(nav.querySelectorAll("button")).toHaveLength(1);
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onSectionChange).toHaveBeenCalledWith("general");
    expect(input.value).toBe("");
    expect(nav.querySelectorAll("button").length).toBeGreaterThan(1);
  } finally {
    await cleanup();
  }
});

it("moves focus to the matching setting after its page mounts", async () => {
  const onSectionChange = vi.fn();
  const { container, rerender, cleanup } = await render({ section: "general", onSectionChange });
  try {
    const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "kanban",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => container.querySelector<HTMLButtonElement>("nav button")!.click());
    expect(onSectionChange).toHaveBeenCalledWith("labs");
    await rerender({ section: "labs" });
    const toggle = container.querySelector('[data-testid="lab-board-toggle"]');
    expect(toggle).not.toBeNull();
    expect(document.activeElement).toBe(toggle);
  } finally {
    await cleanup();
  }
});
