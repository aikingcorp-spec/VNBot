// @vitest-environment ctrl-dom

import type { RakazoDesktopPointAsk, RakazoDesktopPointSource } from "@rakazo/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { speaker } from "../../../lib/calls/tts";
import { pendingVoiceConsent, promptDataConsent } from "../../../lib/calls/voice-consent";
import { PointAskLayout } from "./point-ask-layout";
import type { PointAsk } from "./use-point-ask";

const startLive = vi.hoisted(() =>
  vi.fn((_host: { screen: { selection: string } }) => ({ close: vi.fn() })),
);
vi.mock("../../../lib/calls/live-voice-client", () => ({ startLiveVoiceSession: startLive }));

it.each(["composing", "panel"] as const)(
  "leaves what was picked to the chip on screen while %s",
  async (phase) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    const navigate = vi.fn();
    const pointAsk = {
      bridge: { layout: vi.fn(async () => {}) } as unknown as RakazoDesktopPointAsk,
      state: {
        session: 2,
        phase,
        botId: "bot-1",
        sources: [
          { key: "pick-1", source: { app: "Chromium", role: "text", label: "Search mail" } },
          {
            key: "pick-2",
            source: { app: "Maps", role: "region", label: "Region of Maps" },
            crop: "data:image/png;base64,crop",
          },
        ],
      },
      bots: [{ id: "bot-1", name: "Bot", color: "#123456" }],
      active: undefined,
      navigate,
      icons: new Map(),
      since: null,
      sending: false,
    } as unknown as PointAsk;
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    try {
      await act(async () =>
        root.render(
          <PointAskLayout pointAsk={pointAsk} transcript={null} composer={<textarea />} />,
        ),
      );
      if (phase === "composing") expect(navigate).toHaveBeenCalledWith("/app/bot-1");
      else expect(navigate).not.toHaveBeenCalled();
      expect(host.querySelector("textarea")).not.toBeNull();
      expect(host.textContent).not.toContain("Search mail");
      expect(host.querySelector("img")).toBeNull();
      expect(host.querySelector(".glass")).toBeNull();
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  },
);

it.each(["text", "region"] as const)(
  "keeps focus and requires window consent for a recognized %s selection",
  async (role) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const active = { id: "bot", name: "Bot" };
    const shareWindow = vi.fn(async () => "grant");
    const pointAsk = {
      bridge: { layout: vi.fn(async () => {}), shareWindow },
      state: {
        session: 2,
        phase: "composing",
        botId: active.id,
        liveDeviceId: "device",
        liveApp: "notes",
        sources: [{ key: "pick", source: { app: "Notes", role, label: "Title" } }],
      },
      active,
      bots: [active],
      navigate: vi.fn(),
    } as unknown as PointAsk;
    const show = (live: boolean, pointCredentialId?: string) =>
      act(async () =>
        root.render(
          <PointAskLayout
            pointAsk={{
              ...pointAsk,
              liveBlock: live || pointCredentialId ? undefined : "notLive",
              pointCredentialId,
            }}
            transcript={null}
            composer={<textarea name="chat-message" />}
          />,
        ),
      );
    try {
      await show(false);
      const unavailable = host.querySelector("button")!;
      expect(unavailable?.textContent).toContain("Live");
      expect(unavailable.querySelector("svg")).toBeTruthy();
      await act(async () => unavailable.click());
      expect(host.querySelector("[role=status]")?.textContent).toMatch(/voice/i);
      await act(async () => unavailable.click());
      const state = pointAsk.state;
      const noDevice = { ...state, liveDeviceId: undefined };
      for (const [preview, reason] of [
        [noDevice, /device/i],
        [
          {
            ...state,
            liveApp: undefined,
            sources: [{ key: "r", source: { app: "Notes", role: "region", label: "Area" } }],
          },
          /region/i,
        ],
      ] as const) {
        await act(async () =>
          root.render(
            <PointAskLayout
              pointAsk={{
                ...pointAsk,
                state: { ...preview, sources: [...preview.sources] },
              }}
              transcript={null}
              composer={<textarea name="chat-message" />}
            />,
          ),
        );
        const button = host.querySelector("button")!;
        expect(button.textContent).toContain("Live");
        await act(async () => button.click());
        expect(host.querySelector("[role=status]")?.textContent).toMatch(reason);
        await act(async () => button.click());
      }
      expect(shareWindow).not.toHaveBeenCalled();
      expect(startLive).not.toHaveBeenCalled();
      const input = host.querySelector("textarea")!;
      input.focus();
      input.value = "unsent draft";
      await show(false, "account");
      expect(host.querySelectorAll("button")).toHaveLength(1);
      expect(host.querySelector("[role=status]")).toBeNull();
      const accountLabel = host.querySelector("button")?.textContent;
      expect(document.activeElement).toBe(input);
      const clickLive = () =>
        act(async () => {
          host.querySelector("button")!.click();
          await vi.dynamicImportSettled();
        });
      await clickLive();
      expect(shareWindow).toHaveBeenCalledWith(2, true);
      expect(startLive).toHaveBeenCalledWith(
        expect.objectContaining({
          account: expect.objectContaining({ credentialId: "account" }),
          screen: expect.objectContaining({
            liveGrant: "grant",
            deviceId: "device",
            selection: "Title",
          }),
        }),
      );
      await show(true);
      expect(shareWindow).toHaveBeenCalledWith(2, false);
      await show(true, "account");
      expect(host.querySelectorAll("button")).toHaveLength(1);
      expect(host.querySelector("button")?.textContent).toBe(accountLabel);
      await show(true);
      expect(host.querySelectorAll("button")).toHaveLength(1);
      expect(host.querySelector("button")?.textContent).toBe(accountLabel);
      expect(document.activeElement).toBe(input);
      await clickLive();
      expect(startLive).toHaveBeenLastCalledWith(
        expect.objectContaining({ account: undefined, botId: "bot" }),
      );
      await show(false);
      expect(host.querySelector("textarea")?.value).toBe("unsent draft");
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  },
);

it("distinguishes images with the same label in Live screen requests", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const active = { id: "bot", name: "Bot" };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    for (const x of [10, 40]) {
      const pick: RakazoDesktopPointSource = {
        key: String(x),
        source: { app: "Gallery", role: "image", label: "Pin" },
        windowPercent: { x, y: 10, width: 12, height: 20 },
      };
      const pointAsk = {
        bridge: { layout: vi.fn(), shareWindow: async () => "grant" },
        state: {
          session: x,
          phase: "composing",
          botId: active.id,
          liveDeviceId: "device",
          liveApp: "gallery",
          sources: [pick],
        },
        active,
        bots: [active],
        navigate: vi.fn(),
      } as unknown as PointAsk;
      await act(async () =>
        root.render(<PointAskLayout pointAsk={pointAsk} transcript={null} composer={null} />),
      );
      await act(async () => {
        host.querySelector("button")!.click();
        await vi.dynamicImportSettled();
      });
    }
    const screens = startLive.mock.calls.map(([host]) => host.screen);
    expect(screens).toHaveLength(2);
    expect(screens[0]).not.toEqual(screens[1]);
    expect(screens.map((screen) => screen.selection)).toEqual([
      "Pin (window bounds: left 10%, top 10%, width 12%, height 20%)",
      "Pin (window bounds: left 40%, top 10%, width 12%, height 20%)",
    ]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("types what the user typed over the picker once the composer can take it", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const insert = vi.fn(() => !host.querySelector("textarea")?.disabled);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  Object.defineProperty(document, "execCommand", { value: insert, configurable: true });
  const pointAsk = (typed: string, session = 3) =>
    ({
      bridge: { layout: vi.fn(async () => {}) } as unknown as RakazoDesktopPointAsk,
      state: { session, phase: "composing", botId: null, sources: [], typed },
      bots: [{ id: "bot-1", name: "Bot", color: "#123456" }],
      active: undefined,
      navigate: vi.fn(),
      icons: new Map(),
      since: null,
      sending: false,
    }) as unknown as PointAsk;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const show = (typed: string, session?: number, disabled = false) =>
    act(async () =>
      root.render(
        <PointAskLayout
          pointAsk={pointAsk(typed, session)}
          transcript={null}
          composer={<textarea name="chat-message" disabled={disabled} />}
        />,
      ),
    );
  try {
    await show("w", 3, true);
    await show("w");
    await show("wh");
    await show("wh");
    await show("x", 4);
    const landed = insert.mock.calls.filter((_call, index) => insert.mock.results[index]?.value);
    expect(landed.map((call) => (call as unknown[])[2])).toEqual(["w", "h", "x"]);
    expect(document.activeElement?.getAttribute("name")).toBe("chat-message");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("waits for desktop launch state before showing chat requirements", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const pointAsk = {
    bridge: {},
    state: { session: 0, phase: "picking", botId: null, sources: [] },
    bots: [],
  } as unknown as PointAsk;
  try {
    await act(async () =>
      root.render(<PointAskLayout pointAsk={pointAsk} transcript={null} composer={null} />),
    );
    expect(host.childElementCount).toBe(0);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("says why Live cannot start from the menu and opens the setting that fixes it", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  startLive.mockClear();
  const openSettings = vi.fn(async () => {});
  const recheckLive = vi.fn();
  const host = document.createElement("div");
  const root = createRoot(host);
  const show = async (
    liveBlock: PointAsk["liveBlock"],
    options: { device?: boolean; space?: boolean; bridge?: object } = {},
  ) => {
    const pointAsk = {
      bridge: options.bridge ?? { layout: vi.fn(async () => {}), openSettings },
      state: {
        session: 5,
        phase: "composing",
        startLive: true,
        botId: null,
        sources: [],
        liveDeviceId: options.device === false ? undefined : "device",
      },
      bots: [],
      owner: "owner",
      navigate: vi.fn(),
      liveBlock,
      liveSpaceVoice: options.space ?? false,
      recheckLive,
    } as unknown as PointAsk;
    await act(async () =>
      root.render(<PointAskLayout pointAsk={pointAsk} transcript={null} composer={null} />),
    );
    return {
      text: host.textContent ?? "",
      fix: host.querySelector<HTMLButtonElement>("button:not([aria-label])"),
    };
  };
  try {
    const checking = await show("checking");
    expect(checking.text).toMatch(/checking/i);
    expect(checking.fix).toBeNull();

    const reasons = new Set<string>();
    for (const block of [
      "noProvider",
      "noVoice",
      "notLive",
      "callModel",
      "serverSetup",
      "allowance",
    ] as const) {
      const { text, fix } = await show(block);
      reasons.add(text);
      openSettings.mockClear();
      fix!.click();
      expect(openSettings).toHaveBeenCalledWith("voice");
    }
    expect(reasons.size).toBe(6);
    expect((await show("notLive", { space: true })).text).toMatch(/this space/i);

    (await show("unreachable")).fix!.click();
    expect(recheckLive).toHaveBeenCalledOnce();
    (await show(undefined, { device: false })).fix!.click();
    expect(openSettings).toHaveBeenLastCalledWith("computer");
    // Desktop apps from before this method still explain, without a button that does nothing.
    expect((await show("notLive", { bridge: { layout: vi.fn() } })).fix).toBeNull();
    expect(startLive).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("grows for the audio sharing question and stops reading when the window closes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private report: () => void) {}
      observe() {
        this.report();
      }
      disconnect() {}
    },
  );
  const layout = vi.fn(async () => {});
  const stop = vi.spyOn(speaker, "stop");
  const visibility = vi.spyOn(document, "visibilityState", "get");
  const pointAsk = {
    bridge: { layout },
    state: { session: 6, phase: "composing", botId: "bot", sources: [] },
    active: { id: "bot", name: "Bot" },
    bots: [{ id: "bot", name: "Bot" }],
    navigate: vi.fn(),
  } as unknown as PointAsk;
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(<PointAskLayout pointAsk={pointAsk} transcript={null} composer={null} />),
    );
    expect(layout).toHaveBeenLastCalledWith(0);
    let asked!: Promise<boolean>;
    await act(async () => {
      asked = promptDataConsent({ name: "Voice", use: "voice" } as never);
    });
    expect(layout).toHaveBeenLastCalledWith(400);
    await act(async () => pendingVoiceConsent()!.finish(true));
    expect(await asked).toBe(true);
    expect(layout).toHaveBeenLastCalledWith(0);
    expect(stop).not.toHaveBeenCalled();
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(stop).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    stop.mockRestore();
    visibility.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("starts Live from the menu only once the voice choice has been read again", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const request = vi.fn(() => new Promise<Response>(() => {}));
  vi.stubGlobal("fetch", request);
  const root = createRoot(document.createElement("div"));
  const show = (liveConfirming: boolean, pointCredentialId?: string) =>
    act(async () => {
      const pointAsk = {
        bridge: { layout: vi.fn(async () => {}), shareWindow: vi.fn() },
        state: {
          session: 6,
          phase: "composing",
          startLive: true,
          botId: null,
          sources: [],
          liveDeviceId: "device",
        },
        bots: [],
        owner: "owner",
        navigate: vi.fn(),
        liveConfirming,
        pointCredentialId,
      } as unknown as PointAsk;
      root.render(<PointAskLayout pointAsk={pointAsk} transcript={null} composer={null} />);
      await vi.dynamicImportSettled();
    });
  try {
    await show(true);
    expect(request).not.toHaveBeenCalled();
    await show(false);
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
    await show(true);
    await show(false);
    expect(request).toHaveBeenCalledOnce();
    // Another voice replaces the live view; it waits for the person instead of starting again.
    await show(false, "account");
    expect(request).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
