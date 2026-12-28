import { withAbort } from "@rakazo/core";
import { app, BrowserWindow, dialog } from "electron";
import { desktop } from "../desktop-state.js";
import { t } from "../i18n.js";
import { reportDesktopError } from "../system/monitoring.js";

// Allow the worker's save deadline plus time for retrying and stopping the database.
const NATIVE_SHUTDOWN_TIMEOUT_MS = 7 * 60_000;

async function withNativeShutdownProgress<T>(waiting: Promise<T>, showProgress: boolean) {
  const closeDialog = new AbortController();
  const show = showProgress
    ? setTimeout(() => {
        void dialog
          .showMessageBox({
            type: "info",
            title: "VNBot",
            message: t("VNBot is saving work on this computer…"),
            detail: t("VNBot will close this message when it finishes."),
            signal: closeDialog.signal,
          })
          .catch((error: unknown) => reportDesktopError(error, "desktop.menu"));
      }, 3_000)
    : undefined;
  try {
    return await withAbort(waiting, AbortSignal.timeout(NATIVE_SHUTDOWN_TIMEOUT_MS));
  } finally {
    clearTimeout(show);
    closeDialog.abort();
  }
}

export async function prepareNativeUpdate(stop: () => Promise<unknown>): Promise<string | null> {
  try {
    await withNativeShutdownProgress(stop(), true);
    return null;
  } catch (error) {
    reportDesktopError(error, "desktop.update");
    return t("VNBot could not stop work on this computer. The update is ready to try again.");
  }
}

let finishingQuit = false;

export function resumeAfterShutdown(waiting: Promise<unknown>, nativeRunning: boolean) {
  if (finishingQuit) return;
  finishingQuit = true;
  const visible = BrowserWindow.getAllWindows().filter((window) => window.isVisible());
  for (const window of visible) window.hide();
  const finished = nativeRunning
    ? withNativeShutdownProgress(waiting, process.platform === "win32")
    : waiting;
  void finished.then(
    () => {
      finishingQuit = false;
      app.quit();
    },
    (error: unknown) => {
      finishingQuit = false;
      desktop.quitting = false;
      reportDesktopError(error, "desktop.menu");
      for (const window of visible) if (!window.isDestroyed()) window.show();
      void dialog
        .showMessageBox({
          type: "warning",
          message: t("VNBot could not stop work on this computer. Try again."),
        })
        .catch((dialogError: unknown) => reportDesktopError(dialogError, "desktop.menu"));
    },
  );
}
