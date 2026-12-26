import { withAbort } from "@rakazo/core";
import { dialog } from "electron";
import { t } from "../i18n.js";
import { reportDesktopError } from "../system/monitoring.js";

// Allow the worker's save deadline plus time for retrying and stopping the database.
export const NATIVE_SHUTDOWN_TIMEOUT_MS = 7 * 60_000;

export async function withNativeShutdownProgress<T>(waiting: Promise<T>) {
  const closeDialog = new AbortController();
  const show = setTimeout(() => {
    void dialog
      .showMessageBox({
        type: "info",
        title: "VNBot",
        message: t("VNBot is saving work on this computer…"),
        detail: t("VNBot will close this message when it finishes."),
        signal: closeDialog.signal,
      })
      .catch(() => undefined);
  }, 3_000);
  try {
    return await withAbort(waiting, AbortSignal.timeout(NATIVE_SHUTDOWN_TIMEOUT_MS));
  } finally {
    clearTimeout(show);
    closeDialog.abort();
  }
}

export async function prepareNativeUpdate(stop: () => Promise<unknown>): Promise<string | null> {
  try {
    await withNativeShutdownProgress(stop());
    return null;
  } catch (error) {
    reportDesktopError(error, "desktop.update");
    return t("VNBot could not stop work on this computer. The update is ready to try again.");
  }
}
