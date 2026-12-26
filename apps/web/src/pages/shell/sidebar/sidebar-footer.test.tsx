// @vitest-environment jsdom

import type { Messages } from "@lingui/core";
import { i18n } from "@lingui/core";
import type { DesktopUpdateState, WorkspaceAppDescriptor } from "@rakazo/contracts";
import { WORKSPACE_APPS } from "@rakazo/contracts";
import { messages as viMessages } from "@rakazo/i18n/locales/vi/messages.po";
import { Toaster } from "@rakazo/ui-web";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopUpdatesProvider } from "../../../components/DesktopUpdates";
import { SidebarFooter, sidebarMarkCount } from "./sidebar-footer";

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  delete window.rakazoDesktop;
  vi.restoreAllMocks();
  i18n.activate("en");
});
async function render(
  name = "Demo User",
  image?: string,
  onIntegrations = vi.fn(),
  workspaceApps?: readonly WorkspaceAppDescriptor[],
  logos?: Array<{ name: string; logo?: string }>,
  onRestartGuide?: () => void,
) {
  const email = "account@rakazo.test";
  await act(async () =>
    root.render(
      <DesktopUpdatesProvider>
        <SidebarFooter
          logos={logos}
          name={name}
          initials={name
            .split(" ")
            .map((part) => part[0])
            .join("")
            .slice(0, 2)
            .toUpperCase()}
          image={image}
          email={email}
          open
          onOpenChange={() => {}}
          onIntegrations={onIntegrations}
          onSkills={vi.fn()}
          workspaceApps={workspaceApps}
          onWorkspaceApp={workspaceApps ? vi.fn() : undefined}
          onArtifacts={() => {}}
          onSettings={() => {}}
          onSwitchHost={vi.fn()}
          onRestartGuide={onRestartGuide}
          onLogOut={() => {}}
          signingOut={false}
          logOutError={null}
        />
        <Toaster />
      </DesktopUpdatesProvider>,
    ),
  );
}
function bridge(phase: DesktopUpdateState["phase"], percent: number | null = null) {
  const state: DesktopUpdateState = {
    phase,
    currentVersion: "0.1.0",
    availableVersion: "0.2.0",
    percent,
    message: null,
    checkedAt: null,
  };
  const install = vi.fn(async () => state);
  window.rakazoDesktop = {
    platform: "darwin",
    window: {
      close: async () => {},
      minimize: async () => {},
      toggleMaximize: async () => {},
      state: async () => ({ minimized: false, maximized: false, fullScreen: false }),
    },
    oauth: { onCallback: () => () => {} },
    update: {
      state: async () => state,
      install,
      download: async () => state,
      check: async () => state,
    },
  };
  return install;
}
it("hides update controls without a desktop bridge", async () => {
  await render();
  expect(document.querySelector('[aria-label="Install update"]')).toBeNull();
  expect(document.body.textContent).not.toContain("New update available");
});
it.each(["unsupported", "idle", "available", "downloading", "checking", "error"] as const)(
  "hides install controls in phase %s",
  async (phase) => {
    bridge(phase);
    await render();
    expect(document.querySelector('[aria-label="Install update"]')).toBeNull();
    expect(document.body.textContent).not.toContain("New update available");
  },
);
it("shows determinate download progress in the footer circle", async () => {
  const install = bridge("downloading", 50);
  await render("Ada Lovelace");
  const progress = document.querySelector<HTMLButtonElement>(
    '[aria-label="Downloading update… 50%"]',
  )!;
  expect(progress).not.toBeNull();
  expect(progress.getAttribute("aria-disabled")).toBe("true");
  expect(progress.getAttribute("aria-busy")).toBe("true");
  const arc = progress.querySelectorAll("circle")[1]!;
  const dashArray = Number(arc.getAttribute("stroke-dasharray"));
  const dashOffset = Number(arc.getAttribute("stroke-dashoffset"));
  expect(dashOffset).toBeCloseTo(dashArray / 2, 1);
  await act(async () => progress.click());
  expect(install).not.toHaveBeenCalled();
});
it("installs the ready update only through the footer button and shows progress", async () => {
  const install = bridge("ready");
  install.mockResolvedValueOnce({
    ...(await window.rakazoDesktop!.update.state()),
    phase: "installing",
  });
  await render("Ada Lovelace");
  const icon = document.querySelector<HTMLButtonElement>('[aria-label="Install update"]')!;
  expect(icon).not.toBeNull();
  expect(document.body.textContent).not.toContain("New update available");
  await act(async () => icon.click());
  expect(install).toHaveBeenCalledTimes(1);
  const progress = document.querySelector<HTMLButtonElement>(
    '[aria-label="Restarting to update…"]',
  )!;
  expect(progress).not.toBeNull();
  expect(progress.getAttribute("aria-disabled")).toBe("true");
  expect(progress.getAttribute("aria-busy")).toBe("true");
  await act(async () => progress.click());
  expect(install).toHaveBeenCalledTimes(1);
  expect(
    [...document.querySelectorAll("button")].some((button) => button.textContent === "Install"),
  ).toBe(false);
});
it("shows progress in the footer circle while the desktop shell reports installing", async () => {
  bridge("installing");
  await render("Ada Lovelace");
  const progress = document.querySelector<HTMLButtonElement>(
    '[aria-label="Restarting to update…"]',
  )!;
  expect(progress).not.toBeNull();
  expect(progress.getAttribute("aria-disabled")).toBe("true");
  expect(progress.getAttribute("aria-busy")).toBe("true");
});
it("keeps the update ready when the user declines the restart", async () => {
  const install = bridge("ready");
  await render();
  const button = () => host.querySelector<HTMLButtonElement>('[aria-label="Install update"]')!;
  await act(async () => button().click());
  expect(install).toHaveBeenCalledOnce();
  expect(button().disabled).toBe(false);
  expect(host.querySelector('[aria-label="Restarting to update…"]')).toBeNull();
});
it.each([
  ["downloading", "Đang tải bản cập nhật… 50%"],
  ["installing", "Đang khởi động lại để cập nhật…"],
] as const)("labels %s progress in Vietnamese", async (phase, label) => {
  i18n.loadAndActivate({ locale: "vi", messages: viMessages as Messages });
  bridge(phase, 50);
  await render();
  expect(host.querySelector(`[aria-label="${label}"]`)).not.toBeNull();
});
it("shows the account image and falls back to the initial after a load error", async () => {
  await render("Ada Lovelace", "https://example.test/avatar.png");
  const trigger = host.querySelector('[data-testid="user-menu-trigger"]')!;
  const image = trigger.querySelector("img")!;
  expect(image.src).toBe("https://example.test/avatar.png");
  await act(async () => image.dispatchEvent(new Event("error")));
  expect(trigger.querySelector("img")).toBeNull();
  expect(trigger.textContent).toBe("AL");
});

it("opens integrations and keeps the existing account actions and links", async () => {
  const onIntegrations = vi.fn();
  await render("Demo User", undefined, onIntegrations, WORKSPACE_APPS);
  const connect = [...host.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Connect apps"),
  )!;
  await act(async () => connect.click());
  expect(onIntegrations).toHaveBeenCalledOnce();
  const menu = document.querySelector('[data-slot="popover-content"]')!;
  expect([...menu.querySelectorAll("button, a")].map((row) => row.textContent)).toEqual([
    "Settings",
    "Skills",
    "Artifacts",
    "Mail",
    "Calendar",
    "Tasks",
    "CRM",
    "Download VNBot",
    "Docs",
    "Changelog",
    "Đổi máy chủ",
    "Log out",
  ]);
  const changelog = [...menu.querySelectorAll("a")].find(
    (link) => link.textContent === "Changelog",
  );
  expect(changelog?.getAttribute("href")).toBe("https://vnbot.run/help/co-gi-moi/#v0-7-0");
  expect(host.querySelector('[data-testid="user-menu-trigger"]')?.getAttribute("aria-label")).toBe(
    "Account menu for Demo User",
  );
});

it("triggers onFeedback when Send feedback is clicked", async () => {
  const onFeedback = vi.fn();
  await act(async () =>
    root.render(
      <DesktopUpdatesProvider>
        <SidebarFooter
          name="Demo User"
          initials="DU"
          open
          onOpenChange={() => {}}
          onIntegrations={() => {}}
          onSkills={() => {}}
          onArtifacts={() => {}}
          onSettings={() => {}}
          onFeedback={onFeedback}
          onLogOut={() => {}}
          signingOut={false}
          logOutError={null}
        />
        <Toaster />
      </DesktopUpdatesProvider>,
    ),
  );
  const button = [...document.querySelectorAll("button")].find(
    (row) => row.textContent === "Send feedback",
  )!;
  await act(async () => button.click());
  expect(onFeedback).toHaveBeenCalledOnce();
});
it("shows the shared board in the mobile menu without enabling bot automation", async () => {
  await render("Demo User", undefined, undefined, [
    { id: "board", webPath: "/app/board", mobilePath: "/board" },
  ]);
  expect(document.querySelector('[data-slot="popover-content"]')?.textContent).toContain("Tasks");
});

it("omits Board when unavailable", async () => {
  await render();
  expect(document.querySelector('[data-slot="popover-content"]')?.textContent).not.toContain(
    "Tasks",
  );
});

it("sends the download and docs links to VNBot", async () => {
  await render();
  const links = [...document.querySelectorAll("a")];
  expect(links.find((link) => link.textContent === "Download VNBot")!.href).toBe(
    "https://app.vnbot.run/tai-app",
  );
  expect(links.find((link) => link.textContent === "Docs")!.href).toBe("https://vnbot.run/help/");
});

it("falls back when app artwork fails and accepts replacement artwork", async () => {
  await render("Demo User", undefined, undefined, undefined, [
    { name: "Slack", logo: "https://example.test/slack.svg" },
  ]);
  const pill = [...host.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Connect apps"),
  )!;
  await act(async () => pill.querySelector("img")!.dispatchEvent(new Event("error")));
  expect(pill.querySelector("img")).toBeNull();
  expect(pill.textContent).toContain("S");
  await render("Demo User", undefined, undefined, undefined, [
    { name: "Slack", logo: "https://example.test/new-slack.svg" },
  ]);
  expect(pill.querySelector("img")?.src).toBe("https://example.test/new-slack.svg");
});
it.each(["throw", "state"] as const)(
  "reveals a %s install failure after Later",
  async (failure) => {
    const install = bridge("ready");
    if (failure === "throw") install.mockRejectedValueOnce(new Error("offline"));
    else
      install.mockResolvedValueOnce({
        ...(await window.rakazoDesktop!.update.state()),
        phase: "error",
        message: "Update could not be installed",
      });
    await render();
    // The notice is a toast, which mounts and leaves on the toaster's own timers.
    const notice = () => document.querySelector('[aria-label="Desktop update"]');
    const later = () =>
      [...notice()!.querySelectorAll("button")].find((button) => button.textContent === "Later")!;
    await vi.waitFor(() => expect(notice()).not.toBeNull());
    await act(async () => later().click());
    await vi.waitFor(() => expect(notice()).toBeNull());
    await act(async () =>
      document.querySelector<HTMLButtonElement>('[aria-label="Install update"]')!.click(),
    );
    await vi.waitFor(() =>
      expect(notice()?.querySelector('[role="status"]')?.textContent).toBe(
        failure === "throw"
          ? "Could not complete the update. Try again."
          : "Update could not be installed",
      ),
    );
    await act(async () => later().click());
    await vi.waitFor(() => expect(notice()).toBeNull());
  },
);

it("reopens the toast when a repeated install retry fails with the same message", async () => {
  const install = bridge("ready");
  const failed = {
    ...(await window.rakazoDesktop!.update.state()),
    phase: "ready" as const,
    message: "Update could not be installed",
  };
  install.mockResolvedValue(failed);
  await render();
  const notice = () => document.querySelector('[aria-label="Desktop update"]');
  const later = () =>
    [...notice()!.querySelectorAll("button")].find((button) => button.textContent === "Later")!;
  await vi.waitFor(() => expect(notice()).not.toBeNull());
  await act(async () => later().click());
  await vi.waitFor(() => expect(notice()).toBeNull());
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-label="Install update"]')!.click(),
  );
  await vi.waitFor(() =>
    expect(notice()?.querySelector('[role="status"]')?.textContent).toBe(
      "Update could not be installed",
    ),
  );
  await act(async () => later().click());
  await vi.waitFor(() => expect(notice()).toBeNull());
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-label="Install update"]')!.click(),
  );
  await vi.waitFor(() =>
    expect(notice()?.querySelector('[role="status"]')?.textContent).toBe(
      "Update could not be installed",
    ),
  );
});

it.each([
  [-20, 0],
  [21, 0],
  [22, 1],
  [40, 2],
  [57, 2],
  [58, 3],
  [200, 3],
])("fits marks into %ipx without consuming label or padding space", (width, count) => {
  expect(sidebarMarkCount(width)).toBe(count);
});

it("keeps at most three marks with the same tile and a missing-logo fallback", async () => {
  await render("Demo User", undefined, undefined, undefined, [
    { name: "Gmail", logo: "https://example.test/gmail.svg" },
    { name: "Notion" },
    { name: "GitHub", logo: "https://example.test/github.svg" },
    { name: "Slack" },
  ]);
  const tiles = [...host.querySelectorAll('span[aria-hidden="true"] > span')];
  expect(tiles).toHaveLength(3);
  expect(tiles[1]!.textContent).toBe("N");
});

async function renderWithOrganizations(
  organizations: Array<{ id: string; name: string }>,
  onSwitchOrganization = vi.fn(),
) {
  await act(async () =>
    root.render(
      <DesktopUpdatesProvider>
        <SidebarFooter
          name="Member"
          initials="M"
          open
          onOpenChange={() => {}}
          onIntegrations={vi.fn()}
          onSkills={vi.fn()}
          onWorkspaceApp={vi.fn()}
          onArtifacts={() => {}}
          onSettings={() => {}}
          onLogOut={() => {}}
          signingOut={false}
          logOutError={null}
          organizations={organizations.map(({ id, name }) => ({
            id,
            name,
            defaultSpaceId: `${id}-space`,
            spaceIds: [`${id}-space`],
            canManage: false,
            role: "member",
            memberCount: 2,
          }))}
          activeOrganizationId="personal"
          onSwitchOrganization={onSwitchOrganization}
        />
      </DesktopUpdatesProvider>,
    ),
  );
  return onSwitchOrganization;
}

it("lets a member of several organizations switch between them from the account menu", async () => {
  const onSwitch = await renderWithOrganizations([
    { id: "personal", name: "Personal" },
    { id: "company", name: "Khoa Company" },
  ]);
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[data-testid="organization-menu-trigger"]')!.click(),
  );
  const choices = [...document.querySelectorAll<HTMLButtonElement>("[data-organization-id]")];
  expect(choices.map((choice) => choice.textContent)).toEqual(["Personal", "Khoa Company"]);
  expect(choices[0]?.getAttribute("aria-current")).toBe("true");
  expect(choices[1]?.hasAttribute("aria-current")).toBe(false);
  await act(async () => choices[1]?.click());
  expect(onSwitch).toHaveBeenCalledWith(
    expect.objectContaining({ id: "company", defaultSpaceId: "company-space" }),
  );
  await act(async () => choices[0]?.click());
  expect(onSwitch).toHaveBeenCalledTimes(1);
});

it("shows no organization list when the account belongs to one organization", async () => {
  await renderWithOrganizations([{ id: "personal", name: "Personal" }]);
  expect(document.querySelector("[data-organization-id]")).toBeNull();
});

it("switches to another signed-in account or adds one from the account row", async () => {
  const other = { id: "user-other", name: "Other", email: "other@rakazo.test", image: null };
  const onSwitchAccount = vi.fn();
  const onAddAccount = vi.fn();
  await act(async () =>
    root.render(
      <DesktopUpdatesProvider>
        <SidebarFooter
          name="Demo User"
          initials="DU"
          email="account@rakazo.test"
          open
          onOpenChange={() => {}}
          onIntegrations={() => {}}
          onSkills={() => {}}
          onArtifacts={() => {}}
          onSettings={() => {}}
          onLogOut={() => {}}
          signingOut={false}
          logOutError={null}
          accounts={[other]}
          onSwitchAccount={onSwitchAccount}
          onAddAccount={onAddAccount}
        />
      </DesktopUpdatesProvider>,
    ),
  );
  expect(document.body.textContent).toContain("Log out of all accounts");
  await act(async () =>
    (document.querySelector('[data-testid="account-menu-header"]') as HTMLElement).click(),
  );
  const menus = document.querySelectorAll('[data-slot="popover-content"]');
  const items = [...menus[menus.length - 1]!.querySelectorAll("button")];
  expect(items.map((item) => item.textContent)).toEqual([
    "Demo Useraccount@rakazo.test",
    "Otherother@rakazo.test",
    "Add another account",
  ]);
  expect(items[0]!.getAttribute("aria-current")).toBe("true");
  await act(async () => items[1]!.click());
  expect(onSwitchAccount).toHaveBeenCalledWith(other);
  await act(async () => items[2]!.click());
  expect(onAddAccount).toHaveBeenCalled();
});

it("lists the desktop app's other servers even where accounts cannot be switched", async () => {
  const onSwitchServer = vi.fn();
  const onOpenServerWindow = vi.fn();
  await act(async () =>
    root.render(
      <DesktopUpdatesProvider>
        <SidebarFooter
          name="Demo User"
          initials="DU"
          email="account@rakazo.test"
          open
          onOpenChange={() => {}}
          onIntegrations={() => {}}
          onSkills={() => {}}
          onArtifacts={() => {}}
          onSettings={() => {}}
          onLogOut={() => {}}
          signingOut={false}
          logOutError={null}
          servers={["https://rakazo.example.test"]}
          onSwitchServer={onSwitchServer}
          onOpenServerWindow={onOpenServerWindow}
        />
      </DesktopUpdatesProvider>,
    ),
  );
  await act(async () =>
    (document.querySelector('[data-testid="account-menu-header"]') as HTMLElement).click(),
  );
  const menus = document.querySelectorAll('[data-slot="popover-content"]');
  const items = [...menus[menus.length - 1]!.querySelectorAll("button")];
  expect(items.map((item) => item.textContent)).toEqual([
    "Demo Useraccount@rakazo.test",
    "rakazo.example.test",
    "",
  ]);
  await act(async () => items[2]!.click());
  expect(onOpenServerWindow).toHaveBeenCalledWith("https://rakazo.example.test");
  expect(onSwitchServer).not.toHaveBeenCalled();
  await act(async () => items[1]!.click());
  expect(onSwitchServer).toHaveBeenCalledWith("https://rakazo.example.test");
});

it("ends with Quit and stop bots where the desktop app offers it", async () => {
  const onQuitAndStopBots = vi.fn();
  await act(async () =>
    root.render(
      <DesktopUpdatesProvider>
        <SidebarFooter
          name="Demo User"
          initials="DU"
          open
          onOpenChange={() => {}}
          onIntegrations={() => {}}
          onSkills={() => {}}
          onArtifacts={() => {}}
          onSettings={() => {}}
          onLogOut={() => {}}
          signingOut={false}
          logOutError={null}
          onQuitAndStopBots={onQuitAndStopBots}
        />
      </DesktopUpdatesProvider>,
    ),
  );
  const items = [...document.querySelectorAll('[data-slot="popover-content"] button')];
  expect(items.slice(-2).map((item) => item.textContent)).toEqual([
    "Log out",
    "Quit and stop bots",
  ]);
  await act(async () => (items.at(-1) as HTMLElement).click());
  expect(onQuitAndStopBots).toHaveBeenCalledOnce();
});

it("restarts the guide from the account menu", async () => {
  const restart = vi.fn();
  await render(undefined, undefined, undefined, undefined, undefined, restart);
  const action = [...document.querySelectorAll("button")].find(
    ({ textContent }) => textContent === "Restart the guide",
  );
  expect(action).toBeDefined();
  await act(async () => action?.click());
  expect(restart).toHaveBeenCalledOnce();
});
