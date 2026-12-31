import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { app, session } from "electron";
import { desktopDiagnostics } from "./desktop-diagnostics.js";
import { desktop, permissionTarget } from "./desktop-state.js";
import { t } from "./i18n.js";
import { handleIpc, sentFrom } from "./ipc/ipc.js";
import { registerMacApps } from "./mac-apps/mac-apps-ipc.js";
import "./system/desktop-push-install.js";
import { createSystemSpeech } from "./system/system-speech.js";
import { NativeStackController } from "./this-computer/native-stack.js";
import { DEBIAN_DOWNLOAD_URL } from "./updates/auto-update.js";
import { installedBundleVersion } from "./updates/installed-version.js";
import { linuxUpdateMode } from "./updates/linux-update-signature.js";
import { installUpdate } from "./windows/app-menu.js";
import { isMcpOAuthServerId, mcpOAuthPartition } from "./windows/window-open.js";
export function desktopUpdates(stagingUserData: string | null) {
  const updateMode = linuxUpdateMode(process.platform, process.env.APPIMAGE);
  const updatesDisabled =
    stagingUserData !== null ||
    process.env.RAKAZO_DISABLE_AUTO_UPDATE === "1" ||
    process.env.RAKAZO_DESKTOP_SMOKE === "1";
  const manualLinuxUpdates = app.isPackaged && !updatesDisabled && updateMode === "manual";
  let manualDebianUpdate = false;
  if (manualLinuxUpdates) {
    try {
      manualDebianUpdate =
        readFileSync(path.join(process.resourcesPath, "package-type"), "utf8").trim() === "deb";
    } catch {
      // Unpacked Linux builds have no installer type marker.
    }
  }
  const updaterEnvironment = {
    // A `--dir` build has no update feed to read.
    packaged: app.isPackaged && existsSync(path.join(process.resourcesPath, "app-update.yml")),
    version: app.getVersion(),
    disabled: updatesDisabled || updateMode === "manual",
    manualDebianUpdate,
    installOnQuit: process.platform !== "win32",
    installedVersion: process.platform === "darwin" ? installedBundleVersion : undefined,
  };
  return {
    updateMode,
    updaterEnvironment,
    registerUpdates() {
      const updateState = () => {
        const state = desktop.desktopUpdater.state();
        if (!manualLinuxUpdates) return state;
        return manualDebianUpdate
          ? { ...state, debianDownload: DEBIAN_DOWNLOAD_URL }
          : {
              ...state,
              message: t("Download the latest VNBot installer for Linux from vnbot.run."),
            };
      };
      handleIpc("desktop.update.state", updateState, updateState);
      handleIpc(
        "desktop.update.check",
        () => (manualLinuxUpdates ? updateState() : desktop.desktopUpdater.check(true)),
        updateState,
      );
      handleIpc("desktop.update.download", () => desktop.desktopUpdater.download(), updateState);
      handleIpc("desktop.update.install", () => installUpdate(), updateState);
    },
  };
}
export function registerSignInBrowserCleanup() {
  // Signing an MCP server in again with another account starts from an empty
  // browser: no cookies, no cached login pages, no stored site data.
  handleIpc("desktop.mcpBrowser.clear", async (_event, serverId) => {
    const target = permissionTarget();
    if (!target || !isMcpOAuthServerId(serverId))
      throw new Error("Invalid sign-in browser request.");
    const browser = session.fromPartition(mcpOAuthPartition(target.url, serverId));
    await Promise.all([
      browser.clearStorageData(),
      browser.clearCache(),
      browser.clearAuthCache(),
      browser.clearCodeCaches({}),
    ]);
  });
}
export function registerMacServices(userDataDir: string, onChange: () => void) {
  if (process.platform === "darwin") {
    const helper = app.isPackaged
      ? path.join(process.resourcesPath, "speech", "vnbot-speech")
      : path.join(app.getAppPath(), "build", "speech", "vnbot-speech");
    const speech = createSystemSpeech(permissionTarget, (language) =>
      spawn(helper, [language], { stdio: "pipe" }),
    );
    handleIpc("desktop.speech.start", (event, language, session) =>
      speech.start(event, language, session),
    );
    handleIpc("desktop.speech.stop", (event, session) => speech.stop(event, session));
    handleIpc("desktop.speech.abort", (event, session) => speech.abort(event, session));
    registerMacApps(userDataDir, onChange);
  }
}
export function registerDesktopDiagnostics() {
  handleIpc("desktop.diagnostics", async (event, retry) => {
    const stack = desktop.localStack;
    if (retry === true && stack instanceof NativeStackController) await stack.retryWorker();
    const local = stack instanceof NativeStackController ? await stack.diagnostics() : null;
    if (!sentFrom("app", event)) return null;
    return desktopDiagnostics(local, stack.state().phase === "failed");
  });
}
