import path from "node:path";
import { app, dialog, shell } from "electron";
import { desktop } from "../desktop-state.js";
import { desktopLocale } from "../i18n.js";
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
export function registerAntigravity(userDataDir: string) {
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
}
