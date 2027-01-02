import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import type { HostScreen } from "@rakazo/adapters/host-screen";
import { startUserDeviceClient } from "@rakazo/adapters/user-device-client";
import { parseNativeIssuerPin } from "@rakazo/auth/identity-exchange-config";
import type { DesktopLocalStackState, DesktopSetup } from "@rakazo/contracts";
import { setForkNode } from "@rakazo/core/node/node-process";
import { bestEffort } from "@rakazo/logging";
import type { Session } from "electron";
import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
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
import { noteDiagnosticError } from "./desktop-diagnostics.js";
import { desktop, deviceServerOrigin, permissionTarget, pointAskWindow } from "./desktop-state.js";
import {
  desktopUpdates,
  registerDesktopDiagnostics,
  registerMacServices,
  registerSignInBrowserCleanup,
} from "./desktop-system-ipc.js";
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
import { createLocaleHandler, errorDetail, startDesktopLocale, t, withDetail } from "./i18n.js";
import { handleIpc } from "./ipc/ipc.js";
import { revokeHostAccess } from "./mac-apps/mac-apps-ipc.js";
import { ensureSmokeUserData, runNativeSmoke, smokeLog } from "./native-smoke.js";
import { registerPageApps } from "./page-apps/page-apps-ipc.js";
import { registerTrayAndPointAsk } from "./point-ask/point-ask.js";
import { stagingUserDataDir } from "./public-distribution.js";
import { probeManagedStack, probeServer } from "./server-probe.js";
import { probeDocument } from "./setup/probe-server.js";
import { installServerHeaders } from "./setup/server-request-headers.js";
import {
  DEFAULT_LOCAL_WEB_URL,
  managedLocalOpenUrl,
  probeFailureMessage,
  serverHeadersFor,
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
import { withDeferredThemeSync } from "./system/appearance.js";
import { createClipboardHandler } from "./system/clipboard.js";
import "./system/desktop-push-install.js";
import { liveWindowFrames, macControlHelper } from "./point-ask/point-backend.js";
import { liveWindowTarget } from "./point-ask/point-controller.js";
import { installGpuCrashFallback } from "./system/gpu-fallback.js";
import {
  configureDesktopMonitoring,
  desktopReportsErrors,
  disableDesktopMonitoring,
  installDesktopEarlyErrorReporting,
  refreshDesktopMonitoringUser,
  reportDesktopError,
} from "./system/monitoring.js";
import { focusDesktopComposer } from "./system/tray-quick-ask.js";
import { forkUtility, smokeUtilityProcess } from "./system/utility-process.js";
import { registerCliSignIn, showComputerNotice } from "./this-computer/antigravity-ipc.js";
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
import { resumeAfterShutdown } from "./this-computer/native-shutdown-progress.js";
import {
  NativeStackController,
  nativeBundleDirectory,
  selectDesktopStack,
} from "./this-computer/native-stack.js";
import { registerPhoneAccessIpc } from "./this-computer/phone-access-ipc.js";
import { stackAddressVerifier } from "./this-computer/stack-identity-request.js";
import {
  StackStopMenuAvailability,
  stopStackLeftBehind,
} from "./this-computer/stop-local-stack.js";
import type { ElectronAutoUpdater } from "./updates/auto-update.js";
import { DesktopUpdateController } from "./updates/auto-update.js";
import { verifyDownloadedLinuxUpdate } from "./updates/linux-update-signature.js";
import { quitWithLastWindow } from "./windows/app-lifetime.js";
import {
  applicationMenuInstaller,
  confirmUpdateRestart,
  followUpdateState,
  prepareWindowsUpdate,
} from "./windows/app-menu.js";
import type { OpenMode } from "./windows/app-opener.js";
import { createAppOpener } from "./windows/app-opener.js";
import {
  abandonAppAppearance,
  commitAppAppearance,
  createWindow,
  installBundledRenderer,
  loadAppUrl,
  markOnce,
  pendingAppAppearanceSave,
  resolveSessionForTarget,
  ServerUnavailable,
  sessionLoading,
  startAppAppearance,
  startAppIcon,
} from "./windows/app-window.js";
import { DEEP_LINK_SCHEME } from "./windows/deep-link.js";
import { registerMenuIpc } from "./windows/menu-ipc.js";
import {
  enterOfflineRecovery,
  offlineStateFor,
  retryOfflineWindow,
} from "./windows/offline-recovery.js";
import { installRendererRecovery } from "./windows/renderer-recovery.js";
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

process.setSourceMapsEnabled(true);
installDesktopEarlyErrorReporting();
ensureSmokeUserData(process.env);
smokeLog("RAKAZO_DESKTOP_SMOKE stage=main");
// The packaged binary cannot run as Node, so Node scripts run in utility processes.
setForkNode(forkUtility);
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
const { updateMode, updaterEnvironment, registerUpdates } = desktopUpdates(stagingUserData);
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
  revoke: () => revokeHostAccess(new URL(desktop.localStack.webUrl()).origin),
  settled: syncHostComputerAccess,
});
const persistHostChoice = localComputerChoice.persist;
const revokeLocalComputerAccess = localComputerChoice.revoke;
const installApplicationMenu = applicationMenuInstaller({
  activatePointAsk: () => deepLinks?.activatePointAsk(),
  isOpening: () => appOpener.busy(),
  reopen: reopenAppWindow,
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
  let target: Awaited<ReturnType<typeof resolveSessionForTarget>> | null = null;
  try {
    const resolved = await resolveSessionForTarget(targetUrl);
    target = resolved;
    // A failed switch must leave telemetry with the window that remains selected.
    if (previous === null) activateDesktopMonitoring(targetUrl, resolved.value);
    const signup = await prepareLocalSignup(
      resolved.value,
      desktop.localStack.webUrl(),
      managedLocal ? await managedStackToken() : null,
    );

    if (switching) {
      const documentError = await probeDocument(targetUrl);
      if (documentError !== null) throw documentError;
    }
    await installBundledRenderer(
      targetUrl,
      resolved.value,
      resolved.partition,
      desktop.currentSetup?.mode === "new",
    );
    if (switching) pointAskWindow.current?.destroy();
    const created = createWindow(targetUrl, resolved.partition, {
      signup,
      waitForMount: switching,
      alongside: mode === "alongside",
    });
    win = created.win;
    win.on("unresponsive", () => {
      if (monitoringTargetUrl === targetUrl && monitoringSession === resolved.value)
        reportDesktopError(new Error("Renderer unresponsive"), "desktop.unresponsive");
    });
    // Kept until the caller commits (after setup.json is written) or the switch is abandoned.
    desktop.replacedAppWindow =
      previous !== null && !previous.isDestroyed() && previous !== win ? previous : null;
    if (desktop.replacedAppWindow) refreshTray?.();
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
    if (resolved.commitIsolation) pendingIsolation.set(win, resolved.commitIsolation);
    desktop.currentTargetUrl = targetUrl;
    activateDesktopMonitoring(targetUrl, resolved.value);
    desktop.setupError = null;
    return true;
  } catch (error) {
    const closed = win?.isDestroyed() === true;
    if (!closed && !(error instanceof ServerUnavailable)) {
      reportDesktopError(error, "desktop.startup");
    }
    desktop.replacedAppWindow = null;
    // Keep the previous app window so Cancel / close can restore it.
    const survivingWindow = previous?.isDestroyed() ? null : previous;
    if (survivingWindow) {
      desktop.mainWindow = survivingWindow;
      refreshTray?.();
    }
    // Closing the window while it loads is the user leaving, not a failure to explain.
    if (closed) {
      abandonAppAppearance(survivingWindow?.webContents ?? null);
      return false;
    }
    // On launch, stay in the app window with automatic reconnect instead of returning to setup.
    if (!switching && win !== null && !win.isDestroyed()) {
      const recoveredWindow = win;
      const recoveredTarget = target;
      const launchHeaders = serverHeadersFor(targetUrl, desktop.currentSetup);
      desktop.currentTargetUrl = targetUrl;
      desktop.setupError = null;
      enterOfflineRecovery(
        recoveredWindow,
        targetUrl,
        errorDetail(error) ?? probeFailureMessage(error),
        {
          probe: (urlToProbe) => probeDocument(urlToProbe, launchHeaders, true),
          load: (w, u) => loadAppUrl(w, u, false),
          isQuitting: () => desktop.quitting,
          canAttempt: () => !isSetupSaveInProgress() && !appOpener.busy(),
          onRecovered: () => {
            installRendererRecovery(recoveredWindow, () => desktop.quitting);
            if (recoveredTarget?.commitIsolation)
              pendingIsolation.set(recoveredWindow, recoveredTarget.commitIsolation);
            commitServerSession(recoveredWindow);
            if (recoveredTarget && desktop.mainWindow === recoveredWindow) {
              activateDesktopMonitoring(targetUrl, recoveredTarget.value);
              void commitAppAppearance({
                url: targetUrl,
                webContents: recoveredWindow.webContents,
              });
            }
            if (desktop.currentSetup?.mode === "existing")
              void bestEffort(
                "check local stack ownership",
                desktop.localStack.servesAddress(targetUrl),
              );
            syncHostComputerAccess();
            deepLinks?.applyPending();
          },
        },
      );
      return true;
    }
    abandonAppAppearance(survivingWindow?.webContents ?? null);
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
    desktop.currentSetup?.mode === "new" && permissionTarget()?.url === desktop.localStack.webUrl();
  if (!local && managedWindowOpen()) desktop.hostComputer?.pause();
  else desktop.hostComputer?.activate(local);
  desktop.userDevices = windowDevices?.select(deviceServerOrigin());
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
  commitServerWindow(alongside, reconcileServerWindows, serverWindowClosed, withDeferredThemeSync);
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
  const joining = appOpener.pending();
  const url = desktop.currentTargetUrl;
  const opening = joining ?? (url === null ? null : appOpener.open(url));
  if (opening === null) return showSetupWindow(desktop.setupError);
  void opening.then((opened) => {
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
else installGpuCrashFallback(app);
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
      desktop.quitting = desktop.installingUpdate = false;
    },
    // electron-updater's getFeedURL returns a deprecation message. Use the official signature URL.
    updateMode === "signed-appimage"
      ? ({ version, downloadedFile }) =>
          verifyDownloadedLinuxUpdate({ version, downloadedFile }, (url, signal) =>
            net.fetch(url, { signal }),
          )
      : undefined,
    confirmUpdateRestart,
    process.platform === "win32" ? prepareWindowsUpdate : undefined,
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
  registerCliSignIn(userDataDir);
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
    control: macControlHelper,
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
    if (!(await bestEffort("test packaged utility process", smokeUtilityProcess(userDataDir)))) {
      smokeLog("RAKAZO_DESKTOP_SMOKE fail utility");
      return app.exit(1);
    }
    if (!(desktop.localStack instanceof NativeStackController)) {
      smokeLog("RAKAZO_DESKTOP_SMOKE fail startup");
      return app.exit(1);
    }
    return app.exit(await runNativeSmoke({ stack: desktop.localStack, userDataDir }));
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
  startAppIcon();
  installApplicationMenu();
  registerSignInBrowserCleanup();
  handleIpc(
    "desktop.computer.requestAccess",
    createComputerAccessHandler({
      isSwitching: isSetupSaveInProgress,
      persistHostChoice: () => persistHostChoice("this-mac"),
      syncHostComputerAccess,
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
  registerMacServices(userDataDir, installApplicationMenu);
  handleIpc("desktop.checkout.open", (event, url) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || !deepLinks) return false;
    return deepLinks.openCheckout(window, url, (target) => shell.openExternal(target));
  });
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
  registerDesktopDiagnostics();
  registerUpdates();
  const issuerPin = process.env.RAKAZO_IDENTITY_PIN
    ? parseNativeIssuerPin(process.env.RAKAZO_IDENTITY_PIN)
    : undefined;
  const mailbox = issuerPin
    ? { authUrl: issuerPin.centralAuthUrl, origin: issuerPin.centralOrigin }
    : null;
  handleIpc("desktop.offline.state", (event) => offlineStateFor(event.sender));
  handleIpc("desktop.offline.retry", (event) => retryOfflineWindow(event.sender));
  handleIpc("desktop.offline.changeServer", () => void showSetupWindow());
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
  const native = desktop.localStack instanceof NativeStackController ? desktop.localStack : null;
  // A stop from a server switch must settle before the updater can take over the quit.
  const waiting =
    pendingAppAppearanceSave() ??
    leftBehindStopSettled() ??
    native?.stopBeforeQuit() ??
    desktop.desktopUpdater?.installBeforeQuit();
  if (waiting) {
    event.preventDefault();
    resumeAfterShutdown(waiting, native?.hasProcesses() ?? false);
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
