import { oc } from "@orpc/contract";
import * as z from "zod";
import { Id } from "../ids.js";
import { MessageBlock } from "../threads/message-blocks.js";
import { customerCareRpc, OrderSummary } from "./customer-care.js";

/** A customer's own chat with the shop, answered by a bot until a person takes over. */
const CustomerChatSchema = z.object({
  id: Id,
  provider: z.string(),
  name: z.string(),
  accountOwner: z.object({ id: Id, name: z.string() }),
  /** Several people write in it, and the bot answers when they call its name. */
  group: z.boolean(),
  botId: Id,
  botName: z.string(),
  preview: z.string(),
  unread: z.boolean(),
  /** A person answers this customer; the bot waits until it is given back. */
  paused: z.boolean(),
  /** The bot is switched off for the whole channel, whoever this chat is with. */
  shopOff: z.boolean(),
  /** The shop channel they wrote to. */
  channelId: z.string(),
  /** What the bot last noted about where this customer stands. */
  note: z
    .object({
      /** In the bot's or its skills' own terms, such as "Khách nóng" or "Chờ lịch hẹn". */
      label: z.string(),
      need: z.string(),
      nextStep: z.string().optional(),
    })
    .nullable(),
  /** Wrote for the first time and waits for the owner to say who answers. */
  isNew: z.boolean(),
  /** Their latest order, whose money a person says has come. */
  order: OrderSummary.optional(),
  /** What the owner told the bot about this customer alone. */
  about: z.string().nullable(),
  /** When they wrote what nobody has answered yet; null once someone has. */
  waitingSince: z.string().nullable(),
  /** When they first wrote. */
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CustomerChat = z.infer<typeof CustomerChatSchema>;

const CustomerMessageSchema = z.object({
  id: Id,
  seq: z.number().int().nonnegative(),
  /** "shop": a person of the shop, here or in the customer's own app. */
  from: z.enum(["customer", "shop", "bot"]),
  /** How far the shop's or bot's words got; "unknown" may have arrived. Absent on older ones. */
  delivery: z.enum(["sending", "sent", "failed", "unknown"]).optional(),
  /** Who wrote it, in a group. */
  sender: z.string().optional(),
  blocks: z.array(MessageBlock),
  createdAt: z.string(),
});
export type CustomerMessage = z.infer<typeof CustomerMessageSchema>;

export const CUSTOMER_REPLY_MAX = 8_000;
export const CUSTOMER_REPLY_FILES_MAX = 5;
export const CUSTOMER_ABOUT_MAX = 1_000;

const target = z.object({ chatId: Id });

export const customerChatsRpc = {
  list: oc.output(z.array(CustomerChatSchema)),
  /** One page of the chat, oldest first; reading the newest page marks the chat read. */
  messages: oc.input(target.extend({ before: z.number().int().nonnegative().optional() })).output(
    z.object({
      messages: z.array(CustomerMessageSchema),
      olderCursor: z.number().int().nullable(),
    }),
  ),
  /** Sends a person's own words and leaves the chat with them. A repeated nonce sends once. */
  reply: oc
    .input(
      target.extend({
        /** Empty only with a file. */
        text: z.string().trim().max(CUSTOMER_REPLY_MAX),
        artifactIds: z.array(Id).max(CUSTOMER_REPLY_FILES_MAX).optional(),
        nonce: Id,
      }),
    )
    .output(CustomerChatSchema),
  ...customerCareRpc,
  setAbout: oc
    .input(target.extend({ about: z.string().trim().max(CUSTOMER_ABOUT_MAX) }))
    .output(CustomerChatSchema),
  setPaused: oc.input(target.extend({ paused: z.boolean() })).output(CustomerChatSchema),
};
