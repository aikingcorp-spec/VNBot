import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { HostScreen } from "@rakazo/adapters/host-screen";
import { startUserDeviceClient } from "@rakazo/adapters/user-device-client";
import { parseNativeIssuerPin } from "@rakazo/auth/identity-exchange-config";
import type { DesktopLocalStackState, DesktopSetup } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging";
import type { Session } from "electron";
import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  Notification,
  nativeImage,
  net,
  powerMonitor,
  session,
  shell,
  systemPreferences,
} from "electron";
import { registerBrowserSignIns } from "./auth/browser-sign-ins.js";
import { chooseLinuxKeyring, deviceTokenCipher } from "./auth/device-token-cipher.js";
import { associatedPasskeyRpIds } from "./auth/passkeys.js";
import { desktopDiagnostics, noteDiagnosticError } from "./desktop-diagnostics.js";
import { appWindowTargets, desktop, permissionTarget, pointAskWindow } from "./desktop-state.js";
import { deviceName, remoteComputerRoot } from "./devices/user-device.js";
import { confirmBrowserEgress, registerUserDeviceIpc } from "./devices/user-device-ipc.js";
import { createWindowDevices } from "./devices/window-devices.js";
import { classifyNetworkFailure } from "./diagnostic-report.js";
import {
  firstRunResponse,
  localSignInRequest,
  proveCentralMailbox,
  sendFirstRunCode,
} from "./first-run-email.js";
import { openFirstRunLocalStack } from "./first-run-open.js";
import {
  createLocaleHandler,
  desktopLocale,
  errorDetail,
  startDesktopLocale,
  t,
  withDetail,
} from "./i18n.js";
import { handleIpc, sentFrom } from "./ipc/ipc.js";
import { CURRENT_NATIVE_DIRECTORY } from "./native-postgres-layout.js";
import { ensureSmokeUserData, runNativeSmoke, smokeLog } from "./native-smoke.js";
import { registerPageApps } from "./page-apps/page-apps-ipc.js";
import { registerTrayAndPointAsk } from "./point-ask/point-ask.js";
import { liveWindowFrames } from "./point-ask/point-backend.js";
import { liveWindowTarget } from "./point-ask/point-controller.js";
import { stagingUserDataDir } from "./public-distribution.js";
import { probeManagedStack, probeServer } from "./server-probe.js";
import { installServerHeaders } from "./setup/server-request-headers.js";
import {
  DEFAULT_LOCAL_WEB_URL,
  managedLocalOpenUrl,
  probeFailureMessage,
} from "./setup/setup-config.js";
import {
  readSavedSetup,
  readUiLocale,
  savedStartupTarget,
  writeSetup,
  writeUiLocale,
} from "./setup/setup-store.js";
import {
  destroySetupWindow,
  isSetupSaveInProgress,
  leftBehindStopSettled,
  registerSetupIpc,
  serverWindowClosed,
  showSetupWindow,
} from "./setup/setup-window.js";
import { createSplash, setSplashProgress } from "./splash.js";
import { createClipboardHandler } from "./system/clipboard.js";
import {
  configureDesktopMonitoring,
  desktopReportsErrors,
  disableDesktopMonitoring,
  installDesktopEarlyErrorReporting,
  refreshDesktopMonitoringUser,
  reportDesktopError,
} from "./system/monitoring.js";
import { createSystemSpeech } from "./system/system-speech.js";
import { focusDesktopComposer } from "./system/tray-quick-ask.js";
import { installAntigravity, loginAntigravity } from "./this-computer/antigravity.js";
import {
  confirmRemoteComputerAccess,
  createComputerAccessHandler,
  isManagedComputerRequest,
} from "./this-computer/computer-access.js";
import {
  createComputerPermissionSetup,
  waitForComputerSetupReturn,
} from "./this-computer/computer-permissions.js";
import { launchDockerApp, runDocker } from "./this-computer/docker-cli.js";
import { prepareHostComputer } from "./this-computer/host-computer.js";
import type { ScreenPermissionApi } from "./this-computer/host-screen.js";
import { desktopScreenFactory } from "./this-computer/host-screen.js";
import {
  createLocalComputerChoice,
  saveLocalComputerHost,
} from "./this-computer/local-settings.js";
import { prepareLocalSignup } from "./this-computer/local-signup.js";
import {
  LocalStackController,
  readStackToken,
  readStackWebUrl,
  resolveImageTag,
  stackDir,
  stackResourceDir,
} from "./this-computer/local-stack.js";
import {
  NativeStackController,
  nativeBundleDirectory,
  selectDesktopStack,
} from "./this-computer/native-stack.js";
import { registerPhoneAccessIpc } from "./this-computer/phone-access.js";
import { stackAddressVerifier } from "./this-computer/stack-identity-request.js";
import {
  StackStopMenuAvailability,
  stopStackLeftBehind,
} from "./this-computer/stop-local-stack.js";
import type { ElectronAutoUpdater } from "./updates/auto-update.js";
import { DEBIAN_DOWNLOAD_URL, DesktopUpdateController } from "./updates/auto-update.js";
import { installedBundleVersion } from "./updates/installed-version.js";
import { linuxUpdateMode, verifyDownloadedLinuxUpdate } from "./updates/linux-update-signature.js";
import { quitWithLastWindow } from "./windows/app-lifetime.js";
import {
  applicationMenuInstaller,
  confirmUpdateRestart,
  followUpdateState,
  installUpdate,
} from "./windows/app-menu.js";
import type { OpenMode } from "./windows/app-opener.js";
import { createAppOpener } from "./windows/app-opener.js";
import {
  abandonAppAppearance,
  commitAppAppearance,
  createWindow,
  installBundledRenderer,
  markOnce,
  pendingAppAppearanceSave,
  probeDocument,
  remoteServerOrigin,
  resolveSessionForTarget,
  ServerUnavailable,
  sessionLoading,
  startAppAppearance,
  startAppIcon,
} from "./windows/app-window.js";
import { DEEP_LINK_SCHEME } from "./windows/deep-link.js";
import { registerMenuIpc } from "./windows/menu-ipc.js";
import { registerDeepLinkHandlers, revealSecondInstanceWindow } from "./windows/second-instance.js";
import { openClosedPageServer } from "./windows/server-switch.js";
import {
  commitServerWindow,
  installPermissions,
  managedWindowOpen,
  openServerUrls,
  restoreServerWindow,
  selectServerWindow,
} from "./windows/server-windows.js";
import { registerWindowControls } from "./windows/window-controls.js";
import { isMcpOAuthServerId, mcpOAuthPartition } from "./windows/window-open.js";

process.setSourceMapsEnabled(true);
installDesktopEarlyErrorReporting();
ensureSmokeUserData(process.env);
smokeLog("RAKAZO_DESKTOP_SMOKE stage=main");
const PERFORMANCE_USER_DATA = process.env.RAKAZO_PERFORMANCE_USER_DATA;
/** Test hook: where the app-managed stack answers. Mode `new` still requires loopback. */
const LOCAL_WEB_URL = process.env.RAKAZO_LOCAL_WEB_URL?.trim() || DEFAULT_LOCAL_WEB_URL;
let monitoringSession: Session | undefined;
let monitoringTargetUrl: string | undefined;
let stopMonitoringSession: (() => void) | undefined;
const appOpener = createAppOpener(openAppOnce);
const reportsErrors = desktopReportsErrors(app.isPackaged);
// Keep explicit property access for the esbuild distribution defines.
const stagingUserData = stagingUserDataDir(
  {
    RAKAZO_IDENTITY_PIN: process.env.RAKAZO_IDENTITY_PIN,
    RAKAZO_CLOUD_URL: process.env.RAKAZO_CLOUD_URL,
  },
  app.getPath("appData"),
  path.join,
);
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
  installedVersion: process.platform === "darwin" ? installedBundleVersion : undefined,
};
let hostScreen: HostScreen | undefined;
markOnce("rk:main:module-evaluated");
chooseLinuxKeyring();
if (PERFORMANCE_USER_DATA) {
  app.setPath("userData", PERFORMANCE_USER_DATA);
  app.setPath("sessionData", path.join(PERFORMANCE_USER_DATA, "session"));
} else if (stagingUserData !== null) {
  app.setPath("userData", stagingUserData);
  app.setPath("sessionData", path.join(stagingUserData, "session"));
}
app.once("will-finish-launching", () => markOnce("rk:main:will-finish-launching"));
app.once("ready", () => markOnce("rk:main:ready"));
// Includes fresh partitions and popup-created sessions, before they load remote content.
app.on("session-created", installPermissions);
const passkeyRpIds = associatedPasskeyRpIds({
  platform: process.platform,
  packaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
  exists: existsSync,
});
// Routes WebAuthn to the system passkey sheet (iCloud Keychain and other providers).
if (passkeyRpIds.length > 0) app.configureWebAuthn({ platformPasskeys: true });
async function managedStackToken() {
  return desktop.localStack instanceof NativeStackController
    ? desktop.localStack.stackToken()
    : readStackToken(stackDir(app.getPath("userData")));
}
async function saveHostChoice(computerHost: "docker" | "this-mac") {
  const origin = new URL(desktop.localStack.webUrl()).origin;
  const token = await managedStackToken();
  if (!token || !(await desktop.localStack.matchesDesiredStack({ forComputerAccess: true })))
    throw new Error(t("Local server is unavailable"));
  await saveLocalComputerHost({ origin, token }, computerHost, (input, init) =>
    net.fetch(input instanceof URL ? input.href : input, {
      ...init,
      bypassCustomProtocolHandlers: true,
    }),
  );
}
const localComputerChoice = createLocalComputerChoice({
  save: saveHostChoice,
  revoke: () => desktop.hostComputer?.revoke(),
  settled: () => installApplicationMenu(),
});
const persistHostChoice = localComputerChoice.persist;
const revokeLocalComputerAccess = localComputerChoice.revoke;
const installApplicationMenu = applicationMenuInstaller({
  activatePointAsk: () => deepLinks?.activatePointAsk(),
  revokeLocalComputerAccess,
  updaterEnvironment,
});
function activateDesktopMonitoring(url: string | undefined, targetSession?: Session) {
  if (monitoringTargetUrl === url && monitoringSession === targetSession) return;
  stopMonitoringSession?.();
  stopMonitoringSession = undefined;
  monitoringTargetUrl = url;
  monitoringSession = targetSession;
  if (!url || !targetSession) {
    disableDesktopMonitoring();
    return;
  }
  const fetchMonitoringConfig = () =>
    targetSession.fetch(new URL("/api/monitoring/config", url).href, {
      signal: AbortSignal.timeout(8_000),
    });
  const targetHost = new URL(url).hostname;
  const refreshMonitoringUser = (_event: Electron.Event, cookie?: Electron.Cookie) => {
    if (cookie?.domain) {
      const domain = cookie.domain.replace(/^\./, "");
      if (targetHost !== domain && !targetHost.endsWith(`.${domain}`)) return;
    }
    if (monitoringSession === targetSession && monitoringTargetUrl === url)
      void refreshDesktopMonitoringUser(fetchMonitoringConfig);
  };
  targetSession.cookies.on("changed", refreshMonitoringUser);
  stopMonitoringSession = () =>
    targetSession.cookies.removeListener("changed", refreshMonitoringUser);
  void configureDesktopMonitoring(fetchMonitoringConfig, {
    version: app.getVersion(),
    base: url,
    reportsErrors,
  });
}
// A saved-server failure already has a caller to display it. Keep any setup draft intact.
function reportOpenFailure(message: string) {
  if (isSetupSaveInProgress() && openServerUrls().length > 0) {
    desktop.setupError = message;
    return;
  }
  showSetupWindow(message);
}

const pendingIsolation = new WeakMap<BrowserWindow, () => Promise<void>>();

async function openAppOnce(targetUrl: string, mode: OpenMode) {
  const switching = mode !== "launch";
  const managedLocal =
    desktop.currentSetup?.mode === "new" && targetUrl === desktop.localStack.webUrl();
  const previous = desktop.mainWindow;
  let win: BrowserWindow | null = null;
  try {
    const target = await resolveSessionForTarget(targetUrl);
    // A failed switch must leave telemetry with the window that remains selected.
    if (previous === null) activateDesktopMonitoring(targetUrl, target.value);
    const signup = await prepareLocalSignup(
      target.value,
      desktop.localStack.webUrl(),
      managedLocal ? await managedStackToken() : null,
    );

    const documentError = await probeDocument(targetUrl);
    if (documentError !== null) throw documentError;
    await installBundledRenderer(
      targetUrl,
      target.value,
      target.partition,
      desktop.currentSetup?.mode === "new",
    );
    if (switching) pointAskWindow.current?.destroy();
    const created = createWindow(targetUrl, target.partition, {
      signup,
      waitForMount: switching,
      alongside: mode === "alongside",
    });
    win = created.win;
    win.on("unresponsive", () => {
      if (monitoringTargetUrl === targetUrl && monitoringSession === target.value)
        reportDesktopError(new Error("Renderer unresponsive"), "desktop.unresponsive");
    });
    // Kept until the caller commits (after setup.json is written) or the switch is abandoned.
    desktop.replacedAppWindow =
      previous !== null && !previous.isDestroyed() && previous !== win ? previous : null;
    // On launch the window stays up: the web app shows its own loading, reconnecting or error
    // screen and recovers from it. Switching to a server that is not ready keeps the previous one.
    const state = await created.loaded;
    if (switching && (state === "pending" || state === "failed")) {
      const reason = "The server page did not become ready.";
      throw withDetail(
        state === "pending" ? new ServerUnavailable(reason) : new Error(reason),
        t("The server page did not become ready."),
      );
    }
    if (target.commitIsolation) pendingIsolation.set(win, target.commitIsolation);
    desktop.currentTargetUrl = targetUrl;
    activateDesktopMonitoring(targetUrl, target.value);
    desktop.setupError = null;
    return true;
  } catch (error) {
    const closed = win?.isDestroyed() === true;
    if (!closed && !(error instanceof ServerUnavailable)) {
      reportDesktopError(error, "desktop.startup");
    }
    desktop.replacedAppWindow = null;
    // Keep the previous app window so Cancel / close can restore it.
    if (previous !== null && !previous.isDestroyed()) {
      desktop.mainWindow = previous;
    }
    abandonAppAppearance(
      previous !== null && !previous.isDestroyed() ? previous.webContents : null,
    );
    // Closing the window while it loads is the user leaving, not a failure to explain.
    if (closed) return false;
    // Show the setup window BEFORE destroying the failed one: on Windows/Linux,
    // destroying the last window fires "window-all-closed" -> app.quit() before
    // showSetupWindow() runs, so the app silently exits instead of showing this error.
    reportOpenFailure(
      t("Could not open that server. {detail}", {
        detail: errorDetail(error) ?? probeFailureMessage(error),
      }),
    );
    if (win !== null && !win.isDestroyed()) win.destroy();
    return false;
  }
}
let windowDevices: ReturnType<typeof createWindowDevices> | undefined;
let refreshTray: (() => void) | undefined;
function syncHostComputerAccess() {
  if (isSetupSaveInProgress()) {
    desktop.hostComputer?.pause();
    return;
  }
  const local =
    desktop.currentSetup?.mode === "new" &&
    desktop.mainWindow !== null &&
    !desktop.mainWindow.isDestroyed() &&
    appWindowTargets.get(desktop.mainWindow) === desktop.localStack.webUrl();
  if (!local && managedWindowOpen()) desktop.hostComputer?.pause();
  else desktop.hostComputer?.activate(local);
  desktop.userDevices = windowDevices?.select(remoteServerOrigin());
  installApplicationMenu();
  refreshTray?.();
}
function reconcileServerWindows(owner?: BrowserWindow) {
  if (desktop.quitting || isSetupSaveInProgress() || appOpener.busy()) return;
  const target = selectServerWindow(owner);
  if (!target) return;
  void commitAppAppearance(target);
  activateDesktopMonitoring(target.url, target.webContents.session);
  syncHostComputerAccess();
}

function commitServerSession(win: BrowserWindow) {
  const commit = pendingIsolation.get(win);
  pendingIsolation.delete(win);
  if (commit && !win.isDestroyed())
    void bestEffort("remember the isolated server session", commit());
}

function commitPendingAppSwitch(alongside = false) {
  const win = desktop.mainWindow;
  commitServerWindow(alongside, reconcileServerWindows, serverWindowClosed);
  if (win && !isSetupSaveInProgress()) commitServerSession(win);
  syncHostComputerAccess();
  void commitAppAppearance();
}
/**
 * Undo an open that could not be persisted. When a prior session exists, restore
 * it. On first run keep the connected window so the user can retry save.
 */
function abandonPendingAppSwitch(
  previousSetup: DesktopSetup | null,
  previousUrl: string | null,
): "restored" | "kept" {
  const previous = restoreServerWindow(previousSetup, previousUrl);
  if (previous) {
    activateDesktopMonitoring(desktop.currentTargetUrl ?? undefined, previous.webContents.session);
    const target = permissionTarget();
    if (target) void commitAppAppearance(target);
    else abandonAppAppearance(previous.webContents);
    // If setup was already closed (e.g. during a slow write), make the restored
    // session visible — otherwise macOS can be left with no shown window.
    if (desktop.setupWindow === null || desktop.setupWindow.isDestroyed()) {
      clearTimeout(desktop.warmWindowTimer);
      previous.show();
      previous.focus();
    }
    return "restored";
  }
  return "kept";
}
/**
 * After a renderer crash around save: restore prior setup when possible, otherwise
 * drop the crashed first-run window so setup remains the only recovery surface.
 */
async function recoverFromCrashedSave(
  previousSetup: DesktopSetup | null,
  previousUrl: string | null,
): Promise<string> {
  const outcome = abandonPendingAppSwitch(previousSetup, previousUrl);
  if (outcome === "kept") {
    if (desktop.mainWindow !== null && !desktop.mainWindow.isDestroyed())
      desktop.mainWindow.destroy();
    desktop.mainWindow = null;
    abandonAppAppearance(null);
    desktop.currentSetup = previousSetup;
    desktop.currentTargetUrl = previousUrl;
    if (previousUrl) {
      const restored = await resolveSessionForTarget(previousUrl);
      activateDesktopMonitoring(previousUrl, restored.value);
    } else activateDesktopMonitoring(undefined);
  }
  const message =
    previousSetup !== null
      ? t(
          "Could not open that server. Renderer stopped. The previous instance was restored for the next launch.",
        )
      : t("Could not open that server. Renderer stopped.");
  reportOpenFailure(message);
  return message;
}
function reopenAppWindow(focusComposer = false, afterOpen?: (win: BrowserWindow) => void) {
  if (isSetupSaveInProgress()) return;
  if (desktop.currentTargetUrl === null) {
    showSetupWindow(desktop.setupError);
    return;
  }
  const joining = appOpener.busy();
  void appOpener.open(desktop.currentTargetUrl).then((opened) => {
    if (!opened || desktop.quitting) return;
    if (!joining) commitPendingAppSwitch();
    deepLinks?.applyPending();
    if (focusComposer) focusDesktopComposer(desktop.mainWindow);
    if (desktop.mainWindow) afterOpen?.(desktop.mainWindow);
  });
}
// A duplicate launch could overwrite host-computer pairing and restart the running app's stack.
const hasSingleInstanceLock = app.requestSingleInstanceLock();
const browserSignIns = registerBrowserSignIns(
  app,
  (target) => shell.openExternal(target),
  (sender) => {
    const win = BrowserWindow.fromWebContents(sender);
    if (!win || win.isDestroyed()) return;
    if (win === desktop.mainWindow) clearTimeout(desktop.warmWindowTimer);
    revealSecondInstanceWindow(win);
  },
);
const deepLinks = hasSingleInstanceLock
  ? registerDeepLinkHandlers(app, {
      initialArgv: process.argv,
      isOpening: () => appOpener.busy() || isSetupSaveInProgress(),
      reopen: reopenAppWindow,
      onClosedPageServer: (link) =>
        void bestEffort(
          "open saved page server",
          openClosedPageServer(link, installApplicationMenu),
        ),
      onSsoLink: (link) => void bestEffort("desktop SSO return", browserSignIns.onSsoReturn(link)),
      onMcpOAuthLink: (link) => browserSignIns.onMcpOAuthReturn(link),
    })
  : undefined;
if (!hasSingleInstanceLock) app.quit();
app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;
  if (app.isPackaged && stagingUserData === null) app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME);
  installPermissions(session.defaultSession);
  const userDataDir = app.getPath("userData");
  startDesktopLocale(
    await readUiLocale(userDataDir),
    app.getPreferredSystemLanguages()[0] ?? app.getLocale(),
  );
  await startAppAppearance(userDataDir);
  createSplash(BrowserWindow, process.platform, import.meta.dirname, (url) =>
    shell.openExternal(url),
  );
  desktop.desktopUpdater = new DesktopUpdateController(
    updaterEnvironment,
    // Loaded only when a packaged build actually checks for updates.
    async () => {
      const module = await import("electron-updater");
      const updaters = module.default ?? module;
      // The AppImage launch environment takes precedence over the bundled package-type marker.
      const updater =
        updateMode === "signed-appimage" ? new updaters.AppImageUpdater() : updaters.autoUpdater;
      return updater as unknown as ElectronAutoUpdater;
    },
    undefined,
    () => {
      desktop.quitting = false;
    },
    // electron-updater's getFeedURL returns a deprecation message. Use the official signature URL.
    updateMode === "signed-appimage"
      ? ({ version, downloadedFile }) =>
          verifyDownloadedLinuxUpdate({ version, downloadedFile }, (url, signal) =>
            net.fetch(url, { signal }),
          )
      : undefined,
    confirmUpdateRestart,
  );
  const nativeBundle = nativeBundleDirectory({
    packaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
  });
  const stackKind = selectDesktopStack({
    packaged: app.isPackaged,
    nativeBundlePresent: existsSync(path.join(nativeBundle, "manifest.json")),
  });
  followUpdateState(() => installApplicationMenu());

  const screenPermissions: ScreenPermissionApi = {
    isTrustedAccessibilityClient: (prompt) =>
      systemPreferences.isTrustedAccessibilityClient(prompt),
    getMediaAccessStatus: (type) => systemPreferences.getMediaAccessStatus(type),
    requestScreenCapture: () =>
      desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 0, height: 0 } }),
  };
  function showComputerNotice(options: Electron.MessageBoxOptions) {
    const win = desktop.mainWindow;
    return win && !win.isDestroyed()
      ? dialog.showMessageBox(win, options)
      : dialog.showMessageBox(options);
  }
  let signingIn: ReturnType<typeof loginAntigravity> | undefined;
  let installing = false;
  let cancelled = false;
  handleIpc("desktop.antigravity", async (event, action, code) => {
    const stack = desktop.localStack;
    const local = () =>
      stack instanceof NativeStackController &&
      desktop.localStack === stack &&
      stack.state().phase === "ready" &&
      sentFrom("app", event) &&
      event.senderFrame?.origin === new URL(stack.webUrl()).origin;
    const dir = process.env.LOCALAPPDATA;
    if (process.platform !== "win32" || !dir || !local()) return "unavailable";
    if (action === "available") return "available";
    if (action === "cancel") {
      cancelled = true;
      signingIn?.cancel();
      return "cancelled";
    }
    if (action === "submit" && typeof code === "string" && signingIn) return signingIn.submit(code);
    if (action !== "start" || installing || signingIn) return "failed";
    installing = true;
    cancelled = false;
    try {
      const vi = desktopLocale() === "vi";
      const answer = await showComputerNotice({
        type: "question",
        title: "Antigravity",
        message: vi
          ? "Cài Antigravity CLI của Google nếu cần và đăng nhập trên máy này?"
          : "Install Google Antigravity CLI if needed and sign in on this computer?",
        detail: vi
          ? "Các bot trên máy chủ này có thể dùng tài khoản Google và hạn mức của bạn."
          : "Bots on this server may use your Google account and quota.",
        buttons: vi ? ["Tiếp tục", "Hủy"] : ["Continue", "Cancel"],
        cancelId: 1,
        defaultId: 1,
      });
      if (answer.response !== 0 || cancelled || !local()) return "cancelled";
      const exe = await installAntigravity(path.join(dir, "agy", "bin"), process.arch);
      if (cancelled || !local()) return "cancelled";
      const login = loginAntigravity(
        exe,
        path.join(userDataDir, CURRENT_NATIVE_DIRECTORY),
        (url) => (local() ? shell.openExternal(url) : Promise.reject()),
      );
      signingIn = login;
      void login.done.then(() => {
        if (signingIn === login) signingIn = undefined;
      });
      return await login.ready;
    } catch {
      return "failed";
    } finally {
      installing = false;
    }
  });
  app.on("before-quit", () => signingIn?.cancel());
  const prepareComputerAccess = createComputerPermissionSetup({
    platform: process.platform,
    permissions: screenPermissions,
    showSetup: async (readyForRestart) => {
      const options: Electron.MessageBoxOptions = {
        type: "info",
        title: t("Mac app control"),
        message: readyForRestart ? t("Restart VNBot to finish setup") : t("Set up Mac app control"),
        detail: readyForRestart
          ? undefined
          : [
              t(
                "Commands already work. To use apps, allow Accessibility and Screen Recording for VNBot in System Settings, then restart VNBot.",
              ),
              t("If VNBot is already on in the list, switch it off and on again."),
            ].join("\n"),
        buttons: readyForRestart
          ? [t("Restart VNBot"), t("Not Now")]
          : [t("Open System Settings"), t("Restart VNBot"), t("Not Now")],
        defaultId: 0,
        cancelId: readyForRestart ? 1 : 2,
        noLink: true,
      };
      const { response } = await showComputerNotice(options);
      if (readyForRestart) return response === 0 ? "restart" : "later";
      return response === 0 ? "settings" : response === 1 ? "restart" : "later";
    },
    openSettings: () =>
      waitForComputerSetupReturn(app, () =>
        shell.openExternal("x-apple.systempreferences:com.apple.preference.security"),
      ),
    restart: () => {
      desktop.quitting = true;
      app.relaunch();
      app.quit();
    },
  });
  const createScreen = desktopScreenFactory({
    liveTarget: liveWindowTarget,
    watch: liveWindowFrames,
    platform: process.platform,
    dir: path.join(userDataDir, "screen-driver", "bin"),
    fetch: (url) => net.fetch(url),
    permissions: screenPermissions,
    onDownloadFailure: () => {
      const options: Electron.MessageBoxOptions = {
        type: "warning",
        title: "VNBot",
        message: t(
          "VNBot could not download or verify its screen driver. Check your connection, allow the VNBot driver download if blocked, then try again.",
        ),
      };
      void bestEffort("show screen driver notice", showComputerNotice(options));
    },
    onMissingPermissions: () => {
      void bestEffort("prepare Mac app control", prepareComputerAccess());
    },
    locked: () => powerMonitor.getSystemIdleState(1) === "locked",
    fitImage: (png, maxDimension) => {
      const image = nativeImage.createFromBuffer(png);
      const { width, height } = image.getSize();
      if (!width || !height) return undefined;
      const fitted = image.resize(
        width >= height ? { width: maxDimension } : { height: maxDimension },
      );
      return { png: fitted.toPNG(), ...fitted.getSize() };
    },
  });
  hostScreen = createScreen(path.join(userDataDir, "screen-driver", "home"));
  try {
    desktop.hostComputer = await prepareHostComputer(userDataDir, stackKind, hostScreen);
  } catch (error) {
    reportDesktopError(error, "desktop.startup");
  }
  windowDevices = createWindowDevices({
    isActive: () => !isSetupSaveInProgress(),
    userDataDir,
    cipher: deviceTokenCipher(),
    device: async () => ({
      name: await deviceName(),
      platform:
        process.platform === "win32" || process.platform === "linux" ? process.platform : "darwin",
    }),
    confirm: (host) => confirmRemoteComputerAccess(host),
    confirmBrowserEgress,
    prepareAccess: prepareComputerAccess,
    connect: (origin, token, events) => {
      const root = remoteComputerRoot(userDataDir, origin);
      return startUserDeviceClient({
        serverUrl: origin,
        token,
        root,
        screen: createScreen(path.join(root, "screen-driver")),
        ...events,
      });
    },
  });
  ({ setup: desktop.currentSetup, servers: desktop.savedServers } =
    await readSavedSetup(userDataDir));
  const userStackDir = stackDir(userDataDir);
  // Must exist before the stack controller: its lifecycle transitions refresh the stop item.
  const stopStackMenu = new StackStopMenuAvailability(() => installApplicationMenu());
  const publishStackState = (state: DesktopLocalStackState) => {
    setSplashProgress(state.phase === "preparing" ? state.message : null);
    if (desktop.setupWindow !== null && !desktop.setupWindow.isDestroyed()) {
      desktop.setupWindow.webContents.send("desktop.setup.stack.changed", state);
    }
    // A stack can start or stop without a server switch; its phase transitions refresh
    // the stop item.
    stopStackMenu.stackChanged(state.phase);
  };
  desktop.localStack =
    stackKind === "native"
      ? new NativeStackController({
          profile: userDataDir,
          notify: (body) => {
            if (Notification.isSupported()) new Notification({ title: "VNBot", body }).show();
          },
          bundle: nativeBundle,
          verifyAlias: (url, origin, token) =>
            stackAddressVerifier({ token }, sessionLoading)(url, origin),
          env: process.env,
          issuerPin: process.env.RAKAZO_IDENTITY_PIN,
          onState: publishStackState,
          hostComputer: desktop.hostComputer?.connection,
        })
      : new LocalStackController({
          hostComputer: desktop.hostComputer?.connection,
          platform: process.platform,
          env: process.env,
          exists: existsSync,
          run: runDocker,
          launchDockerApp: (binary) => launchDockerApp(process.platform, binary),
          stackDir: userStackDir,
          resourceDir: stackResourceDir({
            packaged: app.isPackaged,
            resourcesPath: process.resourcesPath,
            appPath: app.getAppPath(),
          }),
          localWebUrl:
            process.env.RAKAZO_LOCAL_WEB_URL?.trim() ||
            (await readStackWebUrl(userStackDir, LOCAL_WEB_URL)),
          imageTag: resolveImageTag({
            version: app.getVersion(),
            packaged: app.isPackaged,
            override: process.env.RAKAZO_IMAGE_TAG,
          }),
          probe: (url, signal, token) => probeManagedStack(url, token, signal),
          verifyAlias: stackAddressVerifier(userStackDir, sessionLoading),
          randomHex: (bytes) => randomBytes(bytes).toString("hex"),
          onState: publishStackState,
          // A confirmed reuse changes no phase; the menu must hear about it separately.
          onReuseConfirmed: () => stopStackMenu.reuseConfirmed(),
        });
  const settleLocalStack = async () => undefined;
  if (process.env.RAKAZO_DESKTOP_SMOKE === "1") {
    const code =
      desktop.localStack instanceof NativeStackController
        ? await runNativeSmoke({ stack: desktop.localStack, userDataDir })
        : 1;
    if (!(desktop.localStack instanceof NativeStackController)) {
      console.log("RAKAZO_DESKTOP_SMOKE fail startup");
    }
    app.exit(code);
    return;
  }
  const forceSetup = ["1", "picker"].includes(process.env.RAKAZO_FORCE_SETUP ?? "");
  const target = await savedStartupTarget(userDataDir, {
    envUrl: process.env.RAKAZO_WEB_URL,
    saved: desktop.currentSetup,
    forceSetup,
  });
  if (process.env.RAKAZO_PERFORMANCE_CLEAR_CACHE === "1") {
    const cacheSessions = new Set<Session>([session.defaultSession]);
    if (target.kind === "app") {
      cacheSessions.add((await resolveSessionForTarget(target.url)).value);
    }
    await Promise.all(
      [...cacheSessions].flatMap((value) => [value.clearCache(), value.clearCodeCaches({})]),
    );
    markOnce("rk:main:caches-cleared");
  }
  await startAppIcon(userDataDir);
  installApplicationMenu();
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
  handleIpc(
    "desktop.computer.requestAccess",
    createComputerAccessHandler({
      isSwitching: isSetupSaveInProgress,
      persistHostChoice: () => persistHostChoice("this-mac"),
      installApplicationMenu,
      prepareAccess: prepareComputerAccess,
    }),
  );
  handleIpc("desktop.computer.retryIsolation", (event) => {
    if (!isManagedComputerRequest(event)) return;
    desktop.quitting = true;
    app.relaunch();
    app.quit();
  });
  handleIpc("desktop.computer.revokeAccess", async (event, intent) => {
    if (!isManagedComputerRequest(event)) return;
    if (intent === "switch-mode") await localComputerChoice.switchToIsolation();
    else await revokeLocalComputerAccess();
  });
  registerUserDeviceIpc();
  handleIpc(
    "desktop.locale.set",
    createLocaleHandler((locale) => writeUiLocale(userDataDir, locale), installApplicationMenu),
  );
  const tray = registerTrayAndPointAsk(reopenAppWindow, screenPermissions);
  refreshTray = tray.refreshMenu;
  if (process.platform === "darwin") {
    // Installed builds ship the helper as an extra resource; `pnpm build` compiles it for development.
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
  }
  handleIpc(
    "desktop.clipboard.write",
    createClipboardHandler(permissionTarget, (text) => clipboard.writeText(text)),
  );
  handleIpc("desktop.passkeys.rpIds", () => passkeyRpIds);
  registerPhoneAccessIpc(userStackDir);
  registerPageApps(userDataDir);
  handleIpc("desktop.monitoring.enabled", () => reportsErrors);
  registerMenuIpc(() => installApplicationMenu());
  registerWindowControls();
  handleIpc("desktop.diagnostics", async (event, retry) => {
    const stack = desktop.localStack;
    if (retry === true && stack instanceof NativeStackController) await stack.retryWorker();
    const local = stack instanceof NativeStackController ? await stack.diagnostics() : null;
    if (!sentFrom("app", event)) return null;
    return desktopDiagnostics(local, stack.state().phase === "failed");
  });
  const updateState = () => {
    const state = desktop.desktopUpdater.state();
    if (!manualLinuxUpdates) return state;
    return manualDebianUpdate
      ? { ...state, debianDownload: DEBIAN_DOWNLOAD_URL }
      : { ...state, message: t("Download the latest VNBot installer for Linux from vnbot.run.") };
  };
  handleIpc("desktop.update.state", updateState, updateState);
  handleIpc(
    "desktop.update.check",
    () => (manualLinuxUpdates ? updateState() : desktop.desktopUpdater.check(true)),
    updateState,
  );
  handleIpc("desktop.update.download", () => desktop.desktopUpdater.download(), updateState);
  handleIpc("desktop.update.install", () => installUpdate(), updateState);
  const issuerPin = process.env.RAKAZO_IDENTITY_PIN
    ? parseNativeIssuerPin(process.env.RAKAZO_IDENTITY_PIN)
    : undefined;
  const mailbox = issuerPin
    ? { authUrl: issuerPin.centralAuthUrl, origin: issuerPin.centralOrigin }
    : null;
  registerSetupIpc({
    userDataDir,
    appOpener,
    probeServer,
    reconcileServerWindows,
    syncHostComputerAccess,
    commitPendingAppSwitch,
    commitServerSession,
    abandonPendingAppSwitch,
    recoverFromCrashedSave,
    emailGate: mailbox !== null,
    sendSignInCode: async (email) =>
      mailbox === null ? "unreachable" : sendFirstRunCode(fetch, mailbox, email),
    proveMailbox: async (staged) =>
      mailbox === null ? "unreachable" : proveCentralMailbox(fetch, mailbox, staged),
    signInLocal: async (origin, staged) => {
      try {
        const request = localSignInRequest(origin, staged);
        const { value } = await resolveSessionForTarget(origin);
        const local = desktop.localStack.webUrl();
        if (new URL(origin).origin !== new URL(local).origin) return "unreachable";
        const signup = await prepareLocalSignup(value, local, await managedStackToken());
        // First sign-in runs before the app window exists. Scope its credentials to this request.
        const release = installServerHeaders(value, { mode: "new", serverUrl: local }, -1, signup);
        try {
          return await firstRunResponse(await value.fetch(request.url, request.init));
        } finally {
          release?.();
        }
      } catch (error) {
        return classifyNetworkFailure(error, net.isOnline());
      }
    },
    stopStackLeftBehind: (previousMode) =>
      stopStackLeftBehind({
        mode: managedWindowOpen() ? "new" : "existing",
        serverUrls: openServerUrls(),
        previousMode,
        stack: desktop.localStack,
        rebuildMenu: () => installApplicationMenu(),
      }),
    settleLocalStack,
    applyPendingLinks: () => deepLinks?.applyPending(),
  });
  const openInitialServer = async (url: string) => {
    if (!(await appOpener.open(url))) return;
    commitPendingAppSwitch();
    destroySetupWindow();
  };
  // Register before startup awaits so macOS dock clicks during probe/open are handled.
  deepLinks?.registerActivate();
  const nativeFirstRun =
    desktop.localStack instanceof NativeStackController &&
    !forceSetup &&
    (target.kind === "setup" ||
      (target.source === "saved" && desktop.currentSetup?.mode === "new"));
  if (nativeFirstRun) {
    const state = await desktop.localStack.start();
    if (state.phase === "ready") {
      const opened = await openFirstRunLocalStack({
        url: desktop.localStack.webUrl(),
        getSetup: () => desktop.currentSetup,
        setSetup: (setup) => {
          desktop.currentSetup = setup;
        },
        open: (nextUrl) => appOpener.open(nextUrl),
        persist: async (setup) => {
          desktop.savedServers = await writeSetup(userDataDir, setup, desktop.savedServers);
        },
        onRollback: syncHostComputerAccess,
      });
      if (opened) {
        commitPendingAppSwitch();
        destroySetupWindow();
      } else {
        showSetupWindow(state.message);
      }
    } else {
      noteDiagnosticError("local-startup");
      showSetupWindow(state.message);
    }
  } else if (target.kind === "setup") {
    showSetupWindow();
  } else if (target.source === "saved" && desktop.currentSetup?.mode === "new") {
    const managedUrl = managedLocalOpenUrl(target.url, desktop.localStack.webUrl());
    const managedStackReady =
      managedUrl !== null ? await desktop.localStack.matchesDesiredStack() : false;
    if (managedStackReady && managedUrl !== null) {
      await openInitialServer(managedUrl);
    } else {
      // Missing, stale, foreign, or owned by another process: reconcile the
      // app-managed stack before any API or computer traffic is allowed.
      void desktop.localStack.start();
      showSetupWindow();
    }
  } else if (target.source !== "env") {
    const reachability = await probeServer(target.url, undefined, desktop.currentSetup?.headers);
    if (reachability.ok) {
      // A stack an earlier session left running is taken back when it answers at the saved address.
      await desktop.localStack.servesAddress(target.url);
      await openInitialServer(target.url);
    } else {
      showSetupWindow(
        t("Could not reconnect to the saved server. {detail}", {
          detail: reachability.error ?? "",
        }),
      );
    }
  } else {
    await openInitialServer(target.url);
  }
  deepLinks?.finishStartup(tray.startTray());
});
quitWithLastWindow(app, () => BrowserWindow.getAllWindows(), desktop);
app.on("quit", (_event, exitCode) => {
  if (exitCode === 0 && process.env.RAKAZO_DESKTOP_SMOKE !== "1") {
    desktop.desktopUpdater?.installOnQuit();
  }
});
app.on("before-quit", (event) => {
  desktop.quitting = true;
  // A stop from a server switch must settle before the updater can take over the quit.
  const waiting =
    pendingAppAppearanceSave() ??
    leftBehindStopSettled() ??
    (desktop.localStack instanceof NativeStackController
      ? desktop.localStack.stopBeforeQuit()
      : null) ??
    desktop.desktopUpdater?.installBeforeQuit();
  if (waiting) {
    event.preventDefault();
    for (const window of BrowserWindow.getAllWindows()) window.hide();
    void waiting.then(() => app.quit());
    return;
  }
  clearTimeout(desktop.warmWindowTimer);
  // Docker containers keep running. Native children must exit before the profile is released.
  desktop.hostComputer?.activate(false);
  void desktop.hostComputer?.close();
  windowDevices?.close();
  void hostScreen?.close();
  if (!(desktop.localStack instanceof NativeStackController)) desktop.localStack?.abort();
});
