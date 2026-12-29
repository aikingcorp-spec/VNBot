import type { ConnectorTool } from "@rakazo/adapter-kit";
import { z } from "zod";

export const SHOP_PRODUCTS = "shop_products";
export const SEND_SHOP_FILE = "send_shop_file";
export const ASK_SHOP = "ask_shop";
export const READ_CUSTOMER_FILE = "read_customer_file";
export const NOTE_CUSTOMER = "note_customer";
export const SHOP_OVERVIEW = "shop_overview";
export const SHOP_CARE = "shop_care";
export const SHOP_SETUP = "shop_setup";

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
  read_every_reply: z.boolean().optional(),
  suggest_follow_ups: z.boolean().optional(),
  replies_a_day: z.number().int().min(1).max(2_000).optional(),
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
      "Change how you look after customers when the owner asks you to: it is in use right away, or once they tap a card. guide: everything a customer may hear, in the owner's facts only; it replaces the current one, so keep what still holds. files: names of files the owner sent you that customers may get. product_list: a list and the field ids customers may hear, never costs. Leave out what stays as it is.",
    inputSchema: schema(shopSetupArgs),
  },
];

/** Offered in the owner's own chats, where a shop channel is connected. */
export const shopOwnerTools: ConnectorTool[] = ownerTools.map((tool) => ({
  ...tool,
  deferred: false,
}));
