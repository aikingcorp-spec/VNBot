import type { DesktopCliSignInAction, DesktopCliSignInStatus } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useMemo, useState } from "react";
import { oauthPageOf } from "../../lib/platform/desktop";
import { useSpaceRpc } from "../../lib/query/space-rpc";

/** Reserve a tab in the click handler. The server may need to install the CLI before it returns the link. */
export function useAntigravitySignIn(enabled: boolean) {
  const rpc = useSpaceRpc();
  const [googleUrl, setGoogleUrl] = useState<string>();
  const setup = useMemo(() => {
    if (!enabled) return undefined;
    const cancelLogin = (loginId: string) =>
      bestEffort(
        "cancel Antigravity sign-in",
        rpc.models.antigravitySignIn({ action: "cancel", loginId }),
      );
    let current: string | undefined;
    let abandoned: string | undefined;
    let pending: Window | null = null;
    return async (
      provider: string,
      action: DesktopCliSignInAction,
      code?: string,
    ): Promise<DesktopCliSignInStatus> => {
      if (provider !== "antigravity-cli") return "unavailable";
      if (action === "available") return "available";
      setGoogleUrl(undefined);
      if (action === "cancel") {
        const loginId = current;
        current = undefined;
        pending?.close();
        pending = null;
        if (loginId) await cancelLogin(loginId);
        return "cancelled";
      }
      if (action === "submit") {
        const loginId = current;
        if (!loginId || !code) return "failed";
        try {
          const result = await rpc.models.antigravitySignIn({ action, loginId, code });
          return result.status === "done" ? "done" : "failed";
        } catch {
          // A lost submit may have left the host waiting for this exact attempt.
          if (current === loginId && !(await cancelLogin(loginId))) abandoned = loginId;
          return "failed";
        } finally {
          if (current === loginId) current = undefined;
        }
      }
      if (current) return "failed";
      const loginId = crypto.randomUUID();
      current = loginId;
      try {
        try {
          pending = window.open("about:blank", "_blank");
          if (pending) pending.opener = null;
        } catch {
          pending?.close();
          pending = null;
        }
        if (abandoned) {
          if (!(await cancelLogin(abandoned))) throw new Error("Unable to cancel previous sign-in");
          abandoned = undefined;
          if (current !== loginId) return "cancelled";
        }
        const result = await rpc.models.antigravitySignIn({ action: "start", loginId });
        if (current !== loginId) return "cancelled";
        if (result.status === "done") {
          current = undefined;
          return "done";
        }
        const page = result.status === "code" ? oauthPageOf(result.url) : null;
        if (
          page?.kind !== "external" ||
          page.url.origin !== "https://accounts.google.com" ||
          page.url.pathname !== "/o/oauth2/auth" ||
          !page.url.searchParams.get("redirect_uri")?.startsWith("https://antigravity.google/")
        )
          throw new Error("Invalid sign-in page");
        setGoogleUrl(page.url.href);
        if (pending && !pending.closed) {
          try {
            pending.location.replace(page.url.href);
            pending = null;
          } catch {
            pending?.close();
            pending = null;
          }
        }
        return "code";
      } catch {
        if (current === loginId) {
          current = undefined;
          void cancelLogin(loginId);
        }
        return "failed";
      } finally {
        if (!current) {
          pending?.close();
          pending = null;
        }
      }
    };
  }, [rpc, enabled]);
  return { setup, googleUrl };
}
