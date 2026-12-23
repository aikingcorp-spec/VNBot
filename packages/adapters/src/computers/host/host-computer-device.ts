import type { PrismaClient } from "@rakazo/db";
import { machineOwnerUserId } from "@rakazo/db";
import { sandboxKindCapabilities } from "../sandbox/sandbox-kind-capabilities.js";
import type { HostComputerEnvironment, HostComputerRequest } from "./host-computer-protocol.js";
import { managedLoopbackHost } from "./host-computer-protocol.js";
import { HostComputerSandbox } from "./host-computer-sandbox.js";
import { UserDeviceOfflineError } from "./user-device-gateway.js";
import type { UserDevice, UserDeviceGateway } from "./user-device-protocol.js";

export const HOST_COMPUTER_DEVICE_ID = "this-computer";

/**
 * On the desktop app's own server, "Let bots use this computer" enables the owner's bots.
 * This also offers its apps to the owner's own runs, through the same screen tools and per-app
 * approval as a paired computer. Its commands already run as the bot's computer, so only the
 * screen goes this way.
 */
export function withHostComputerScreen(
  devices: UserDeviceGateway | undefined,
  options: { prisma: PrismaClient; sandboxKind: string; url?: string; token?: string },
): UserDeviceGateway | undefined {
  const { prisma, url, token } = options;
  const nativeBridge = managedLoopbackHost({ url, token });
  if (
    (!sandboxKindCapabilities(options.sandboxKind).offersHostComputer &&
      !(options.sandboxKind === "none" && nativeBridge)) ||
    !url ||
    !token
  )
    return devices;
  const host = new HostComputerSandbox(nativeBridge?.url ?? url, nativeBridge?.token ?? token);
  // Kept from the last answer, so a missed one leaves it listed as offline rather than unpaired:
  // runs offer its tools by what is listed, and that must not change while access stays on.
  // Forgotten whenever access is found off, so a new access period lists it only once it answers.
  let lastHost: { userId: string; platform: string } | undefined;

  // Only use remembered approvals while local access is on.
  async function enabledSince(userId: string) {
    if (nativeBridge) {
      const ownerId = await machineOwnerUserId(prisma);
      if (!ownerId || ownerId !== userId) return null;
    }
    const settings = await prisma.deploymentSettings.findUnique({
      where: { id: "default" },
      select: { computerHost: true, computerHostEnabledAt: true, updatedAt: true },
    });
    if (settings?.computerHost !== "this-mac") return null;
    // No stamp yet: count from the last settings write, as approvals did before this column.
    return settings.computerHostEnabledAt ?? settings.updatedAt;
  }

  async function hostDevice(userId: string): Promise<UserDevice | null> {
    if (!(await enabledSince(userId))) {
      if (lastHost?.userId === userId) lastHost = undefined;
      return null;
    }
    try {
      let environment: HostComputerEnvironment | undefined;
      for await (const value of host.stream<HostComputerEnvironment>(
        { method: "environment", botId: HOST_COMPUTER_DEVICE_ID },
        AbortSignal.timeout(5_000),
      ))
        environment = value;
      if (environment) lastHost = { userId, platform: environment.platform };
      return environment
        ? {
            deviceId: HOST_COMPUTER_DEVICE_ID,
            name: "This computer",
            platform: environment.platform,
            screenOnly: true,
          }
        : null;
    } catch {
      // The desktop app is closed or access was revoked on it.
      return null;
    }
  }

  return {
    async connected(userId, deviceId) {
      if (deviceId === HOST_COMPUTER_DEVICE_ID) return hostDevice(userId);
      const paired = await devices?.connected(userId, deviceId);
      return paired ?? (deviceId === undefined ? hostDevice(userId) : null);
    },
    async list(userId) {
      const paired = (await devices?.list(userId)) ?? [];
      const local = await hostDevice(userId);
      const platform =
        local?.platform ?? (lastHost?.userId === userId ? lastHost.platform : undefined);
      return platform
        ? [
            ...paired,
            {
              deviceId: HOST_COMPUTER_DEVICE_ID,
              name: "This computer",
              platform,
              connected: Boolean(local),
              screenOnly: true,
              bound: Boolean(local) && !paired.some((device) => device.bound),
            },
          ]
        : paired;
    },
    async pairedSince(userId, deviceId) {
      if (deviceId === HOST_COMPUTER_DEVICE_ID) return enabledSince(userId);
      if (deviceId !== undefined) return devices?.pairedSince(userId, deviceId) ?? null;
      return (await devices?.pairedSince(userId)) ?? enabledSince(userId);
    },
    // Its approvals outlast a pause, so one given for a computer removed since must not count here.
    async approvalDevice(userId) {
      return (await devices?.pairedSince(userId)) ? undefined : HOST_COMPUTER_DEVICE_ID;
    },
    async *request<T>(
      userId: string,
      request: HostComputerRequest,
      signal: AbortSignal,
      deviceId?: string,
    ): AsyncIterable<T> {
      if (deviceId !== HOST_COMPUTER_DEVICE_ID) {
        if (!devices) throw new UserDeviceOfflineError();
        yield* devices.request<T>(userId, request, signal, deviceId);
        return;
      }
      if (
        request.method !== "screenSession" &&
        request.method !== "screenCheck" &&
        request.method !== "screenObserve" &&
        request.method !== "screenAct" &&
        request.method !== "screenWatch"
      )
        throw new Error("Only screen control reaches this computer this way");
      if (!(await enabledSince(userId))) throw new UserDeviceOfflineError();
      yield* host.stream<T>(request, signal);
    },
  };
}
