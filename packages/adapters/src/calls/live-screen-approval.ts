import type { Actor } from "@rakazo/contracts";
import { botAllowsUserComputer } from "@rakazo/contracts";
import type { LiveScreenTarget } from "@rakazo/contracts/voice-live";
import type { ActionApprovalRule } from "@rakazo/core";
import { ClientError, resolveActionApprovalForTools } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { listApprovalRules } from "@rakazo/db";
import {
  hasScreenControl,
  USER_COMPUTER_SCREEN_TOOLS,
} from "../computers/host/user-computer-tools.js";
import type { UserDeviceGateway } from "../computers/host/user-device-protocol.js";

export class LiveScreenDenied extends ClientError {
  constructor() {
    super("FORBIDDEN", "Live control is unavailable on this computer.");
  }
}

export async function liveScreenApprovalId(
  prisma: PrismaClient,
  devices: UserDeviceGateway,
  actor: Actor,
  botId: string | undefined,
  target: LiveScreenTarget,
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
          select: { id: true, disabledBuiltinTools: true },
        }),
    devices.connected(actor.userId, deviceId),
    devices.pairedSince(actor.userId, deviceId),
    listApprovalRules(prisma, actor),
  ]);
  if (
    (botId !== undefined &&
      (!bot ||
        !botAllowsUserComputer(bot.disabledBuiltinTools) ||
        [...USER_COMPUTER_SCREEN_TOOLS].some((tool) =>
          bot.disabledBuiltinTools?.includes(tool),
        ))) ||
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
  // Session permission comes from the desktop liveGrant (verified before opening audio)
  // and per-action confirmations inside the live session.
  return target.liveGrant;
}
