import { OrderAmount } from "@rakazo/contracts";
import type { PrismaClient, ShopOrderDetails } from "@rakazo/db";
import {
  aboutCustomer,
  createCustomerAction,
  customerCare,
  lockCustomerChannel,
  openShopOrder,
} from "@rakazo/db";
import { customerDaySpent, tooManyWaiting } from "./customer-day.js";
import type { createOrderArgs } from "./customer-tools.tool-definition.js";
import { plainName } from "./owner-words.js";
import { shopCatalog } from "./shop-facts.js";
import { transferText } from "./vietqr.js";

type Wish = ReturnType<typeof createOrderArgs.parse>;
type Catalog = NonNullable<Awaited<ReturnType<typeof shopCatalog>>>;
export const askPrice = {
  error:
    "Use ask_shop for the owner to decide the amount. Never guess or send payment details yourself.",
};

function price(value: unknown) {
  if (typeof value === "number") return OrderAmount.safeParse(value).data;
  if (typeof value !== "string") return;
  const match = /^([1-9]\d*|[1-9]\d{0,2}(?:\.\d{3})+)\s*(?:đ|₫|vnđ|vnd|đồng)?$/iu.exec(
    value.trim(),
  );
  return match && OrderAmount.safeParse(Number(match[1]!.replaceAll(".", ""))).data;
}

/** Read the complete visible list. A truncated result cannot prove a name is unique. */
const CATALOG_MAX = 500;
export function priceOrder(catalog: Pick<Catalog, "rows" | "shown">, wish: Wish) {
  const { rows, shown } = catalog;
  if (rows.length > CATALOG_MAX || new Set(shown.map((f) => f.name)).size !== shown.length) return;
  const name = shown.find((f) => f.primary)?.name;
  const prices = shown.filter((f) => /(?:giá|price)/iu.test(f.name));
  const label = prices[0]?.name;
  if (
    !name ||
    prices.length !== 1 ||
    !label ||
    !/^(?:giá(?: bán)?|đơn giá|(?:unit )?price)(?:\s*\(?(?:vnd|vnđ|đ|₫)\)?)?$/iu.test(label.trim())
  )
    return;
  const items: ShopOrderDetails["items"] = [];
  let total = 0;
  for (const { product, quantity } of wish.items) {
    const matches = rows.filter(
      (r) => typeof r[name] === "string" && plainName(r[name]) === plainName(product),
    );
    const listed = matches[0]?.[name];
    const unitPrice = price(matches[0]?.[label]);
    if (
      matches.length !== 1 ||
      typeof listed !== "string" ||
      !unitPrice ||
      items.some((i) => i.product === listed)
    )
      return;
    items.push({ product: listed, quantity, unitPrice });
    total += unitPrice * quantity;
  }
  if (!OrderAmount.safeParse(total).success) return;
  items.sort((a, b) => (a.product < b.product ? -1 : 1));
  return { total, details: { items, note: wish.note ?? "" } };
}

type Chat = {
  id: string;
  spaceId: string;
  botId: string;
  userId: string;
  provider: string;
  workspaceId: string;
};
export async function prepareOrder(
  prisma: PrismaClient,
  chat: Chat,
  runId: string,
  wish: Wish,
  prompt: string,
) {
  const catalog = await shopCatalog(prisma, chat, { limit: CATALOG_MAX + 1 });
  const quote = catalog && priceOrder(catalog, wish);
  if (!quote) return askPrice;
  return prisma.$transaction(async (tx) => {
    await lockCustomerChannel(tx, chat);
    const current = await tx.externalConversation.findFirst({
      where: {
        id: chat.id,
        botId: chat.botId,
        spaceId: chat.spaceId,
        channelPaused: false,
        NOT: { externalKey: { startsWith: "group:" } },
      },
      select: { id: true },
    });
    if (
      !current ||
      (await customerDaySpent(tx, chat, runId)) ||
      (await tooManyWaiting(tx, chat.id))
    )
      return askPrice;
    const care = await customerCare(tx, chat);
    const account = care.receivingAccount;
    if (!account || JSON.stringify(care.products) !== JSON.stringify(catalog.products))
      return askPrice;
    const about = await aboutCustomer(tx, chat.id);
    const inbound = await tx.externalMessage.findFirst({
      where: { externalConversationId: chat.id, runId },
      select: { content: true },
    });
    const discount = await tx.customerAction.findFirst({
      where: { externalConversationId: chat.id, kind: "discount", status: "pending" },
      select: { id: true },
    });
    if (
      (about &&
        /\d|giá|sỉ|giảm|bớt|ưu đãi|đồng|chiết khấu|price|wholesale|discount|free|nghìn|ngàn|triệu/iu.test(
          about,
        )) ||
      discount ||
      !inbound ||
      /giảm|giam gia|bớt|bot gia|chiết khấu|rẻ hơn|ưu đãi|khuyến m[aãạ]i|discount|cheaper|coupon|voucher|mặc cả|free ship|%/iu.test(
        `${prompt} ${inbound.content} ${wish.note ?? ""}`,
      )
    )
      return askPrice;
    const previous = await tx.customerAction.findFirst({
      where: { externalConversationId: chat.id, runId, orderCode: { not: null } },
      select: { orderCode: true },
    });
    if (previous) return { ok: true, code: previous.orderCode };
    const order = await openShopOrder(tx, chat, quote.total, quote.details);
    await createCustomerAction(tx, chat, {
      runId,
      kind: "file",
      status: "making",
      orderCode: order.id,
      summary: `VietQR · ${order.id}`,
      text: transferText(account, order),
    });
    return { ok: true, code: order.id, sends: "with your reply" };
  });
}
