import type { ConnectorTool } from "@rakazo/adapter-kit";
import {
  CUSTOMER_STUCK_MAX,
  OrderAmount,
  OrderState,
  ReceivingAccountSchema,
} from "@rakazo/contracts";
import { z } from "zod";

export const SHOP_PRODUCTS = "shop_products";
export const SEND_SHOP_FILE = "send_shop_file";
export const CREATE_ORDER = "create_order";
export const createOrderArgs = z.strictObject({
  items: z
    .array(
      z.strictObject({
        product: z.string().trim().min(1).max(200),
        quantity: z.number().int().min(1).max(99),
      }),
    )
    .min(1)
    .max(20),
  note: z.string().trim().max(300).optional(),
});
export const ASK_SHOP = "ask_shop";
export const READ_CUSTOMER_FILE = "read_customer_file";
export const MAKE_CUSTOMER_IMAGE = "make_customer_image";
export const NOTE_CUSTOMER = "note_customer";
export const SHOP_OVERVIEW = "shop_overview";
export const SHOP_CARE = "shop_care";
export const SHOP_SETUP = "shop_setup";
export const SHOP_CUSTOMER = "shop_customer";
export const MESSAGE_CUSTOMER = "message_customer";

/** What only the owner's own request sets going: worked out first, and put on a card if unsure. */
export const SHOP_REQUESTS: ReadonlySet<string> = new Set([
  SHOP_SETUP,
  SHOP_CUSTOMER,
  MESSAGE_CUSTOMER,
]);

export const shopProductsArgs = z.object({ query: z.string().trim().max(200).optional() });
export const sendShopFileArgs = z.object({ file: z.string().trim().min(1).max(255) });
export const readCustomerFileArgs = z.object({ file: z.string().trim().min(1).max(255) });
export const askShopArgs = z.object({
  kind: z.enum(["question", "discount", "delivery", "follow_up", "other"]),
  need: z.string().trim().min(1).max(600),
  question: z.string().trim().min(1).max(600),
  draft: z.string().trim().min(1).max(4_000).optional(),
  send_at: z.iso.datetime({ offset: true }).optional(),
});
export const makeCustomerImageArgs = z.object({
  prompt: z.string().trim().min(1).max(4_000),
  use_their_photos: z.boolean().optional(),
  shop_photos: z.array(z.string().trim().min(1).max(255)).max(2).optional(),
});
export const noteCustomerArgs = z.object({
  label: z.string().trim().min(1).max(30),
  need: z.string().trim().min(1).max(400),
  next_step: z.string().trim().max(300).optional(),
});
export const shopSetupArgs = z.object({
  receiving_account: ReceivingAccountSchema.nullish(),
  channel: z.string().max(300).optional(),
  guide: z.string().trim().max(8_000).optional(),
  files: z.array(z.string().trim().min(1).max(255)).max(20).optional(),
  product_list: z
    .object({ collection_id: z.string(), fields: z.array(z.string()).min(1).max(60) })
    .nullable()
    .optional(),
  forget_answers: z.array(z.string().max(500)).max(200).optional(),
  skills: z.array(z.string().trim().min(1).max(80)).max(6).optional(),
  answer_customers: z.boolean().optional(),
  read_every_reply: z.boolean().optional(),
  when_stuck: z.string().trim().max(CUSTOMER_STUCK_MAX).optional(),
  new_customers: z.enum(["answer", "wait"]).optional(),
  suggest_follow_ups: z.boolean().optional(),
  pictures: z.boolean().optional(),
  pictures_a_day: z.number().int().min(1).max(2_000).optional(),
  pictures_per_customer: z.number().int().min(1).max(2_000).optional(),
  replies_a_day: z.number().int().min(1).max(2_000).optional(),
});
export const shopCustomerArgs = z.object({
  order: z.object({ code: z.string().regex(/^DH[A-F0-9]{12}$/), state: OrderState }).optional(),
  customer: z.string().trim().min(1).max(150),
  bot_answers: z.boolean().optional(),
  about: z.string().trim().max(1_000).optional(),
});
export const messageCustomerArgs = z.object({
  transfer_vnd: OrderAmount.optional(),
  customer: z.string().trim().min(1).max(150),
  text: z.string().trim().max(4_000).optional(),
  files: z.array(z.string().trim().min(1).max(255)).max(5).optional(),
});
const noArgs = z.object({});

const schema = (shape: z.ZodType) => z.toJSONSchema(shape, { io: "input" });

/** What a bot can do for a customer of its owner's shop besides answering. */
const offered: ConnectorTool[] = [
  {
    name: SHOP_PRODUCTS,
    description:
      "Look up the shop's products, prices, stock and whatever else it lists. Quote only what it returns. query: a few telling words, in any order, with accents or without; the best matches come first. Omit it to list them.",
    inputSchema: schema(shopProductsArgs),
    readOnly: true,
  },
  {
    name: CREATE_ORDER,
    description:
      "After agreement, request a transfer QR for the exact product names in shop_products and quantities. Only a short delivery note is optional. Never supply prices or account details. Use ask_shop instead for discounts, special prices or any uncertainty. The server sends the instructions with this reply. Do not repeat them.",
    inputSchema: schema(createOrderArgs),
  },
  {
    name: SEND_SHOP_FILE,
    description:
      "Send the customer one of the shop's own files, by its name in your instructions. It goes out with your reply.",
    inputSchema: schema(sendShopFileArgs),
  },
  {
    name: READ_CUSTOMER_FILE,
    description:
      "Read the words of a Word, Excel, PowerPoint or text file this customer sent here, by its name. You see their photos without it.",
    inputSchema: schema(readCustomerFileArgs),
    readOnly: true,
  },
  {
    name: ASK_SHOP,
    description:
      "Hand the shop's owner what only they can settle, after you have looked everywhere yourself: a fact about the shop you were never told, a discount, a delivery promise, a serious complaint, or writing to this customer later (follow_up, with send_at). need: what the customer wants so far. question: what the owner must decide. draft: the exact words to send the customer once they agree; a follow_up needs it. send_at: with the time zone, such as 2027-01-05T09:00:00+07:00.",
    inputSchema: schema(askShopArgs),
  },
  {
    name: MAKE_CUSTOMER_IMAGE,
    description:
      "Make one picture for this customer, such as the shop's product in their room or on them. use_their_photos: start from the photos they sent here. shop_photos: names of the shop's own photos to use. It goes out with your reply.",
    inputSchema: schema(makeCustomerImageArgs),
  },
  {
    name: NOTE_CUSTOMER,
    description:
      "Keep where this customer stands: a short label in the shop's language, what they need, and the next step. Use the labels your skills name, if any. Use it when that changes.",
    inputSchema: schema(noteCustomerArgs),
  },
];

/** Listed outright: a customer's run has no tool search to load them with. */
export const customerTools: ConnectorTool[] = offered.map((tool) => ({ ...tool, deferred: false }));

/** What the owner asks their bot about the shop. */
const ownerTools: ConnectorTool[] = [
  {
    name: SHOP_OVERVIEW,
    description:
      "The owner's shop: its channels, customers and where they stand, what waits for the owner and what you sent lately.",
    inputSchema: schema(noArgs),
    readOnly: true,
  },
  {
    name: SHOP_CARE,
    description:
      "How you look after customers now, on each channel: what you may tell them, the files they can get and your limits. Read it before changing it with shop_setup.",
    inputSchema: schema(noArgs),
    readOnly: true,
  },
  {
    name: SHOP_SETUP,
    description: [
      "Change how you look after customers when the owner asks you to: it is in use right away, or once they tap a card. Read shop_care first. Leave out what stays as it is, but guide, files, skills and product_list each replace all that is there, so repeat what still holds.",
      "channel: its id from shop_care, needed when there are several.",
      "guide: who you are to the people who write there, what you help with, how you talk, and every fact they may hear, in the owner's facts only. It can be a shop, a class, support, a community or anything else.",
      "files: names of files customers may get, sent in this chat or listed already.",
      "skills: names of the skills you use with customers.",
      "receiving_account: bank, number and holder for VietQR. Only from the owner's own words in this message. null disables transfers.",
      "product_list: a list and the field ids customers may hear, never costs; null stops using it.",
      "forget_answers: questions whose approved answer no longer holds.",
      "answer_customers: false switches you off for every customer there until it is true again.",
      "read_every_reply: true when the owner wants to answer themselves: you write each reply, they are notified and send it; false has you answer everything by yourself, files and pictures included.",
      "when_stuck: the one line a customer reads if you break down before you can answer. Write it yourself in the voice you use with customers, promising no time, whenever you set the shop up. Empty sends nothing; the owner is told either way.",
      "new_customers: wait leaves everyone who writes for the first time to the owner until they let you answer; answer replies to them right away.",
      "suggest_follow_ups: whether you may propose writing to a customer later.",
      "replies_a_day: how many you send in a day on the whole channel.",
      "pictures: whether you make AI pictures for customers. pictures_a_day and pictures_per_customer only limit them, for the whole channel and for one customer.",
    ].join("\n"),
    inputSchema: schema(shopSetupArgs),
  },
  {
    name: SHOP_CUSTOMER,
    description:
      "order: only when the owner confirms a specific order by code, set its state to paid, cancelled or waiting. Never infer payment from a customer. Change how you treat one customer when the owner asks: whether you answer them (bot_answers), and what the owner says about them (about), such as a wholesale price that is theirs alone. about replaces what was there, so repeat what still holds from shop_overview; empty clears it. bot_answers true also answers what a new customer already wrote. Nothing is sent by the note itself. customer: their name, or their id from shop_overview.",
    inputSchema: schema(shopCustomerArgs),
  },
  {
    name: MESSAGE_CUSTOMER,
    description:
      "transfer_vnd: send a customer just a transfer QR and bank details for the exact whole VND the owner explicitly asks for, without text or files. Send one customer or known work group a message, a picture or a file, in their own Zalo or Telegram chat, only when the owner asks you to send it. It goes out at once: for a work group post the owner wants repeated, use schedule_create with postToGroup (the group's exact name or id), a repeating schedule, inChat false and the exact text in prompt, or groupReport true with the data to sum up in prompt. customer: their name, or their id from shop_overview. text: the words as the shop would write them. files: a picture you made, a file the owner sent here or one of the shop's files, by artifactId or name. Who answers them stays as it is. To show the owner a draft first, write it in this chat instead.",
    inputSchema: schema(messageCustomerArgs),
  },
];

/** Offered in the owner's own chats, where a shop channel is connected. */
export const shopOwnerTools: ConnectorTool[] = ownerTools.map((tool) => ({
  ...tool,
  deferred: false,
}));
