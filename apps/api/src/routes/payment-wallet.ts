import { ORPCError } from "@orpc/server";
import { PaymentWalletRequestRejected } from "@rakazo/adapter-kit";
import type { PaymentWalletDeps } from "@rakazo/adapters";
import {
  connectPaymentWallet,
  disconnectPaymentWallet,
  paymentWalletStatus,
} from "@rakazo/adapters";
import { accountPreferencesChangesScope, recordSecurityEvent } from "@rakazo/db";
import { paymentWalletConnectedEvent } from "../auth/security-audit.js";
import type { RouterContext } from "./context.js";

export function paymentWalletRoutes(ctx: RouterContext) {
  const { deps, authed } = ctx;
  const changed = (userId: string) =>
    deps.events.publishSpaceChange?.(accountPreferencesChangesScope(userId), "preferences");
  const wallet: PaymentWalletDeps = {
    prisma: deps.prisma,
    secretStore: deps.secrets,
    jobs: deps.jobs,
    paymentWallet: deps.paymentWallet,
  };
  return {
    paymentWallet: {
      status: authed.paymentWallet.status.handler(({ context }) =>
        paymentWalletStatus(wallet, context.actor, {
          onConnected: async () => {
            await recordSecurityEvent(paymentWalletConnectedEvent(context.actor));
            await changed(context.actor.userId);
          },
        }),
      ),
      connect: authed.paymentWallet.connect.handler(async ({ context }) => {
        if (!deps.paymentWallet) throw new ORPCError("NOT_FOUND");
        try {
          return await connectPaymentWallet(wallet, context.actor);
        } catch (error) {
          if (error instanceof PaymentWalletRequestRejected)
            throw new ORPCError("BAD_REQUEST", { message: error.message });
          throw error;
        }
      }),
      disconnect: authed.paymentWallet.disconnect.handler(async ({ context }) => {
        const result = await disconnectPaymentWallet(wallet, context.actor);
        await changed(context.actor.userId);
        return result;
      }),
    },
  };
}
