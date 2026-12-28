import { isLoopbackHost } from "@rakazo/contracts/network-host";
import { bestEffort } from "@rakazo/logging";
import type { RouterContext } from "./routes/context.js";

function remoteZoneFromPortal(portalOrigin: string | undefined): string | null {
  if (!portalOrigin) return null;
  try {
    const url = new URL(portalOrigin);
    if (url.protocol !== "https:") return null;
    return url.hostname.startsWith("app.") ? url.hostname.slice(4) : url.hostname;
  } catch {
    return null;
  }
}

/** Resolves the public origin for share links, preferring a remote-enabled host over localhost. */
export async function resolveShareWebOrigin(
  deps: Pick<RouterContext["deps"], "env" | "localDeviceId" | "remoteRegistry">,
): Promise<string> {
  const zone = remoteZoneFromPortal(deps.env.remotePortalOrigin);
  if (!deps.localDeviceId || !deps.remoteRegistry || !zone) return deps.env.webOrigin;
  const listed = await bestEffort("resolve remote share origin", deps.remoteRegistry.list());
  const device = listed?.portal.devices.find((item) => item.deviceId === deps.localDeviceId);
  if (!device?.remoteEnabled || !/^h[a-f0-9]{32}$/.test(device.logicalHost)) {
    return deps.env.webOrigin;
  }
  return `https://${device.logicalHost}.${zone}`;
}

/**
 * Where an organization invitation opens: the server's own domain when its owner set one, else the
 * computer's remote address while that is on. A personal computer with neither keeps its local one.
 */
export async function resolveInvitationOrigin(
  deps: Parameters<typeof resolveShareWebOrigin>[0],
): Promise<string> {
  const { webOrigin } = deps.env;
  return isLoopbackHost(new URL(webOrigin).hostname) ? resolveShareWebOrigin(deps) : webOrigin;
}
