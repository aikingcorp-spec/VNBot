import { existsSync } from "node:fs";
import path from "node:path";
import type { DesktopReachability, DesktopSetup } from "@rakazo/contracts";
import {
  IDENTITY_EXCHANGE_REJECTED,
  parseServerHeaders,
  REMOTE_DEVICE_CONFLICT,
  REMOTE_DEVICE_REVOKED,
} from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging";
import type { WebFrameMain } from "electron";
import { app, BrowserWindow, clipboard, net, screen, shell } from "electron";
import type { DesktopDiagnostics } from "../desktop-diagnostics.js";
import { desktopDiagnostics, setupDiagnosticError } from "../desktop-diagnostics.js";
import { desktop } from "../desktop-state.js";
import type { FirstRunCode, FirstRunResult } from "../first-run-email.js";
import { parseFirstRunCode, parseFirstRunEmail } from "../first-run-email.js";
import { desktopDirection, desktopLocale, desktopMessages, t } from "../i18n.js";
import { handleIpc, sentFrom } from "../ipc/ipc.js";
import { PRODUCTION_PORTAL_ORIGIN } from "../public-distribution.js";
import { dismissSplash } from "../splash.js";
import { setSetupAppearance } from "../system/appearance.js";
import { dockerDownloadUrl, isDesktopSetupLink } from "../this-computer/docker-cli.js";
import { NativeStackController } from "../this-computer/native-stack.js";
import type { LeftBehindStop } from "../this-computer/stop-local-stack.js";
import type { createAppOpener } from "../windows/app-opener.js";
import { markOnce, refreshAppWindowBackground, windowIcon } from "../windows/app-window.js";
import { isOfflineRecovering } from "../windows/offline-recovery.js";
import { revealSecondInstanceWindow } from "../windows/second-instance.js";
import {
  hasOtherServerWindow,
  matchingServerWindow,
  windowForServer,
} from "../windows/server-windows.js";
import { setupWindowOptions } from "../windows/window-options.js";
import {
  isLoopbackAliasOfManagedStack,
  managedLocalOpenUrl,
  parseSetupInput,
  RAKAZO_CLOUD_URL,
  SETUP_FILE_NAME,
  serversAfterSwitch,
} from "./setup-config.js";
import { clearSetup, readSavedSetup, writeSetup } from "./setup-store.js";

let selectCloud = false;
let setupSaveInProgress = false;
let pendingOpen: () => Promise<unknown> | null = () => null;

export function pendingServerOpen() {
  return pendingOpen();
}
let switchServer:
  | ((payload: DesktopSetup, alongside: boolean) => Promise<{ ok: boolean; error?: string }>)
  | undefined;

/** Opens a saved server the way setup's Continue does, without the setup window. */
export function switchToSavedServer(
  setup: DesktopSetup,
  alongside = false,
): Promise<{ ok: boolean; error?: string }> {
  return switchServer?.(setup, alongside) ?? Promise.resolve({ ok: false });
}
let onAppReadyCallback: (() => void) | undefined;

export function isSetupSaveInProgress(): boolean {
  return setupSaveInProgress;
}

/** Stops the stack a switch left behind, and tells when that has decided and when it has settled. */
type StopLeftBehind = (
  previousMode: DesktopSetup["mode"] | undefined,
) => LeftBehindStop | undefined;
/**
 * The left-behind checks of switches that have not decided yet. Another switch and a stack start
 * wait for all of them, so a check still running cannot stop the stack chosen after it. A check
 * leaves the set once it has decided, so none of them waits any longer.
 */
const leftBehindDecided = new Set<Promise<unknown>>();
/**
 * Switches that can leave a stack running, including their pending stops. Quit and update
 * installation wait for these together so a switch can finish registering its stop.
 */
const leftBehindSettled = new Set<Promise<unknown>>();

let checkAfterClose: StopLeftBehind | undefined;
let pendingClose: DesktopSetup["mode"] | undefined;

export function serverWindowClosed(mode: DesktopSetup["mode"] | undefined, url?: string) {
  // A remote window closing cannot leave the local stack behind. In particular
  // it must not cancel a start in setup before the managed window exists.
  if (mode !== "new" && url) {
    const local = desktop.localStack.webUrl();
    if (!managedLocalOpenUrl(url, local) && !isLoopbackAliasOfManagedStack(url, local)) return;
  }
  if (setupSaveInProgress) {
    pendingClose = pendingClose === "new" ? "new" : (mode ?? "existing");
    return;
  }
  const prior = [...leftBehindDecided];
  if (!prior.length) return trackLeftBehindStop(checkAfterClose?.(mode));
  const next = Promise.all(prior).then(() => checkAfterClose?.(mode));
  trackLeftBehindStop({
    decided: next.then((stop) => stop?.decided),
    settled: next.then((stop) => stop?.settled),
  });
}

function trackLeftBehindStop(stop: LeftBehindStop | undefined) {
  if (stop === undefined) return;
  // A rejected check must not hold back the next switch or a quit, so both are best effort here.
  const decided = bestEffort("stop the stack left behind", stop.decided);
  leftBehindDecided.add(decided);
  trackLeftBehindWork(bestEffort("stop the stack left behind", stop.settled));
  void decided.finally(() => {
    leftBehindDecided.delete(decided);
  });
}

function trackLeftBehindWork(work: Promise<unknown>) {
  leftBehindSettled.add(work);
  void work.finally(() => {
    leftBehindSettled.delete(work);
  });
}

/** Resolves once every left-behind check still running has decided, or null when none is. */
function leftBehindChecksDecided(): Promise<unknown> | null {
  if (leftBehindDecided.size === 0) return null;
  return drainAll(leftBehindDecided);
}

/** Waits for exits from the managed stack and their stops, or returns null when none is in flight. */
export function leftBehindStopSettled(): Promise<unknown> | null {
  if (leftBehindSettled.size === 0) return null;
  return drainAll(leftBehindSettled);
}

/** A stop may begin while another is being waited out, so the set is drained until it empties. */
async function drainAll(stops: Set<Promise<unknown>>): Promise<void> {
  while (stops.size > 0) await Promise.all([...stops]);
}

const setupContexts = new WeakMap<
  BrowserWindow,
  { owner: BrowserWindow | null; saved: DesktopSetup | null }
>();

function createSetupWindow() {
  setSetupAppearance(true);
  const icon = windowIcon();
  const win = new BrowserWindow({
    ...setupWindowOptions(process.platform, screen.getPrimaryDisplay().workAreaSize),
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: path.join(import.meta.dirname, "setup-preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      // A long pull runs while this window sits behind others; throttled timers would freeze it.
      backgroundThrottling: false,
    },
  });
  desktop.setupWindow = win;
  setupContexts.set(win, { owner: desktop.mainWindow, saved: desktop.currentSetup });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.once("closed", () => {
    if (desktop.setupWindow === win) {
      desktop.setupWindow = null;
      // Electron still has the closing widget registered for native theme changes.
      setImmediate(() => {
        if (desktop.setupWindow !== null) return;
        setSetupAppearance(false);
        refreshAppWindowBackground();
      });
    }
    // Closing setup without saving restores a connected session (Change Server cancel).
    restoreAppWindowAfterSetup();
  });
  void win.loadFile(path.join(import.meta.dirname, "setup.html"));
  markOnce("rk:main:setup-window-created");
  return win;
}
/** Keep other server windows usable while setup is open. */
export function showSetupWindow(error: string | null = null, cloud = false) {
  selectCloud = cloud;
  desktop.setupError = error;
  setSetupAppearance(true);

  let win: BrowserWindow;
  if (desktop.setupWindow !== null && !desktop.setupWindow.isDestroyed()) {
    // A save the page is awaiting answers with the error itself; reloading would drop what was typed.
    if ((cloud || error !== null) && !setupSaveInProgress) desktop.setupWindow.reload();
    win = desktop.setupWindow;
  } else {
    win = createSetupWindow();
  }
  if (
    desktop.mainWindow !== null &&
    !desktop.mainWindow.isDestroyed() &&
    !hasOtherServerWindow(desktop.mainWindow)
  )
    desktop.mainWindow.hide();
  win.show();
  win.focus();
  dismissSplash();
  return win;
}
/** The server window behind setup, which closing setup without saving brings back. */
function windowBehindSetup() {
  const win = desktop.mainWindow;
  return win === null || win.isDestroyed() || desktop.currentTargetUrl === null ? null : win;
}
function restoreAppWindowAfterSetup() {
  if (desktop.quitting) return;
  if (desktop.setupWindow !== null && !desktop.setupWindow.isDestroyed()) return;
  const win = windowBehindSetup();
  if (win === null) return;
  clearTimeout(desktop.warmWindowTimer);
  win.show();
  win.focus();
  if (!setupSaveInProgress) onAppReadyCallback?.();
}
/** Watch for a renderer crash until setup is persisted (or the switch is abandoned). */
function watchRendererUntilCommitted(win: BrowserWindow) {
  let crashed = false;
  const onGone = () => {
    crashed = true;
  };
  win.webContents.once("render-process-gone", onGone);
  return {
    failed: () => crashed || win.isDestroyed() || win.webContents.isCrashed(),
    dispose: () => {
      if (!win.isDestroyed()) win.webContents.removeListener("render-process-gone", onGone);
    },
  };
}
export function destroySetupWindow() {
  const setup = desktop.setupWindow;
  desktop.setupWindow = null;
  setSetupAppearance(false);
  refreshAppWindowBackground();
  if (setup !== null && !setup.isDestroyed()) setup.destroy();
}
type SetupIpcDeps = {
  userDataDir: string;
  appOpener: ReturnType<typeof createAppOpener>;
  probeServer: (
    rawUrl: string,
    signal?: AbortSignal,
    headers?: Record<string, string>,
  ) => Promise<DesktopReachability>;
  reconcileServerWindows: (owner?: BrowserWindow) => void;
  syncHostComputerAccess: () => void;
  commitPendingAppSwitch: (alongside: boolean) => void;
  commitServerSession: (win: BrowserWindow) => void;
  abandonPendingAppSwitch: (
    previousSetup: DesktopSetup | null,
    previousUrl: string | null,
  ) => "restored" | "kept";
  recoverFromCrashedSave: (
    previousSetup: DesktopSetup | null,
    previousUrl: string | null,
  ) => Promise<string>;
  stopStackLeftBehind: StopLeftBehind;
  /** Picks the stack This computer runs on, if launch left that open. */
  settleLocalStack: () => Promise<void>;
  /** Set only when this install has a pinned issuer. Absent keeps setup unchanged. */
  emailGate?: boolean;
  sendSignInCode?: (email: string) => Promise<FirstRunResult>;
  proveMailbox?: (staged: FirstRunCode) => Promise<FirstRunResult>;
  signInLocal?: (origin: string, staged: FirstRunCode) => Promise<FirstRunResult>;
  /** Runs once the app window is committed and setup is closed (e.g. pending deep link). */
  applyPendingLinks: () => void;
};

/** The setup window's IPC. The channel map keeps a connected server from calling any of it. */
export function registerSetupIpc({
  userDataDir,
  appOpener,
  probeServer,
  reconcileServerWindows,
  syncHostComputerAccess,
  commitPendingAppSwitch,
  commitServerSession,
  abandonPendingAppSwitch,
  recoverFromCrashedSave,
  stopStackLeftBehind,
  settleLocalStack,
  applyPendingLinks,
  emailGate = false,
  sendSignInCode,
  proveMailbox,
  signInLocal,
}: SetupIpcDeps) {
  let stagedCode: FirstRunCode | null = null;
  const emailError = (
    kind: Exclude<FirstRunResult, "ok"> | "invalid-email" | "invalid-code" | "missing",
  ) => {
    if (kind === "invalid-email") return t("Enter a valid email address.");
    if (kind === "invalid-code") return t("Enter the 6-digit code.");
    if (kind === "missing") return t("Enter the email code first.");
    if (kind === IDENTITY_EXCHANGE_REJECTED)
      return t("Could not finish signing in. Request a new code.");
    if (kind === "EMAIL_VERIFICATION_REQUIRED")
      return t("Email verification is required. Request a new code.");
    if (kind === REMOTE_DEVICE_CONFLICT)
      return t("Sign in with the email already linked to this device.");
    if (kind === REMOTE_DEVICE_REVOKED)
      return t("This device's access was revoked. Contact VNBot support.");
    return setupDiagnosticError(kind === "unreachable" && !net.isOnline() ? "offline" : kind);
  };

  onAppReadyCallback = () => {
    reconcileServerWindows();
    applyPendingLinks();
  };
  let activeSave: Promise<unknown> | null = null;
  pendingOpen = () => activeSave ?? appOpener.pending();
  const localStarts = new WeakSet<BrowserWindow>();
  checkAfterClose = stopStackLeftBehind;
  // Synchronous so the setup page has its language before it first paints.
  handleIpc("desktop.setup.locale", () => ({
    lang: desktopLocale(),
    dir: desktopDirection(),
    messages: desktopMessages(),
  }));
  const previews = new WeakMap<WebFrameMain, { report?: DesktopDiagnostics }>();
  handleIpc("desktop.setup.diagnostics", async (event, copy) => {
    const frame = event.senderFrame;
    if (!frame) return null;
    if (copy === true) {
      const report = previews.get(frame)?.report;
      if (!report) return null;
      clipboard.writeText(report.supportText);
      return report;
    }
    if (copy !== false) return null;
    const preview: { report?: DesktopDiagnostics } = {};
    previews.set(frame, preview);
    const stack = desktop.localStack;
    const report = desktopDiagnostics(
      stack instanceof NativeStackController ? await stack.diagnostics() : null,
      stack.state().phase === "failed",
    );
    if (!sentFrom("setup", event) || previews.get(frame) !== preview) return null;
    preview.report = report;
    return report;
  });
  handleIpc("desktop.setup.state", () => {
    const context = desktop.setupWindow && setupContexts.get(desktop.setupWindow);
    const resuming = context?.owner && localStarts.has(context.owner);
    return {
      defaultLocalUrl: desktop.localStack.webUrl(),
      cloudUrl: RAKAZO_CLOUD_URL,
      saved: selectCloud
        ? { mode: "existing" as const, serverUrl: PRODUCTION_PORTAL_ORIGIN }
        : resuming
          ? null
          : (context?.saved ?? desktop.currentSetup),
      selectCloud,
      firstRun:
        process.env.RAKAZO_FORCE_SETUP !== "picker" &&
        desktop.currentSetup === null &&
        desktop.currentTargetUrl === null &&
        !existsSync(path.join(userDataDir, SETUP_FILE_NAME)),
      canGoBack: windowBehindSetup() !== null,
      error: desktop.setupError ?? undefined,
      ...(emailGate ? { emailGate: true } : {}),
    };
  });

  handleIpc("desktop.setup.email.send", async (_event, email) => {
    if (!emailGate || sendSignInCode === undefined || typeof email !== "string") {
      return { ok: false, error: emailError("invalid-email") };
    }
    stagedCode = null;
    try {
      parseFirstRunEmail(email);
    } catch {
      return { ok: false, error: emailError("invalid-email") };
    }
    const kind = await sendSignInCode(email);
    return kind === "ok" ? { ok: true } : { ok: false, error: emailError(kind) };
  });

  handleIpc("desktop.setup.email.stage", (_event, email, code) => {
    if (!emailGate || typeof email !== "string" || typeof code !== "string") {
      return { ok: false, error: emailError("invalid-code") };
    }
    try {
      stagedCode = parseFirstRunCode(email, code);
      return { ok: true };
    } catch (error) {
      stagedCode = null;
      const kind =
        error instanceof Error && error.message === "invalid-email"
          ? "invalid-email"
          : "invalid-code";
      return { ok: false, error: emailError(kind) };
    }
  });

  handleIpc("desktop.setup.test", async (_event, url, headers) => {
    if (typeof url !== "string") return { ok: false, error: t("Enter a server address.") };
    const parsedHeaders = parseServerHeaders(headers ?? {});
    if (parsedHeaders === null) return { ok: false, error: t("Invalid custom headers") };
    return probeServer(url, undefined, parsedHeaders);
  });

  const saveFromSetup = (payload: unknown, alongside = false, submitted?: BrowserWindow | null) => {
    if (desktop.quitting || setupSaveInProgress || appOpener.busy())
      return Promise.resolve({ ok: false, error: t("A connection attempt is already running.") });
    const setup = parseSetupInput(payload);
    if (setup === null) {
      return Promise.resolve({
        ok: false,
        error: t(
          "Enter a valid server address. Public servers require HTTPS; a new local instance must use localhost.",
        ),
      });
    }
    const existing = windowForServer(setup.serverUrl);
    if (
      alongside &&
      existing &&
      existing !== desktop.mainWindow &&
      !existing.webContents.isCrashed()
    ) {
      revealSecondInstanceWindow(existing);
      return Promise.resolve({ ok: true });
    }
    // Editing setup belongs to the original window even after using another server.
    const owner = submitted && setupContexts.get(submitted)?.owner;
    if (owner && !owner.isDestroyed()) reconcileServerWindows(owner);
    const saving = saveSetup(setup, alongside || owner?.isDestroyed() === true, submitted);
    activeSave = saving;
    if (setup.mode === "existing") {
      trackLeftBehindWork(bestEffort("complete the server switch before quitting", saving));
    }
    return saving;
  };
  switchServer = async (payload, alongside) => {
    if (emailGate && !desktop.savedServers.includes(payload) && payload !== desktop.currentSetup) {
      const startup = (await readSavedSetup(userDataDir)).setup;
      if (startup?.mode !== "new" || payload.serverUrl !== startup.serverUrl) return { ok: false };
      return saveFromSetup(startup, alongside);
    }
    return saveFromSetup(payload, alongside);
  };
  handleIpc("desktop.setup.save", (_event, payload) =>
    saveFromSetup(payload, false, desktop.setupWindow),
  );

  async function saveSetup(
    setup: DesktopSetup,
    alongside: boolean,
    submitted?: BrowserWindow | null,
  ) {
    const finishSetup = () => {
      if (submitted && desktop.setupWindow === submitted) destroySetupWindow();
    };
    setupSaveInProgress = true;
    // The selected window can lag behind focus while the switch owns desktop state.
    syncHostComputerAccess();
    desktop.setupError = null;
    const previousSetup = desktop.currentSetup;
    const previousUrl = desktop.currentTargetUrl;
    try {
      // The left-behind checks of earlier switches settle first, or one could stop the stack chosen now.
      const deciding = leftBehindChecksDecided();
      if (deciding !== null) await deciding;

      // Only open the exact origin selected and authenticated by the managed stack.
      let openSetup = setup;
      if (setup.mode === "new") {
        const previousManagedUrl = desktop.localStack?.webUrl();
        await settleLocalStack();
        const currentManagedUrl = desktop.localStack.webUrl();
        const requestedUrl =
          desktop.localStack instanceof NativeStackController &&
          setup.serverUrl === previousManagedUrl
            ? currentManagedUrl
            : setup.serverUrl;
        let managedUrl = managedLocalOpenUrl(requestedUrl, currentManagedUrl);
        let ready = managedUrl !== null && (await desktop.localStack.matchesDesiredStack());
        // A confirmed page link can reopen a managed server stopped with its last window.
        if (managedUrl && !ready && alongside && !submitted && !desktop.quitting) {
          pendingClose = "new";
          await desktop.localStack.start();
          managedUrl = desktop.localStack.webUrl();
          ready = await desktop.localStack.matchesDesiredStack();
        }
        if (managedUrl === null || !ready || desktop.quitting) {
          return {
            ok: false,
            error: t("The app-managed VNBot services are not ready. Retry setup."),
          };
        }
        openSetup = { mode: "new", serverUrl: managedUrl };
      }

      if (emailGate && submitted !== undefined) {
        const pending = stagedCode;
        stagedCode = null;
        if (pending === null || sendSignInCode === undefined) {
          return { ok: false, error: emailError("missing") };
        }
        const kind =
          openSetup.mode === "new"
            ? await signInLocal?.(openSetup.serverUrl, pending)
            : await proveMailbox?.(pending);
        if (kind !== "ok") {
          return {
            ok: false,
            error: emailError(kind ?? "unreachable"),
          };
        }
      }

      // Opening a saved server alongside the current one is temporary. An explicit setup
      // submission still changes startup even if its original window closed during editing.
      const saved = alongside && !submitted ? null : await readSavedSetup(userDataDir);
      const restoreStartup = async () => {
        if (!saved) return;
        if (saved.setup) await writeSetup(userDataDir, saved.setup, saved.servers);
        else await clearSetup(userDataDir);
      };
      const existing = windowForServer(openSetup.serverUrl);
      const background = existing && existing !== desktop.mainWindow;
      if (
        background &&
        matchingServerWindow(openSetup) &&
        !existing.webContents.isCrashed() &&
        !isOfflineRecovering(existing)
      ) {
        const watch = watchRendererUntilCommitted(existing);
        try {
          if (saved)
            await writeSetup(
              userDataDir,
              openSetup,
              serversAfterSwitch(previousSetup, desktop.savedServers, openSetup),
            );
          if (!watch.failed()) {
            finishSetup();
            revealSecondInstanceWindow(existing);
            return { ok: true };
          }
          await restoreStartup();
        } catch {
          return {
            ok: false,
            error: t("Could not save setup. The previous instance was restored."),
          };
        } finally {
          watch.dispose();
        }
      }
      const reachability = await probeServer(openSetup.serverUrl, undefined, openSetup.headers);
      if (!reachability.ok) return { ok: false, error: reachability.error };

      // Open before persisting so a failed renderer load keeps the last working setup.
      desktop.currentSetup = openSetup;
      const opened = await appOpener.open(openSetup.serverUrl, alongside ? "alongside" : "switch");
      if (!opened) {
        desktop.currentSetup = previousSetup;
        // The opener reports why through showSetupWindow; hand it to the page as this answer.
        const detail = desktop.setupError;
        desktop.setupError = null;
        return {
          ok: false,
          error:
            detail ?? t("Could not open that server. The previous instance was left unchanged."),
        };
      }

      const appWindow = desktop.mainWindow;
      const rendererWatch =
        appWindow !== null && !appWindow.isDestroyed()
          ? watchRendererUntilCommitted(appWindow)
          : null;
      const previousServers = desktop.savedServers;
      const rollBack = async () => {
        desktop.savedServers = previousServers;
        await bestEffort("restore the startup server", restoreStartup());
        const message = await recoverFromCrashedSave(previousSetup, previousUrl);
        return { ok: false, error: message };
      };
      try {
        const servers = serversAfterSwitch(previousSetup, previousServers, openSetup);
        desktop.savedServers = saved ? await writeSetup(userDataDir, openSetup, servers) : servers;
        if (!rendererWatch || rendererWatch.failed()) return await rollBack();
        // Commit while the crash listener is still armed.
        commitPendingAppSwitch(alongside || Boolean(background));
        if (rendererWatch.failed()) return await rollBack();
        finishSetup();
        // Final check after setup closes — a crash in this gap still rolls back.
        if (rendererWatch.failed()) return await rollBack();
        // Only now is the switch final; a crash rollback above may restore the local server.
        if (appWindow) commitServerSession(appWindow);
        const left = pendingClose === "new" ? "new" : (previousSetup?.mode ?? pendingClose);
        if (pendingClose || submitted || !desktop.setupWindow || left === "new") {
          pendingClose = undefined;
          trackLeftBehindStop(stopStackLeftBehind(left));
        }
        return { ok: true };
      } catch {
        desktop.savedServers = previousServers;
        const outcome = abandonPendingAppSwitch(previousSetup, previousUrl);
        return {
          ok: false,
          error:
            outcome === "restored"
              ? t("Could not save setup. The previous instance was restored.")
              : t("Connected, but could not save setup for the next launch. Try Continue again."),
        };
      } finally {
        rendererWatch?.dispose();
      }
    } finally {
      activeSave = null;
      setupSaveInProgress = false;
      if (pendingClose) {
        serverWindowClosed(pendingClose);
        pendingClose = undefined;
      }
      // Focus events are deferred during the save, including when setup stays open on failure.
      reconcileServerWindows();
      syncHostComputerAccess();
      // Page links can target another committed window while an unrelated draft stays open.
      applyPendingLinks();
    }
  }

  handleIpc("desktop.setup.quit", () => {
    app.quit();
  });
  // Without a window to return to, closing setup would leave the app running with nothing open.
  handleIpc("desktop.setup.back", () => {
    if (windowBehindSetup() !== null) desktop.setupWindow?.close();
  });
  handleIpc("desktop.setup.openLink", async (_event, link) => {
    if (!isDesktopSetupLink(link)) return;
    // An x64 build under Rosetta still needs the Apple silicon installer.
    const arch = app.runningUnderARM64Translation ? "arm64" : process.arch;
    await shell.openExternal(dockerDownloadUrl(process.platform, arch));
  });
  handleIpc("desktop.setup.stack.state", () => desktop.localStack.state());
  handleIpc("desktop.setup.stack.start", async () => {
    const owner = desktop.setupWindow && setupContexts.get(desktop.setupWindow)?.owner;
    const deciding = leftBehindChecksDecided();
    if (deciding !== null) await deciding;
    await settleLocalStack();
    // Respond right away; the setup window polls `stack.state` until a terminal phase.
    const start = desktop.localStack.start();
    if (owner) {
      localStarts.add(owner);
      void bestEffort("start the local stack", start).finally(() => localStarts.delete(owner));
    }
    return desktop.localStack.state();
  });
}
