import { customerActionJob } from "@rakazo/adapter-kit";
import { sendApprovedTransfer, sendCustomerAction } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import {
  customerChatWhere,
  editableCustomerChannel,
  listCustomerActions,
  listCustomerChannels,
  listShopPages,
  rememberCustomerAnswer,
  saveCustomerCare,
  setOrderState,
  setShopAnswering,
} from "@rakazo/db";
import type { RouterContext } from "../routes/context.js";

/** How the shop's bot looks after customers, and what waits for the shop's owner. */
export function customerCareRoutes({ deps, authed }: Pick<RouterContext, "deps" | "authed">) {
  const { prisma } = deps;
  const { customers } = authed.messaging;
  const changed = async ({ spaceId }: Actor) => {
    await deps.events.publishSpaceChange?.(spaceId, "integrations");
  };
  const gone = () => new ClientError("CONFLICT", "This was already decided.");
  return {
    channels: customers.channels.handler(({ context }) =>
      listCustomerChannels(prisma, context.actor),
    ),
    saveCare: customers.saveCare.handler(async ({ context, input }) => {
      const saved = await saveCustomerCare(prisma, context.actor, input.channelId, input.care);
      await changed(context.actor);
      return saved;
    }),
    setOrderState: customers.setOrderState.handler(async ({ context, input }) => {
      await setOrderState(prisma, context.actor, input);
      await changed(context.actor);
      return true;
    }),
    setAnswering: customers.setAnswering.handler(async ({ context, input }) => {
      const channels = await setShopAnswering(prisma, context.actor, input.on);
      await changed(context.actor);
      return channels;
    }),
    actions: customers.actions.handler(({ context }) => listCustomerActions(prisma, context.actor)),
    decide: customers.decide.handler(async ({ context, input }) => {
      const { actor } = context;
      const [action] = await listCustomerActions(prisma, actor, input.actionId);
      if (!action) throw new ClientError("NOT_FOUND", "Request not found");
      // Who answers a new customer is chosen on the chat; there is nothing here to send.
      if (action.status !== "pending" || action.kind === "new_customer") throw gone();
      const text = input.text ?? action.text ?? undefined;
      const transfer = Boolean(action.orderCode || input.transferVnd);
      const teach =
        !transfer && input.send && input.remember && text
          ? await editableCustomerChannel(prisma, actor, action.channelId)
          : null;
      const replyAuthorUserId = input.text && input.text !== action.text ? actor.userId : undefined;
      const mine = {
        id: action.id,
        externalConversation: await customerChatWhere(prisma, actor),
        status: "pending",
      };
      if (!input.send) {
        const declined = await prisma.customerAction.updateMany({
          where: mine,
          data: { status: "declined", decidedAt: new Date() },
        });
        if (declined.count !== 1) throw gone();
      } else if (transfer) {
        const delivery = deps.messagingDelivery;
        if (!delivery) throw new ClientError("SERVICE_UNAVAILABLE", "Connection unavailable");
        await sendApprovedTransfer({ prisma, delivery }, actor, {
          chatId: action.chatId,
          actionId: action.id,
          amount: input.transferVnd,
        });
      } else if (action.kind === "follow_up" && action.dueAt) {
        const dueAt = new Date(action.dueAt);
        if (!text) throw new ClientError("BAD_REQUEST", "Write what to send.");
        await prisma.$transaction(async (tx) => {
          const scheduled = await tx.customerAction.updateMany({
            where: mine,
            data: { status: "scheduled", decidedAt: new Date(), text, replyAuthorUserId },
          });
          if (scheduled.count !== 1) throw gone();
          await deps.jobs.enqueueIn(tx, customerActionJob(action.id, dueAt));
        });
      } else {
        const delivery = deps.messagingDelivery;
        if (!delivery) throw new ClientError("SERVICE_UNAVAILABLE", "Connection unavailable");
        if (!text && !action.fileName && !action.pictureId)
          throw new ClientError("BAD_REQUEST", "Write what to send.");
        if (
          !(await sendCustomerAction(
            { prisma, delivery },
            action.id,
            "pending",
            text,
            replyAuthorUserId,
          ))
        )
          throw gone();
      }
      if (teach && text) {
        // The bot's own question comes first, then what this one customer needs. A held reply has
        // the customer's whole message.
        const asked = action.kind === "reply" ? action.summary : action.summary.split("\n")[0]!;
        const question = asked.slice(0, 500);
        await rememberCustomerAnswer(prisma, actor, teach, {
          question,
          answer: text.slice(0, 2_000),
        });
      }
      await changed(actor);
      return (await listCustomerActions(prisma, actor, action.id))[0]!;
    }),
    pages: customers.pages.handler(({ context }) => listShopPages(prisma, context.actor)),
    pinPage: customers.pinPage.handler(async ({ context, input }) => {
      const { actor } = context;
      const pinned = await prisma.page.updateMany({
        where: { id: input.pageId, spaceId: actor.spaceId, userId: actor.userId },
        data: { shopPinnedAt: input.pinned ? new Date() : null },
      });
      if (pinned.count !== 1) throw new ClientError("NOT_FOUND", "Page not found");
      await changed(actor);
      return listShopPages(prisma, actor);
    }),
  };
}
