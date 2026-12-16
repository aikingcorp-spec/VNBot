import type { Session } from "electron";
import { expect, it, vi } from "vitest";
import { desktop } from "../desktop-state.js";
import { installServerHeaders } from "../setup/server-request-headers.js";
import { openPointAskWindow } from "./point-ask-window.js";

const load = vi.hoisted(() => vi.fn());
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    app: { isPackaged: true },
    BrowserWindow: class extends EventEmitter {
      webContents = Object.assign(new EventEmitter(), { id: 8, setWindowOpenHandler: vi.fn() });
      setAlwaysOnTop = vi.fn();
      setContentProtection = vi.fn();
      setVisibleOnAllWorkspaces = vi.fn();
      loadURL = load;
    },
  };
});

it("uses the saved server headers for the panel from first load until it closes", () => {
  const register = vi.fn();
  const session = { webRequest: { onBeforeSendHeaders: register } } as unknown as Session;
  const serverUrl = "https://workspace.example";
  const headers = { "X-Test-Proxy": "fixture" };
  desktop.currentSetup = { mode: "existing", serverUrl, headers };
  const close = installServerHeaders(session, desktop.currentSetup, 7);
  function request(webContentsId: number, url = serverUrl) {
    const done = vi.fn();
    register.mock.calls[0]![0]({ webContentsId, url, requestHeaders: {} }, done);
    return done.mock.calls[0]![0].requestHeaders;
  }
  load.mockImplementationOnce(async (url: string) => request(8, url));
  try {
    const panel = openPointAskWindow(serverUrl, session);
    expect(request(8, "https://elsewhere.example")).toEqual({});
    expect(request(8, "wss://workspace.example/live")).toEqual(headers);
    panel.emit("closed");
    expect(request(8)).toEqual({});
    expect(request(7)).toEqual(headers);
    return expect(load.mock.results[0]!.value).resolves.toEqual(headers);
  } finally {
    close?.();
    desktop.currentSetup = null;
  }
});
