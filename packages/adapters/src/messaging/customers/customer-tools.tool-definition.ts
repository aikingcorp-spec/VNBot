import type { ConnectorTool } from "@rakazo/adapter-kit";
import { z } from "zod";

export const SHOP_PRODUCTS = "shop_products";
export const SEND_SHOP_FILE = "send_shop_file";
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
  channel: z.string().max(300).optional(),
  guide: z.string().trim().max(8_000).optional(),
  files: z.array(z.string().trim().min(1).max(255)).max(20).optional(),
  product_list: z
    .object({ collection_id: z.string(), fields: z.array(z.string()).min(1).max(60) })
    .optional(),
  skills: z.array(z.string().trim().min(1).max(80)).max(6).optional(),
  answer_customers: z.boolean().optional(),
  read_every_reply: z.boolean().optional(),
  new_customers: z.enum(["answer", "wait"]).optional(),
  suggest_follow_ups: z.boolean().optional(),
  ask_before_files: z.boolean().optional(),
  pictures: z.enum(["off", "ask", "auto"]).optional(),
  pictures_a_day: z.number().int().min(1).max(2_000).optional(),
  pictures_per_customer: z.number().int().min(1).max(2_000).optional(),
  replies_a_day: z.number().int().min(1).max(2_000).optional(),
});
export const shopCustomerArgs = z.object({
  customer: z.string().trim().min(1).max(150),
  bot_answers: z.boolean().optional(),
  about: z.string().trim().max(1_000).optional(),
});
export const messageCustomerArgs = z.object({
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
      "Look up the shop's products, prices and stock. Quote only what it returns. Omit query to list them.",
    inputSchema: schema(shopProductsArgs),
    readOnly: true,
  },
  {
    name: SEND_SHOP_FILE,
    description:
      "Send the customer one of the shop's own files, by its name in your instructions. It goes out with your reply, or waits for the shop; the result says which.",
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
      "Hand something to the shop's owner: a question you cannot answer, a discount, a delivery promise, a complaint, or writing to this customer later (follow_up, with send_at). need: what the customer wants so far. question: what the owner must decide. draft: the exact words to send the customer once they agree. Then tell the customer only that you are checking.",
    inputSchema: schema(askShopArgs),
  },
  {
    name: MAKE_CUSTOMER_IMAGE,
    description:
      "Make one picture for this customer, such as the shop's product in their room or on them. use_their_photos: start from the photos they sent here. shop_photos: names of the shop's own photos to use. It goes out with your reply, or waits for the shop; the result says which.",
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
    description:
      "Change how you look after customers when the owner asks you to: it is in use right away, or once they tap a card. guide: everything a customer may hear, in the owner's facts only; it replaces the current one, so keep what still holds. files: names of files the owner sent you that customers may get. product_list: a list and the field ids customers may hear, never costs. answer_customers: false switches you off for every customer there until it is true again. new_customers: wait makes everyone who writes for the first time wait until the owner lets you answer them. pictures: whether you may make AI pictures for customers; ask shows the owner each one first. pictures_a_day and pictures_per_customer: how many a day, for the whole channel and for one customer. Leave out what stays as it is.",
    inputSchema: schema(shopSetupArgs),
  },
  {
    name: SHOP_CUSTOMER,
    description:
      "Change how you treat one customer when the owner asks: whether you answer them (bot_answers), and what the owner says about them (about), such as a wholesale price that is theirs alone. about replaces what was there; empty clears it. customer: their name as the owner says it.",
    inputSchema: schema(shopCustomerArgs),
  },
  {
    name: MESSAGE_CUSTOMER,
    description:
      "Send one customer a message, a picture or a file, in their own Zalo or Telegram chat, only when the owner asks you to send it. text: the words as the shop would write them. files: a picture you made or a file the owner sent here, by artifactId or name. To show the owner a draft first, write it in this chat instead.",
    inputSchema: schema(messageCustomerArgs),
  },
];

/** Offered in the owner's own chats, where a shop channel is connected. */
export const shopOwnerTools: ConnectorTool[] = ownerTools.map((tool) => ({
  ...tool,
  deferred: false,
}));
