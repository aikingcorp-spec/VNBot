import { ClientError, unlistedContacts, unlistedFigures } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  aboutCustomer,
  customerCare,
  listCollectionRecords,
  readCollectionFields,
  requireVisibleCollection,
} from "@rakazo/db";

const PRODUCTS_CHECKED = 5_000;

/** What the shop lets a customer hear of its product list, as text a reply can be checked against. */
export async function shopProducts(
  prisma: PrismaClient,
  chat: { spaceId: string; userId: string; provider: string; workspaceId: string },
  { query, limit = 200 }: { query?: string; limit?: number } = {},
): Promise<Record<string, unknown>[]> {
  const { products } = await customerCare(prisma, chat);
  if (!products) return [];
  const actor = { spaceId: chat.spaceId, userId: chat.userId };
  try {
    const collection = await requireVisibleCollection(prisma, actor, products.collectionId);
    const shown = readCollectionFields(collection.id, collection.fields).filter((field) =>
      products.fieldIds.includes(field.id),
    );
    const records = await listCollectionRecords(prisma, actor, {
      collectionId: products.collectionId,
      // Only by what a customer may hear: a match on a hidden field would tell them it is there.
      ...(query && { query, fieldIds: products.fieldIds, closest: true }),
      limit,
    });
    return records.map(({ values }) =>
      Object.fromEntries(
        shown.flatMap((field) => {
          const value = values[field.id];
          if (value === undefined || value === null || value === "") return [];
          const label = field.options?.find((option) => option.id === value)?.label;
          return [[field.name, label ?? value]];
        }),
      ),
    );
  } catch (error) {
    // The list was removed or taken back: the bot has no products to speak of.
    if (error instanceof ClientError) return [];
    throw error;
  }
}

/**
 * The figures of `text`, and the accounts, phone numbers and addresses, that the shop never gave
 * on this channel. The customer's own number, read back to them, is not the shop's to give.
 */
export async function heldFigures(
  prisma: PrismaClient,
  chat: Parameters<typeof shopProducts>[1] & { id: string },
  text: string,
): Promise<string[]> {
  const contacts = unlistedContacts(text, []);
  if (contacts.length + unlistedFigures(text, []).length === 0) return [];
  const [care, about, approved, heard] = await Promise.all([
    customerCare(prisma, chat),
    aboutCustomer(prisma, chat.id),
    prisma.customerAction.findMany({
      where: { externalConversationId: chat.id, status: "sent", decidedAt: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { text: true },
    }),
    contacts.length
      ? prisma.externalMessage.findMany({
          where: { externalConversationId: chat.id },
          orderBy: { createdAt: "desc" },
          take: 60,
          select: { content: true },
        })
      : [],
  ]);
  const shop = [
    care.guide,
    about ?? "",
    ...care.answers.map(({ answer }) => answer),
    ...approved.flatMap((action) => action.text ?? []),
  ];
  const said = heard.map(({ content }) => content);
  const held = (known: readonly string[]) => [
    ...unlistedFigures(text, known),
    ...unlistedContacts(text, [...known, ...said]),
  ];
  const left = held(shop);
  if (left.length === 0) return left;
  // Every product counts, however many there are, and is read only for a figure nothing else backs.
  const products = await shopProducts(prisma, chat, { limit: PRODUCTS_CHECKED });
  return held([...shop, ...products.flatMap((record) => Object.values(record).map(String))]);
}
