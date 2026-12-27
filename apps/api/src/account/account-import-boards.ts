import type { AccountExportRecord } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { MIGRATED_BOARD_COLLECTION_KIND, migratedBoardShape, readJsonColumn } from "@rakazo/db";
import { z } from "zod";
import { unreadable } from "./account-import-archive.js";

type BoardRecord = Extract<
  AccountExportRecord,
  { type: "board" | "ticket" | "ticket_comment" | "board_collection" | "board_record" }
>;

export async function importBoardRecord(
  prisma: PrismaClient,
  space: {
    spaceId: string;
    board?: { id: string; prefix: string; sourceId: string };
    mapped(id: string): string;
    optional(id: string | null): string | null;
  },
  userId: string,
  record: BoardRecord,
  newId: () => string,
) {
  const { spaceId } = space;
  switch (record.type) {
    case "board_collection":
    case "board": {
      const id = newId();
      const board = record.type === "board_collection" ? record : null;
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { locale: true },
      });
      const shape = migratedBoardShape(user?.locale);
      await prisma.collection.create({
        data: {
          id,
          spaceId,
          name: record.name,
          icon: "square-kanban",
          kind: MIGRATED_BOARD_COLLECTION_KIND,
          memberUserId: board?.memberOnly ? userId : null,
          fields: board?.fields ?? shape.fields,
          views: board?.views ?? shape.views,
          createdByUserId: board?.createdByExporter ? userId : null,
          createdByBotId: space.optional(board?.createdByBotId ?? null),
          createdAt: board ? new Date(board.createdAt) : undefined,
          updatedAt: board ? new Date(board.updatedAt) : undefined,
          archivedAt: board?.archivedAt ? new Date(board.archivedAt) : null,
        },
      });
      space.board = {
        id,
        prefix: record.type === "board" ? record.ticketPrefix : "",
        sourceId: record.id,
      };
      return;
    }
    case "board_record":
    case "ticket": {
      const board = space.board;
      if (!board || (record.type === "board_record" && record.collectionId !== board.sourceId))
        throw unreadable();
      const assigneeId = record.type === "ticket" ? space.optional(record.assigneeBotId) : null;
      const assignee = assigneeId
        ? await prisma.bot.findFirst({ where: { spaceId, id: assigneeId }, select: { name: true } })
        : null;
      await prisma.collectionRecord.create({
        data: {
          id: newId(),
          spaceId,
          collectionId: board.id,
          values:
            record.type === "board_record"
              ? record.values
              : {
                  ticket_id: `${board.prefix}-${record.number}`,
                  title: record.title,
                  description: record.description,
                  status: record.status,
                  priority: record.priority,
                  assignee: assignee?.name ?? null,
                },
          createdByUserId: record.createdByExporter ? userId : null,
          createdByBotId: space.optional(record.createdByBotId),
          createdAt: new Date(record.createdAt),
          updatedAt: new Date(record.updatedAt),
          archivedAt: record.archivedAt ? new Date(record.archivedAt) : null,
        },
      });
      return;
    }
    case "ticket_comment": {
      if (!space.board) throw unreadable();
      const where = { id: space.mapped(record.ticketId), spaceId, collectionId: space.board.id };
      const ticket = await prisma.collectionRecord.findFirstOrThrow({ where });
      const values = readJsonColumn(
        z.record(z.string(), z.json()),
        ticket.values,
        { table: "collection_records", column: "values", id: ticket.id },
        "reject",
      );

      const authorId = space.optional(record.authorBotId);
      const bot = authorId
        ? await prisma.bot.findFirst({ where: { spaceId, id: authorId }, select: { name: true } })
        : null;
      const line = `[${record.createdAt}] ${bot?.name ?? "User"}: ${record.body}`;
      await prisma.collectionRecord.update({
        where,
        data: {
          values: { ...values, comments: [values.comments, line].filter(Boolean).join("\n\n") },
          updatedAt: ticket.updatedAt,
        },
      });
      return;
    }
  }
}
