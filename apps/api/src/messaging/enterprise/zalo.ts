// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { ClientError } from "@rakazo/core";
import { pluginEnvironment } from "../../env.js";
import type { RouterContext } from "../../routes/context.js";

export function zaloRoutes({ deps, authed }: RouterContext) {
  const channel = () => {
    if (!deps.zalo) throw new ClientError("SERVICE_UNAVAILABLE", "Connection unavailable");
    return deps.zalo;
  };
  const zalo = authed.messaging.zalo;
  return {
    list: zalo.list.handler(({ context }) =>
      channel().list(
        context.actor,
        deps.billing ||
          deps.issueRemoteEnter ||
          deps.remoteAccess ||
          pluginEnvironment().hostedDeployment
          ? "cloud"
          : deps.env?.desktopHostChoiceEnabled
            ? "desktop"
            : "self-host",
      ),
    ),
    begin: zalo.begin.handler(({ context, input }) => channel().begin(context.actor, input)),
    submit: zalo.submit.handler(({ context, input }) => channel().submit(context.actor, input)),
    pollQr: zalo.pollQr.handler(({ context, input }) =>
      channel().pollQr(context.actor, input.connectionId),
    ),
    reconnect: zalo.reconnect.handler(({ context, input }) =>
      channel().reconnect(context.actor, input.connectionId),
    ),
    disconnect: zalo.disconnect.handler(({ context, input }) =>
      channel().disconnect(context.actor, input.connectionId),
    ),
    changeBot: zalo.changeBot.handler(({ context, input }) =>
      channel().changeBot(context.actor, input.connectionId, input.botId),
    ),
    setAudience: zalo.setAudience.handler(({ context, input }) =>
      channel().setAudience(context.actor, input),
    ),
  };
}
