import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appWindowTargets, desktop, pointAskWindow } from "../desktop-state.js";

const mocks = vi.hoisted(() => {
  const point = {
    state: vi.fn(),
    phase: null as "picking" | "composing" | "panel" | null,
    activate: vi.fn(async () => {}),
    close: vi.fn(),
    reconcile: vi.fn(),
    invalidate: vi.fn(),
    setBots: vi.fn(),
    shareWindow: vi.fn(),
    highlight: vi.fn(),
    layout: vi.fn(),
    sent: vi.fn(),
    panelBlurred: vi.fn(),
    panelClosed: vi.fn(),
    knows: vi.fn(),
    liveApp: vi.fn(() => "Notes"),
    liveAlternate: vi.fn(),
    sendState: vi.fn(),
    displaysChanged: vi.fn(),
    pointer: vi.fn(),
    region: vi.fn(),
    key: vi.fn(),
  };
  return {
    point,
    handlers: new Map<string, (...args: unknown[]) => unknown>(),
    pointAsk: undefined as
      | {
          activate: () => void;
          startLive?: () => void;
          liveShortcut: () => boolean;
        }
      | undefined,
  };
});

vi.mock("electron", () => ({
  app: {
    commandLine: { appendSwitch: vi.fn() },
    getPath: vi.fn(() => "/tmp/opencode/point-ask-test"),
    once: vi.fn(),
  },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
  desktopCapturer: { getSources: vi.fn() },
  dialog: { showMessageBox: vi.fn() },
  globalShortcut: {
    register: vi.fn(() => true),
    unregister: vi.fn(),
    isRegistered: vi.fn(() => false),
  },
  nativeImage: { createFromPath: vi.fn(), createFromBuffer: vi.fn() },
  powerMonitor: { on: vi.fn(), getSystemIdleState: vi.fn(() => "active") },
  screen: {
    on: vi.fn(),
    getAllDisplays: vi.fn(() => []),
    getCursorScreenPoint: vi.fn(),
    getDisplayMatching: vi.fn(),
  },
  systemPreferences: { getAnimationSettings: vi.fn(() => ({ prefersReducedMotion: false })) },
}));
vi.mock("../i18n.js", () => ({ t: vi.fn((key: string) => key) }));
vi.mock("../ipc/ipc.js", () => ({
  handleIpc: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
    mocks.handlers.set(channel, handler);
  }),
  sentFrom: vi.fn(() => true),
}));
vi.mock("../system/tray-quick-ask.js", () => ({
  desktopBot: vi.fn(),
  registerDesktopTrayQuickAsk: vi.fn(
    (_reopen: unknown, { pointAsk }: { pointAsk: typeof mocks.pointAsk }) => {
      mocks.pointAsk = pointAsk;
      return { refreshMenu: vi.fn(), startTray: vi.fn() };
    },
  ),
}));
vi.mock("../setup/setup-store.js", () => ({
  readPrivateFile: vi.fn(async () => null),
  writePrivateFile: vi.fn(async () => {}),
}));
vi.mock("../windows/deep-link.js", () => ({ navigateWindowToDeepLink: vi.fn() }));
vi.mock("../windows/second-instance.js", () => ({ revealSecondInstanceWindow: vi.fn() }));
vi.mock("./local-speech.js", () => ({ transcribeLive: vi.fn() }));
vi.mock("./point-ask-window.js", () => ({ openPointAskWindow: vi.fn() }));
vi.mock("./point-backend.js", () => ({ createPointBackend: vi.fn(() => ({})) }));
vi.mock("./point-controller.js", () => ({
  createPointController: vi.fn(() => mocks.point),
}));
vi.mock("./point-overlays.js", () => ({
  createPointOverlays: vi.fn(() => ({ displayOf: vi.fn(), dispose: vi.fn() })),
}));
vi.mock("./point-permission.js", () => ({
  closePointPermission: vi.fn(),
  dragPointApp: vi.fn(),
  openPointPermission: vi.fn(),
}));
vi.mock("./point-trigger.js", () => ({ startPointTrigger: vi.fn() }));

import { registerTrayAndPointAsk } from "./point-ask.js";

const permissions = {
  isTrustedAccessibilityClient: vi.fn(() => true),
  getMediaAccessStatus: vi.fn(() => "granted"),
  requestScreenCapture: vi.fn(async () => []),
};

function fakeWindow(url: string) {
  return {
    isDestroyed: () => false,
    webContents: {
      send: vi.fn(),
      mainFrame: { url: `${url}/app` },
    },
  } as unknown as BrowserWindow;
}

function register(platform: NodeJS.Platform, url: string) {
  vi.spyOn(process, "platform", "get").mockReturnValue(platform);
  const main = fakeWindow(url);
  const panel = fakeWindow(url);
  desktop.mainWindow = main;
  desktop.currentTargetUrl = url;
  appWindowTargets.set(main, url);
  appWindowTargets.set(panel, url);
  pointAskWindow.current = panel;
  registerTrayAndPointAsk(vi.fn(), permissions);
  return { main, panel };
}

async function settings() {
  const handler = mocks.handlers.get("desktop.pointAskSettings.get");
  expect(handler).toBeDefined();
  return await handler!({});
}

beforeEach(() => {
  mocks.handlers.clear();
  mocks.pointAsk = undefined;
  mocks.point.state.mockReturnValue(null);
  mocks.point.phase = null;
  mocks.point.activate.mockClear();
});

afterEach(() => {
  desktop.mainWindow = null;
  desktop.currentTargetUrl = null;
  desktop.currentSetup = null;
  desktop.userDevices = undefined;
  desktop.quitting = false;
  pointAskWindow.current = null;
});

describe("Live availability", () => {
  it("offers Live on a hosted server with a paired, allowed computer", async () => {
    const hosted = "https://app.vnbot.run";
    desktop.currentSetup = { mode: "existing", serverUrl: hosted };
    desktop.userDevices = {
      state: vi.fn((origin: string) =>
        origin === hosted ? { deviceId: "device-1", allowed: true } : null,
      ),
    } as never;
    mocks.point.state.mockReturnValue({
      session: 1,
      phase: "composing",
      botId: "bot-1",
      sources: [{ key: "pick", source: { app: "Notes", role: "text", label: "Title" } }],
    });
    register("darwin", hosted);

    const saved = await settings();
    expect(saved).toMatchObject({ liveAvailable: true });
    const stateHandler = mocks.handlers.get("desktop.pointAsk.state");
    expect(stateHandler?.({})).toMatchObject({ liveDeviceId: "device-1" });
    expect(mocks.pointAsk?.startLive).toBeTypeOf("function");
    mocks.pointAsk?.startLive?.();
    expect(mocks.point.activate).toHaveBeenCalledWith(false, "pick");
  });

  it("opens computer settings when the server has no paired computer", () => {
    const server = "https://team.example.test";
    desktop.currentSetup = { mode: "existing", serverUrl: server };
    desktop.userDevices = {
      state: vi.fn(() => ({ deviceId: null, allowed: false })),
    } as never;
    const { main } = register("darwin", server);

    mocks.pointAsk?.startLive?.();
    expect(main.webContents.send).toHaveBeenCalledWith("desktop.settings.computer");
    expect(mocks.point.activate).not.toHaveBeenCalled();
  });

  it("opens the setting that keeps Live from starting", async () => {
    const { main } = register("win32", "https://team.example.test");
    const open = mocks.handlers.get("desktop.pointAsk.openSettings") as unknown as (
      event: unknown,
      section: unknown,
    ) => void;
    open({}, "elsewhere");
    expect(main.webContents.send).not.toHaveBeenCalled();
    open({}, "voice");
    expect(mocks.point.close).toHaveBeenCalledWith("closed");
    expect(main.webContents.send).toHaveBeenCalledWith("desktop.settings.voice");
    open({}, "computer");
    expect(main.webContents.send).toHaveBeenLastCalledWith("desktop.settings.computer");
  });

  it("only offers Live on Mac and Windows", async () => {
    const server = "https://team.example.test";
    desktop.currentSetup = { mode: "existing", serverUrl: server };
    register("linux", server);

    expect(await settings()).toMatchObject({ liveAvailable: false });
    expect(mocks.pointAsk?.startLive).toBeUndefined();
  });
});
