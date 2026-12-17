import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { ANTIGRAVITY_CLI_PROVIDER_ID } from "@rakazo/adapters/antigravity-provider-id";
import { app, dialog, shell } from "electron";
import { desktop } from "../desktop-state.js";
import { t } from "../i18n.js";
import { handleIpc, sentFrom } from "../ipc/ipc.js";
import { CURRENT_NATIVE_DIRECTORY } from "../native-postgres-layout.js";
import { installAntigravity, loginAntigravity } from "./antigravity.js";
import { NativeStackController } from "./native-stack.js";
export function showComputerNotice(options: Electron.MessageBoxOptions) {
  const win = desktop.mainWindow;
  return win && !win.isDestroyed()
    ? dialog.showMessageBox(win, options)
    : dialog.showMessageBox(options);
}
/** Installs and signs in the one CLI model provider this app can set up without a terminal. */
export function registerCliSignIn(userDataDir: string) {
  let signingIn: ReturnType<typeof loginAntigravity> | undefined;
  let installing = false;
  let cancelled = false;
  handleIpc("desktop.cliSignIn", async (event, provider, action, code) => {
    if (provider !== ANTIGRAVITY_CLI_PROVIDER_ID) return "unavailable";
    const stack = desktop.localStack;
    const local = () =>
      stack instanceof NativeStackController &&
      desktop.localStack === stack &&
      stack.state().phase === "ready" &&
      sentFrom("app", event) &&
      event.senderFrame?.origin === new URL(stack.webUrl()).origin;
    const dir = process.env.LOCALAPPDATA;
    if (!local()) return "unavailable";
    const windows = process.platform === "win32";
    const installed = path.join(homedir(), ".local", "bin", "agy");
    if (windows) {
      if (!dir) return "unavailable";
    } else {
      if (process.platform !== "linux" && process.platform !== "darwin") return "unavailable";
      try {
        accessSync(installed, constants.X_OK);
        if (!statSync(installed).isFile()) return "unavailable";
      } catch {
        return "unavailable";
      }
    }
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
    // A failed install or sign-in rejects, so the page logs why and shows it failed.
    try {
      const answer = await showComputerNotice({
        type: "question",
        title: "Antigravity",
        message: t("Install Google Antigravity CLI if needed and sign in on this computer?"),
        detail: t("Bots on this server may use your Google account and quota."),
        buttons: [t("Continue"), t("Cancel")],
        cancelId: 1,
        defaultId: 1,
      });
      if (answer.response !== 0 || cancelled || !local()) return "cancelled";
      const exe =
        windows && dir
          ? await installAntigravity(path.join(dir, "agy", "bin"), process.arch)
          : installed;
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
    } finally {
      installing = false;
    }
  });
  app.on("before-quit", () => signingIn?.cancel());
}
