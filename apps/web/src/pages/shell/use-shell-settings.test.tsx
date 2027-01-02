// @vitest-environment ctrl-dom

import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ShellOverlay } from "./shell-overlay-url";
import { useShellSettings } from "./use-shell-settings";

let root: Root;
let settings: ReturnType<typeof useShellSettings>;
const setOverlay = vi.fn<(overlay: ShellOverlay) => void>();

function Probe({ overrides, overlay = null }: { overrides: string[]; overlay?: ShellOverlay }) {
  settings = useShellSettings({
    spaceOverrides: () => Promise.resolve(overrides),
    overlay,
    setOverlay,
    searchParams: new URLSearchParams(),
    setSearchParams: vi.fn(),
    spaces: [],
    currentSpaceId: "space-1",
    rosterRefreshed: true,
    refreshActiveThread: () => Promise.resolve(),
  });
  return null;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement("div"));
  setOverlay.mockClear();
});

afterEach(() => act(() => root.unmount()));

it("keeps one openApprovalSettings across renders and still reads the latest state", async () => {
  await act(() => root.render(<Probe overrides={[]} />));
  const first = settings.openApprovalSettings;
  await act(() => root.render(<Probe overrides={["confirmations"]} />));
  expect(settings.openApprovalSettings).toBe(first);

  await act(async () => first());
  expect(setOverlay).toHaveBeenCalledWith({
    kind: "settings",
    section: "space",
    spaceId: "space-1",
  });
});

it.each([
  [[], { section: "voice", spaceId: null }],
  [["voice"], { section: "space", spaceId: "space-1" }],
])(
  "opens the voice settings that apply when the desktop asks, with overrides %j",
  async (overrides, target) => {
    let open = () => {};
    vi.stubGlobal("rakazoDesktop", {
      settings: {
        onOpen: () => () => {},
        onVoice: (listener: () => void) => {
          open = listener;
          return () => {};
        },
      },
    });
    try {
      await act(() => root.render(<Probe overrides={overrides} />));
      await act(async () => open());
      expect(setOverlay).toHaveBeenCalledWith({ kind: "settings", ...target });
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

it.each([
  [{ kind: "settings", section: "general", spaceId: null } as ShellOverlay, 1],
  [null, 0],
])("closes Settings when Quick Ask wants the chat, with %j open", async (overlay, closed) => {
  let leave = () => {};
  vi.stubGlobal("rakazoDesktop", {
    settings: {
      onOpen: () => () => {},
      onLeave: (listener: () => void) => {
        leave = listener;
        return () => {};
      },
    },
  });
  try {
    await act(() => root.render(<Probe overrides={[]} overlay={overlay} />));
    await act(async () => leave());
    expect(setOverlay.mock.calls).toEqual(Array.from({ length: closed }, () => [null]));
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps a settings link missing from cache until the roster refreshes", async () => {
  const space = (id: string) => ({
    id,
    name: id,
    inboxOrganization: { id, name: id },
    isDefault: false,
    hasContent: false,
    bots: [],
    groups: [],
    botSections: [],
    externalConversations: [],
  });
  const home = space("home");
  const work = space("work");
  function LinkedSettings({ refreshed }: { refreshed: boolean }) {
    settings = useShellSettings({
      spaceOverrides: async () => [],
      overlay: { kind: "settings", section: "general", spaceId: work.id },
      setOverlay,
      searchParams: new URLSearchParams(),
      setSearchParams: vi.fn(),
      spaces: refreshed ? [home, work] : [home],
      currentSpaceId: home.id,
      rosterRefreshed: refreshed,
      refreshActiveThread: async () => undefined,
    });
    return null;
  }

  await act(() => root.render(<LinkedSettings refreshed={false} />));
  expect(settings.settingsSpace).toBeNull();
  expect(setOverlay).not.toHaveBeenCalled();
  await act(() => root.render(<LinkedSettings refreshed />));
  expect(settings.settingsSpace).toBe(work);
  expect(setOverlay).not.toHaveBeenCalled();
});
