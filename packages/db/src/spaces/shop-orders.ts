import { randomBytes } from "node:crypto";
import type { Actor, OrderState } from "@rakazo/contracts";
import { OrderAmount } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../database/client.js";
import { readJsonColumn } from "../database/json-column.js";
import { customerChatWhere } from "./customer-chats.js";

const Details = z.object({
  items: z.array(
    z.object({
      product: z.string(),
      quantity: z.number().int().positive(),
      unitPrice: OrderAmount,
    }),
  ),
  note: z.string(),
});
export type ShopOrderDetails = z.infer<typeof Details>;
export function orderDetails(row: { id: string; details: unknown }) {
  return readJsonColumn(
    Details,
    row.details,
    { table: "shop_orders", column: "details", id: row.id },
    "reject",
  );
}

/** Caller holds the channel lock. A changed list price is a new quote. */
export async function openShopOrder(
  tx: Prisma.TransactionClient,
  chat: { id: string; spaceId: string; userId: string },
  total: number,
  details: ShopOrderDetails,
) {
  const key = {
    spaceId: chat.spaceId,
    userId: chat.userId,
    externalConversationId: chat.id,
    total,
    state: "waiting",
  };
  const waiting = await tx.shopOrder.findMany({ where: key });
  const existing = waiting.find(
    (row) => JSON.stringify(orderDetails(row)) === JSON.stringify(details),
  );
  return (
    existing ??
    tx.shopOrder.create({
      data: { ...key, id: `DH${randomBytes(6).toString("hex").toUpperCase()}`, details },
    })
  );
}

/** Marks the one entry that asks the owner to look for an order's money. */
export const paymentClaimKey = (code: string) => `paid:${code}`;

export async function setOrderState(
  db: PrismaClient | Prisma.TransactionClient,
  actor: Actor,
  input: { chatId: string; code: string; state: z.infer<typeof OrderState> },
) {
  const where = {
    id: input.code,
    externalConversationId: input.chatId,
    externalConversation: await customerChatWhere(db, actor),
  };
  const changed = await db.shopOrder.updateMany({ where, data: { state: input.state } });
  if (!changed.count) throw new ClientError("NOT_FOUND", "Order not found");
  // Whoever settles the order has answered the question whether its money came.
  if (input.state !== "waiting")
    await db.customerAction.updateMany({
      where: {
        externalConversation: where.externalConversation,
        externalConversationId: input.chatId,
        runId: paymentClaimKey(input.code),
        status: "pending",
      },
      data: { status: "skipped", decidedAt: new Date() },
    });
  return true;
}
