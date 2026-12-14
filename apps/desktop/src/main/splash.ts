import path from "node:path";
import { bestEffort } from "@rakazo/logging";
import type { BrowserWindow as ElectronWindow } from "electron";
import { desktopLocale } from "./i18n.js";

export const SPLASH_CONTACT_URL = "https://aikingx.com/lien-he/";

/**
 * Designed splash copy. The screen only has Vietnamese and English. A real startup failure
 * closes the splash and opens the setup window with its reason, so a long wait here only means
 * VNBot is still starting: closing it then would interrupt the first database setup.
 */
const SPLASH_COPY = {
  vi: {
    slow: "Lần mở đầu tiên có thể lâu hơn một chút.",
    starting: "VNBot vẫn đang khởi động.",
    waiting: "VNBot vẫn đang chuẩn bị. Lần mở đầu tiên có thể mất vài phút, đừng tắt ứng dụng.",
    contact: "Liên hệ",
  },
  en: {
    slow: "The first launch can take a little longer.",
    starting: "VNBot is still starting.",
    waiting:
      "VNBot is still getting ready. The first launch can take a few minutes, so keep the app open.",
    contact: "Contact",
  },
} as const;

let updateProgress: ((message: string | null) => void) | undefined;

export function setSplashProgress(message: string | null) {
  updateProgress?.(message);
}

let splashWindow: ElectronWindow | null = null;

/** The designed launch window: light, hidden until its own page is ready. */
export function splashWindowOptions(platform: NodeJS.Platform) {
  const mac = platform === "darwin";
  return {
    width: 1440,
    height: 900,
    minWidth: 360,
    minHeight: 560,
    backgroundColor: "#FFFFFF",
    show: false,
    autoHideMenuBar: true,
    frame: mac,
    titleBarStyle: mac ? ("hiddenInset" as const) : undefined,
    trafficLightPosition: mac ? { x: 16, y: 16 } : undefined,
  };
}

/** The local splash has no preload, IPC, network requests or input controls. */
export function createSplash(
  Window: typeof ElectronWindow,
  platform: NodeJS.Platform,
  directory: string,
  openExternal: (url: string) => Promise<unknown>,
) {
  const win = new Window({
    ...splashWindowOptions(platform),
    title: "VNBot",
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  });
  splashWindow = win;
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url === SPLASH_CONTACT_URL) void openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) win.show();
  });
  const locale = desktopLocale() === "en" ? "en" : "vi";
  let shown: string | null | undefined;
  updateProgress = (message) => {
    if (win.isDestroyed() || shown === message) return;
    shown = message;
    void bestEffort(
      "show desktop startup progress",
      win
        .loadFile(path.join(directory, "splash.html"), {
          query: { locale, ...SPLASH_COPY[locale], ...(message ? { progress: message } : {}) },
        })
        .catch((error) => {
          if (error.code !== "ERR_ABORTED") throw error;
        }),
    );
  };
  updateProgress(null);
  return win;
}

export function dismissSplash() {
  if (splashWindow !== null && !splashWindow.isDestroyed()) splashWindow.destroy();
  splashWindow = null;
  updateProgress = undefined;
}
