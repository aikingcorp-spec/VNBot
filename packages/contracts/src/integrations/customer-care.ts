import { oc } from "@orpc/contract";
import * as z from "zod";
import { PageIconColorSchema } from "../artifacts/pages.js";
import { Id, IsoDate } from "../ids.js";
import { ZaloWaySchema } from "./zalo.js";

export const CUSTOMER_GUIDE_MAX = 8_000;
export const CUSTOMER_FILES_MAX = 20;
export const CUSTOMER_SKILLS_MAX = 6;
export const CUSTOMER_STUCK_MAX = 300;
const CUSTOMER_ANSWERS_MAX = 200;
export const CUSTOMER_TEXT_MAX = 4_000;

// NAPAS transfer BINs, from https://api.vietqr.io/v2/banks (transferSupported).
export const SHOP_BANKS = {
  ACB: "970416",
  Agribank: "970405",
  BIDV: "970418",
  HDBank: "970437",
  MBBank: "970422",
  Sacombank: "970403",
  Techcombank: "970407",
  TPBank: "970423",
  VIB: "970441",
  Vietcombank: "970436",
  MSB: "970426",
  SHB: "970443",
  OCB: "970448",
  SeABank: "970440",
  Eximbank: "970431",
  LPBank: "970449",
  NamABank: "970428",
  ABBANK: "970425",
  VietABank: "970427",
  PVcomBank: "970412",
  BacABank: "970409",
  VietBank: "970433",
  KienLongBank: "970452",
  NCB: "970419",
  BVBank: "970454",
  Cake: "546034",
  Ubank: "546035",
  VietinBank: "970415",
  VPBank: "970432",
} as const;
export const ReceivingAccountSchema = z.strictObject({
  bank: z.enum(Object.keys(SHOP_BANKS) as (keyof typeof SHOP_BANKS)[]),
  number: z.string().regex(/^[0-9]{6,19}$/),
  holder: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[\p{L}\p{M} .'-]+$/u),
});
export type ReceivingAccount = z.infer<typeof ReceivingAccountSchema>;
export const OrderAmount = z.number().int().positive().max(999_999_999);
export const OrderState = z.enum(["waiting", "paid", "cancelled"]);
export const OrderSummary = z.object({ code: Id, total: OrderAmount, state: OrderState });

/** What the owner of a shop set for its bot on one channel. The server holds the bot to it. */
export const CustomerCareSchema = z.object({
  /** How to talk, and what the shop sells and promises. The bot knows only this about the shop. */
  guide: z.string().max(CUSTOMER_GUIDE_MAX),
  /** Answers the owner approved, for questions customers ask again. */
  answers: z
    .array(z.object({ question: z.string().max(500), answer: z.string().max(2_000) }))
    .max(CUSTOMER_ANSWERS_MAX),
  /**
   * The owner's skills this bot follows with customers: how to sell, teach or comfort is a pack's
   * business, not VNBot's. They shape what it says and never widen what it may do.
   */
  skills: z.array(Id).max(CUSTOMER_SKILLS_MAX),
  /** What a customer reads when the bot breaks down, in its own words; empty says nothing. */
  whenStuck: z.string().max(CUSTOMER_STUCK_MAX),
  /**
   * "auto": the bot answers by itself, files and pictures included. "review": it writes, and the
   * owner sends. "off": it answers nobody on this channel.
   */
  replies: z.enum(["auto", "review", "off"]),
  /** What `replies` goes back to when the bot is switched on again. */
  repliesWhenOn: z.enum(["auto", "review"]),
  /** "wait": the bot answers someone who writes for the first time once the owner lets it. */
  newCustomers: z.enum(["answer", "wait"]),
  /** The list the bot looks products up in, and the fields a customer may hear. */
  products: z
    .object({ collectionId: Id, fieldIds: z.array(z.string().max(80)).min(1).max(60) })
    .nullable(),
  receivingAccount: ReceivingAccountSchema.nullish(),
  /** The only files a customer can be sent. */
  files: z.array(z.object({ artifactId: Id, name: z.string().max(255) })).max(CUSTOMER_FILES_MAX),
  /** Whether the bot makes AI pictures for customers. */
  images: z.enum(["off", "auto"]),
  /** They cost the owner, who sets how many a day the channel makes, and for one customer. */
  imagesADay: z.number().int().min(1).max(2_000),
  imagesPerCustomer: z.number().int().min(1).max(2_000),
  /** Whether the bot may propose writing to a customer first, later. Each one still waits. */
  followUps: z.boolean(),
  /** Replies a day on this channel before the bot stops and tells the owner. */
  dailyReplies: z.number().int().min(1).max(2_000),
});
export type CustomerCare = z.infer<typeof CustomerCareSchema>;

export const DEFAULT_CUSTOMER_CARE: CustomerCare = {
  guide: "",
  answers: [],
  skills: [],
  whenStuck: "",
  replies: "auto",
  repliesWhenOn: "auto",
  newCustomers: "answer",
  products: null,
  receivingAccount: null,
  files: [],
  images: "off",
  imagesADay: 20,
  imagesPerCustomer: 3,
  followUps: false,
  dailyReplies: 300,
};

const CustomerChannelSchema = z.object({
  /** Names the channel's chats: `<provider>/<workspace>`. */
  id: z.string().max(300),
  provider: z.string(),
  /** Which kind of Zalo account it is; null elsewhere, and once it was disconnected. */
  way: ZaloWaySchema.nullable(),
  botId: Id,
  botName: z.string(),
  connected: z.boolean(),
  canEditCare: z.boolean(),
  chats: z.number().int().nonnegative(),
  care: CustomerCareSchema,
});
export type CustomerChannel = z.infer<typeof CustomerChannelSchema>;

export const CustomerActionKindSchema = z.enum([
  "reply",
  "question",
  "discount",
  "delivery",
  "file",
  "image",
  "follow_up",
  "new_customer",
  "other",
]);
export type CustomerActionKind = z.infer<typeof CustomerActionKindSchema>;

export const CustomerActionReasonSchema = z.enum([
  "review_replies",
  "not_allowed",
  "customer_wrote",
  "taken_over",
  "daily_limit",
  "bot_failed",
  "says_paid",
]);

const CustomerActionSchema = z.object({
  id: Id,
  chatId: Id,
  customer: z.string(),
  orderCode: Id.optional(),
  provider: z.string(),
  /** The shop channel they wrote to. */
  channelId: z.string(),
  botId: Id,
  botName: z.string(),
  kind: CustomerActionKindSchema,
  /** pending waits for the owner; refused was stopped by the server; skipped lapsed. */
  status: z.enum(["pending", "scheduled", "sent", "declined", "skipped", "refused"]),
  /** Why the server held or stopped it. */
  reason: CustomerActionReasonSchema.nullable(),
  summary: z.string(),
  /** The words waiting to go out, or those that did. */
  text: z.string().nullable(),
  fileName: z.string().nullable(),
  /** A picture the bot made, for the owner to look at. */
  pictureId: Id.nullable(),
  /** How far a sent one got; absent before. */
  delivery: z.enum(["sending", "sent", "failed", "unknown"]).optional(),
  dueAt: IsoDate.nullable(),
  createdAt: IsoDate,
});
export type CustomerAction = z.infer<typeof CustomerActionSchema>;

const ShopPageSchema = z.object({
  id: Id,
  title: z.string(),
  icon: z.string().nullable(),
  iconColor: PageIconColorSchema.nullable(),
  pinned: z.boolean(),
  updatedAt: IsoDate,
});
export type ShopPage = z.infer<typeof ShopPageSchema>;

export const customerCareRpc = {
  channels: oc.output(z.array(CustomerChannelSchema)),
  /** Changes only the settings given, so an open form never undoes what was taught meanwhile. */
  saveCare: oc
    .input(z.object({ channelId: z.string().max(300), care: CustomerCareSchema.partial() }))
    .output(CustomerChannelSchema),
  /** The shop's one switch: every channel stops answering, or goes back to how it answered. */
  setAnswering: oc.input(z.object({ on: z.boolean() })).output(z.array(CustomerChannelSchema)),
  /** What waits for the owner first, then what happened lately. */
  actions: oc.output(z.array(CustomerActionSchema)),
  decide: oc
    .input(
      z.object({
        actionId: Id,
        send: z.boolean(),
        transferVnd: OrderAmount.optional(),
        /** The owner's own wording in place of the bot's. */
        text: z.string().trim().min(1).max(CUSTOMER_TEXT_MAX).optional(),
        /** Keeps the answer for the next customer who asks. */
        remember: z.boolean().optional(),
      }),
    )
    .output(CustomerActionSchema),
  setOrderState: oc
    .input(z.object({ chatId: Id, code: Id, state: OrderState }))
    .output(z.boolean()),
  pages: oc.output(z.array(ShopPageSchema)),
  pinPage: oc.input(z.object({ pageId: Id, pinned: z.boolean() })).output(z.array(ShopPageSchema)),
};
