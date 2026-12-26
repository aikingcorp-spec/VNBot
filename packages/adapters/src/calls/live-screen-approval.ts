import type { Actor } from "@rakazo/contracts";
import type { LiveScreenTarget } from "@rakazo/contracts/voice-live";
import type { ActionApprovalRule } from "@rakazo/core";
import { ClientError, resolveActionApprovalForTools } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { listApprovalRules } from "@rakazo/db";
import {
  hasScreenControl,
  USER_COMPUTER_SCREEN_TOOLS,
  userComputerAppName,
} from "../computers/host/user-computer-tools.js";
import type { UserDeviceGateway } from "../computers/host/user-device-protocol.js";
import { screenApprovalId } from "../runs/tools/run-tools-user-computer.js";

export class LiveScreenDenied extends ClientError {
  constructor(standalone = false) {
    super(
      "FORBIDDEN",
      standalone
        ? "Live control is unavailable on this computer."
        : "Allow this app in a bot chat before using live control.",
    );
  }
}

export async function liveScreenApprovalId(
  prisma: PrismaClient,
  devices: UserDeviceGateway,
  actor: Actor,
  botId: string | undefined,
  target: LiveScreenTarget,
  approvalId?: string,
) {
  const { app, deviceId } = target;
  if ((!app && botId !== undefined) || app.length > 200 || !deviceId || deviceId.length > 64)
    return;
  const [bot, device, pairedSince, rules] = await Promise.all([
    botId === undefined
      ? undefined
      : prisma.bot.findFirst({
          where: {
            id: botId,
            userId: actor.userId,
            spaceId: actor.spaceId,
            conversationMode: "private",
          },
          select: { id: true },
        }),
    devices.connected(actor.userId, deviceId),
    devices.pairedSince(actor.userId, deviceId),
    listApprovalRules(prisma, actor),
  ]);
  if (
    (botId !== undefined && !bot) ||
    !device ||
    device.deviceId !== deviceId ||
    !hasScreenControl(device.platform) ||
    !pairedSince
  )
    return;
  const resolved = resolveActionApprovalForTools({
    tools: [...USER_COMPUTER_SCREEN_TOOLS].map((name) => ({ name })),
    rules: rules as ActionApprovalRule[],
  });
  if (resolved.decision === "deny") return;
  // Standalone permission comes from the live desktop session, checked before opening audio.
  if (botId === undefined) return target.liveGrant;
  if (device.platform === "darwin")
    return screenApprovalId(
      prisma,
      actor,
      pairedSince,
      { bundleId: app },
      { deviceId, approvalId },
    );
  if (userComputerAppName(app) !== app) return;
  return screenApprovalId(prisma, actor, pairedSince, app.toLowerCase(), { deviceId, approvalId });
}
