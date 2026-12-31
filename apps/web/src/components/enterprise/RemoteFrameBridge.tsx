// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { bestEffort } from "@rakazo/logging/best-effort";
import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { loadRemoteEntry } from "../../lib/enterprise/load-remote-entry";
import { remoteFramePage, setPinnedRemotePortalOrigin } from "../../lib/enterprise/remote-frame";

/** Only the local server's pinned portal may receive navigation, never cookies or tokens. */
export function RemoteFrameBridge({ authenticated }: { authenticated: boolean }) {
  const [portal, setPortal] = useState<string | null>(null);
  const { pathname, search } = useLocation();
  useEffect(() => {
    if (window.parent === window) return;
    let active = true;
    void bestEffort(
      "load the pinned remote portal",
      loadRemoteEntry().then((value) => {
        if (
          !value ||
          typeof value !== "object" ||
          !("portalOrigin" in value) ||
          typeof value.portalOrigin !== "string"
        )
          return;
        const url = new URL(value.portalOrigin);
        if (active && url.protocol === "https:" && url.origin === value.portalOrigin) {
          setPinnedRemotePortalOrigin(url.origin);
          setPortal(url.origin);
        }
      }),
    );
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!portal) return;
    const path = pathname + search;
    if (authenticated && remoteFramePage(path))
      window.parent.postMessage({ type: "vnbot.remote.navigation", path }, portal);
    else if (!authenticated && pathname === "/sign-in")
      window.parent.postMessage({ type: "vnbot.remote.signed-out" }, portal);
  }, [portal, pathname, search, authenticated]);
  return null;
}
