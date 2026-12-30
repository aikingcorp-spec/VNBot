// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  customerCare,
  listCollectionRecords,
  readCollectionFields,
  requireVisibleCollection,
} from "@rakazo/db";

/** What the shop lets a customer hear of its product list. */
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
