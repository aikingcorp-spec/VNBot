// @vitest-environment ctrl-dom

import type { Bot, RakazoDesktop } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SidebarHeader } from "./sidebar-header";

vi.mock("../../../components/IconTooltip", () => ({
  IconTooltip: ({ children }: { children: ReactNode }) => children,
}));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete window.rakazoDesktop;
  vi.unstubAllGlobals();
});

const noop = () => undefined;

function renderHeader(mini = false, bots: Bot[] = []) {
  act(() =>
    root.render(
      <MemoryRouter>
        <SidebarHeader
          mini={mini}
          createMenuOpen={false}
          setCreateMenuOpen={noop}
          activityMode={false}
          toggleActivityMode={noop}
          setBotsSidebarCollapsedPref={noop}
          bots={bots}
          setMobileSidebarOpen={noop}
          setPanel={noop}
          navigate={noop}
          openNewSection={noop}
          setNewSpaceOpen={noop}
          openAgentImport={noop}
          setCreateBotOpen={noop}
        />
      </MemoryRouter>,
    ),
  );
  return host.firstElementChild!;
}

it.each([
  ["in a browser", undefined],
  ["with a native Windows frame", { platform: "win32", nativeWindowFrame: true } as RakazoDesktop],
] as const)("uses the compact header %s", (_surface, desktop) => {
  window.rakazoDesktop = desktop;
  const header = renderHeader();
  const leadingActions = header.firstElementChild!;
  expect(leadingActions.children).toHaveLength(2);
  expect(leadingActions.lastElementChild?.getAttribute("href")).toBe("/app");
  expect(leadingActions.firstElementChild?.getAttribute("aria-label")).toBe("Minimize bots");

  const miniHeader = renderHeader(true);
  expect(miniHeader.classList).toContain("pt-0.5");
  expect(miniHeader.classList).not.toContain("pt-5");
});

it("clears the macOS traffic lights with the rail disabled", () => {
  window.rakazoDesktop = { platform: "darwin" } as RakazoDesktop;
  const header = renderHeader();
  const spacer = header.querySelector<HTMLDivElement>('div.app-drag[aria-hidden="true"]');
  expect(spacer?.style.width).toBe("72px");

  expect(renderHeader(true).classList).toContain("pt-5");
});

it("shows frameless Linux controls with the rail disabled", () => {
  window.rakazoDesktop = { platform: "linux" } as RakazoDesktop;
  const header = renderHeader();
  const chrome = header.querySelector("div.app-drag");
  const buttons = [...(chrome?.querySelectorAll("button") ?? [])];
  expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
    "Close",
    "Minimize",
    "Fullscreen",
  ]);

  expect(renderHeader(true).classList).toContain("pt-5");
});

it("counts the chats that wait on the person, and nothing else", () => {
  const chat = (status: string, extra = {}) => ({ status, unread: false, ...extra }) as Bot;
  const later = new Date(Date.now() + 60_000).toISOString();
  renderHeader(false, [
    chat("waiting_input"),
    chat("waiting_takeover"),
    chat("failed", { unread: true }),
    chat("failed"),
    chat("running", { unread: true }),
    chat("completed", { unread: true }),
    chat("waiting_input", { snoozedUntil: later }),
  ]);
  const bell = host.querySelector('[aria-label="Activity"]');
  expect(bell?.querySelector('[data-testid="activity-attention"]')?.textContent).toBe("3");
  expect(bell?.getAttribute("aria-description")).toBe("3 need attention");
  renderHeader(false, [chat("completed")]);
  expect(host.querySelector('[data-testid="activity-attention"]')).toBeNull();
});
