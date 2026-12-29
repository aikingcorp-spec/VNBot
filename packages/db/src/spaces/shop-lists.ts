import type { Actor, CollectionField } from "@rakazo/contracts";
import type { PrismaClient } from "../database/client.js";
import { listCustomerActions } from "./customer-care.js";
import { listCustomerChats } from "./customer-chats.js";

type Row = { id: string; values: Record<string, unknown>; createdAt: string; updatedAt: string };

const text = (id: string, name: string, primary?: true): CollectionField => ({
  id,
  name,
  type: "text",
  ...(primary && { primary }),
});
const time = (id: string, name: string): CollectionField => ({ id, name, type: "date" });

/**
 * The owner's shop as lists a page can read live. They have no rows of their own and nobody but
 * the shop's owner reads them, whoever the page is shared with.
 */
const SHOP_LISTS = {
  "shop-customers": {
    name: "Khách hàng",
    fields: [
      text("name", "Khách", true),
      text("channel", "Kênh"),
      text("answering", "Ai trả lời"),
      text("heat", "Mức quan tâm"),
      text("need", "Cần gì"),
      text("next_step", "Bước tiếp"),
      time("last_at", "Lần cuối"),
    ],
    rows: async (prisma: PrismaClient, owner: Actor): Promise<Row[]> =>
      (await listCustomerChats(prisma, owner)).map((chat) => ({
        id: chat.id,
        values: {
          name: chat.name,
          channel: chat.provider,
          answering: chat.paused ? "owner" : chat.botName,
          heat: chat.note?.heat ?? "",
          need: chat.note?.need ?? "",
          next_step: chat.note?.nextStep ?? "",
          last_at: chat.updatedAt,
        },
        createdAt: chat.updatedAt,
        updatedAt: chat.updatedAt,
      })),
  },
  "shop-actions": {
    name: "Nhật ký cửa hàng",
    fields: [
      text("customer", "Khách", true),
      text("kind", "Việc"),
      text("status", "Kết quả"),
      text("summary", "Nội dung"),
      text("reply", "Tin gửi khách"),
      time("at", "Lúc"),
    ],
    rows: async (prisma: PrismaClient, owner: Actor): Promise<Row[]> =>
      (await listCustomerActions(prisma, owner)).map((action) => ({
        id: action.id,
        values: {
          customer: action.customer,
          kind: action.kind,
          status: action.delivery ?? action.status,
          summary: action.summary,
          reply: action.text ?? action.fileName ?? "",
          at: action.createdAt,
        },
        createdAt: action.createdAt,
        updatedAt: action.createdAt,
      })),
  },
} as const;

export type ShopListId = keyof typeof SHOP_LISTS;

export function shopList(id: string) {
  return Object.hasOwn(SHOP_LISTS, id) ? SHOP_LISTS[id as ShopListId] : undefined;
}
