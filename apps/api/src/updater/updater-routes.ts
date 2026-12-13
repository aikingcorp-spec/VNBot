import { ORPCError } from "@orpc/server";
import { machineOwnerUserId } from "@rakazo/db";
import { requireAdmin } from "../auth/admins.js";
import {
  applyInstalledProduct,
  checkInstalledProduct,
  installedProductStatus,
  publishRun,
  UpdateNotConfigured,
} from "../product-update.js";
import type { RouterContext } from "../routes/context.js";
import { createUpdaterClient } from "./updater-client.js";

export function updaterRoutes({ deps, authed }: RouterContext) {
  const updater = createUpdaterClient({
    updaterUrl: deps.env?.updaterUrl,
    updaterToken: deps.env?.updaterToken,
    revision: deps.env?.gitSha,
  });

  return {
    sidecarUpdater: {
      status: authed.sidecarUpdater.status.handler(async ({ context }) => {
        await requireAdmin(deps, context.actor.userId);
        const status = await updater.status();
        return { ...status, lastRun: status.lastRun && publishRun(status.lastRun) };
      }),
      check: authed.sidecarUpdater.check.handler(async ({ context }) => {
        await requireAdmin(deps, context.actor.userId);
        return updater.check();
      }),
      apply: authed.sidecarUpdater.apply.handler(async ({ context }) => {
        await requireAdmin(deps, context.actor.userId);
        return updater.apply();
      }),
    },
    updater: {
      status: authed.updater.status.handler(async ({ context }) => {
        if ((await machineOwnerUserId(deps.prisma)) !== context.actor.userId)
          throw new ORPCError("FORBIDDEN");
        return installedProductStatus(
          { revision: deps.env?.gitSha ?? null, compose: Boolean(deps.env?.runningInCompose) },
          deps.productUpdate ?? null,
        );
      }),
      check: authed.updater.check.handler(async ({ context }) => {
        if ((await machineOwnerUserId(deps.prisma)) !== context.actor.userId)
          throw new ORPCError("FORBIDDEN");
        return checkInstalledProduct(deps.productUpdate ?? null);
      }),
      apply: authed.updater.apply.handler(async ({ context }) => {
        if ((await machineOwnerUserId(deps.prisma)) !== context.actor.userId)
          throw new ORPCError("FORBIDDEN");
        try {
          return await applyInstalledProduct(deps.productUpdate ?? null);
        } catch (error) {
          if (error instanceof UpdateNotConfigured) throw new ORPCError("FORBIDDEN");
          throw new ORPCError("INTERNAL_SERVER_ERROR", {
            message: "The update could not be completed.",
          });
        }
      }),
    },
  };
}
