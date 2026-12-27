import { z } from "zod";
import { contentEncryptionOf, loadSpaceContentKeys } from "../encryption/content-encryption.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { Prisma } from "../generated/prisma/client.js";
import { readJsonColumn } from "./json-column.js";
import { migratedBoardShape } from "./migrated-board-shape.js";

export const MIGRATED_BOARD_COLLECTION_KIND = "migrated_board";

type LegacyBoardRow = {
  id: string;
  spaceId: string;
  name: string;
  ticketPrefix: string;
  memberUserId: string | null;
  createdByUserId: string | null;
  createdByBotId: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  copiedCollectionId: string | null;
  copiedVersion: Date | null;
  visibility: string | null;
};

type LegacyTicketRow = {
  id: string;
  boardId: string;
  copiedRecordId: string | null;
  copiedVersion: Date | null;
  spaceId: string;
  number: number;
  title: string;
  description: string | null;
  status: string;
  priority: string | null;
  assigneeName: string | null;
  createdByBotId: string | null;
  createdByUserId: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type LegacyCommentRow = {
  id: string;
  spaceId: string;
  copiedVersion: Date | null;
  updatedAt: Date;
  ticketId: string;
  body: string;
  createdAt: Date;
  authorBotName: string | null;
  authorUserName: string | null;
};

function formatTicketComments(comments: readonly LegacyCommentRow[]): string {
  return comments
    .map((comment) => {
      const stamp = comment.createdAt.toISOString().slice(0, 16).replace("T", " ");
      const author = comment.authorBotName ?? comment.authorUserName ?? "User";
      return `[${stamp}] ${author}: ${comment.body}`;
    })
    .join("\n\n");
}

const legacyMember = Prisma.sql`COALESCE(to_jsonb(b)->>'memberUserId',
  CASE WHEN to_jsonb(b)->>'visibility' = 'private' THEN
    COALESCE(to_jsonb(b)->>'ownerUserId', to_jsonb(b)->>'createdByUserId') END)`;

const pendingBoard = Prisma.sql`b."copiedCollectionId" IS NULL OR b."copiedVersion" IS DISTINCT FROM b."updatedAt"
  OR EXISTS (SELECT FROM tickets t WHERE t."boardId" = b.id
    AND (t."copiedRecordId" IS NULL OR t."copiedVersion" IS DISTINCT FROM t."updatedAt"))
  OR EXISTS (SELECT FROM tickets t JOIN ticket_comments c ON c."ticketId" = t.id
    WHERE t."boardId" = b.id AND c."copiedVersion" IS DISTINCT FROM c."updatedAt")`;

async function legacyBoardsPresent(prisma: PrismaClient) {
  const [tables] = await prisma.$queryRaw<Array<{ present: boolean }>>`
    SELECT to_regclass('boards') IS NOT NULL AS present
  `;
  return tables?.present;
}

/** Match the archive's own private boards and the shared boards of Spaces the user owns. */
export async function hasPendingBoardExport(prisma: PrismaClient, userId: string) {
  if (!(await legacyBoardsPresent(prisma))) return false;
  const [result] = await prisma.$queryRaw<Array<{ pending: boolean }>>`
    SELECT EXISTS (
      SELECT FROM boards b
      JOIN space_members m ON m."spaceId" = b."spaceId" AND m."userId" = ${userId}
      JOIN spaces s ON s.id = b."spaceId" AND s."deletingAt" IS NULL
      WHERE (${legacyMember} = m."userId" OR (m.role = 'owner' AND ${legacyMember} IS NULL))
        AND (${pendingBoard})
    ) AS pending
  `;
  return result!.pending;
}

/**
 * One transaction per board. A failed board stays pending, which holds back the table drop, and the
 * others are still copied; the first failure is thrown once every board was tried.
 */
export async function migrateBoardsToCollections(prisma: PrismaClient) {
  const counts = { boardsMigrated: 0, ticketsMigrated: 0 };
  if (!(await legacyBoardsPresent(prisma))) return counts;
  const boards = await prisma.$queryRaw<Array<{ id: string; spaceId: string }>>`
    SELECT b.id, b."spaceId" FROM boards b WHERE ${pendingBoard}
    ORDER BY b.id
  `;
  let failure: { error: unknown } | undefined;
  for (const source of boards) {
    try {
      const copied = await copyBoard(prisma, source);
      if (copied) {
        counts.boardsMigrated += copied.boards;
        counts.ticketsMigrated += copied.tickets;
      }
    } catch (error) {
      failure ??= { error };
    }
  }
  if (failure) throw failure.error;
  return counts;
}

async function copyBoard(prisma: PrismaClient, source: { id: string; spaceId: string }) {
  await loadSpaceContentKeys(prisma, source.spaceId);
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${source.id}, 0))`;
      const [board] = await tx.$queryRaw<LegacyBoardRow[]>`
        SELECT b.id, b."spaceId", b.name, b."ticketPrefix", b."createdAt", b."updatedAt", b."copiedCollectionId", b."copiedVersion",
          ${legacyMember} AS "memberUserId",
          to_jsonb(b)->>'visibility' AS visibility,
          COALESCE(to_jsonb(b)->>'createdByUserId', to_jsonb(b)->>'ownerUserId') AS "createdByUserId",
          to_jsonb(b)->>'createdByBotId' AS "createdByBotId",
          (to_jsonb(b)->>'archivedAt')::timestamp AS "archivedAt"
        FROM boards b WHERE id = ${source.id} FOR UPDATE
      `;
      if (!board) return;
      if (
        board.visibility &&
        !["shared", "space"].includes(board.visibility) &&
        !board.memberUserId
      )
        throw new Error("Cannot determine legacy board access");
      const tickets = await tx.$queryRaw<LegacyTicketRow[]>`
        SELECT t.*, bot.name AS "assigneeName" FROM tickets t
        LEFT JOIN bots bot ON bot.id = t."assigneeBotId" AND bot."spaceId" = t."spaceId"
        WHERE t."boardId" = ${board.id} ORDER BY t.number FOR UPDATE OF t
      `;
      const comments = await tx.$queryRaw<LegacyCommentRow[]>`
        SELECT c.*, bot.name AS "authorBotName", u.name AS "authorUserName"
        FROM ticket_comments c JOIN tickets t ON t.id = c."ticketId"
        LEFT JOIN bots bot ON bot.id = c."authorBotId" AND bot."spaceId" = c."spaceId"
        LEFT JOIN "user" u ON u.id = c."authorUserId"
        WHERE t."boardId" = ${board.id} ORDER BY c."createdAt", c.id FOR UPDATE OF c
      `;
      if (
        tickets.some((t) => t.spaceId !== board.spaceId) ||
        comments.some((c) => c.spaceId !== board.spaceId)
      )
        throw new Error("Legacy board contains records from another Space");

      const pendingComments = new Map<string, LegacyCommentRow[]>();
      for (const comment of comments) {
        if (comment.copiedVersion?.getTime() === comment.updatedAt.getTime()) continue;
        const list = pendingComments.get(comment.ticketId) ?? [];
        list.push(comment);
        pendingComments.set(comment.ticketId, list);
      }
      const pending = tickets.filter(
        (t) =>
          !t.copiedRecordId ||
          t.copiedVersion?.getTime() !== t.updatedAt.getTime() ||
          pendingComments.has(t.id),
      );
      const encryption = contentEncryptionOf(prisma);
      if (!encryption) throw new Error("Board migration requires the content encryption client");
      await encryption.openRows("Ticket", pending);
      await encryption.openRows("TicketComment", [...pendingComments.values()].flat());

      const { spaceId, memberUserId } = board;
      const [first] = await tx.$queryRaw<Array<{ locale: string | null }>>`
        SELECT u.locale FROM space_members m JOIN "user" u ON u.id = m."userId"
        WHERE m."spaceId" = ${spaceId}
        ORDER BY (m."userId" = ${memberUserId ?? board.createdByUserId}) DESC NULLS LAST, m."createdAt", m.id
        LIMIT 1
      `;
      const shape = migratedBoardShape(first?.locale);
      const name = board.name.trim() || shape.name;
      const collectionId =
        board.copiedCollectionId ??
        (
          await tx.collection.create({
            data: {
              spaceId,
              memberUserId,
              name,
              icon: "square-kanban",
              kind: MIGRATED_BOARD_COLLECTION_KIND,
              fields: shape.fields,
              views: shape.views,
              createdByBotId: board.createdByBotId,
              createdByUserId: board.createdByUserId,
              createdAt: board.createdAt,
              updatedAt: board.updatedAt,
              archivedAt: board.archivedAt,
            },
          })
        ).id;
      if (board.copiedCollectionId) {
        await tx.$executeRaw`SELECT id FROM collections WHERE id = ${collectionId} AND "spaceId" = ${spaceId} FOR UPDATE`;
        const previous = await tx.collection.findFirstOrThrow({
          where: { id: collectionId, spaceId, memberUserId },
          select: { name: true, archivedAt: true, updatedAt: true },
        });
        const changed = board.copiedVersion?.getTime() !== board.updatedAt.getTime();
        const edited = previous.updatedAt.getTime() !== board.copiedVersion?.getTime();
        if (
          changed &&
          edited &&
          (previous.name !== name || previous.archivedAt?.getTime() !== board.archivedAt?.getTime())
        )
          throw new Error("Both the legacy board and its Collection changed");
        if (changed && !edited)
          await tx.collection.update({
            where: { id: collectionId, spaceId, memberUserId },
            data: {
              name,
              archivedAt: board.archivedAt,
              updatedAt: board.updatedAt,
            },
          });
      }
      for (const ticket of pending) {
        const additions = pendingComments.get(ticket.id) ?? [];
        // Serialize a late legacy comment with edits to the destination record.
        if (ticket.copiedRecordId)
          await tx.$executeRaw`SELECT id FROM collection_records WHERE id = ${ticket.copiedRecordId} AND "spaceId" = ${spaceId} AND "collectionId" = ${collectionId} FOR UPDATE`;
        const prior = ticket.copiedRecordId
          ? await tx.collectionRecord.findFirstOrThrow({
              where: { id: ticket.copiedRecordId, collectionId, spaceId },
            })
          : null;
        const changed = ticket.copiedVersion?.getTime() !== ticket.updatedAt.getTime();
        if (prior && changed && prior.updatedAt.getTime() !== ticket.copiedVersion?.getTime())
          throw new Error("Both the legacy ticket and its Collection record changed");
        const values: Prisma.InputJsonObject = {
          ...(prior
            ? readJsonColumn(
                z.record(z.string(), z.json()),
                prior.values,
                { table: "collection_records", column: "values", id: prior.id },
                "reject",
              )
            : {}),
          ...(!prior || changed
            ? {
                ticket_id: `${board.ticketPrefix}-${ticket.number}`,
                title: ticket.title,
                status: ticket.status,
                priority: ticket.priority,
                description: ticket.description,
                assignee: ticket.assigneeName,
              }
            : {}),
        };
        const data = {
          values: additions.length
            ? {
                ...values,
                comments: [values.comments, formatTicketComments(additions)]
                  .filter(Boolean)
                  .join("\n\n"),
              }
            : values,
          archivedAt: prior && !changed ? prior.archivedAt : ticket.archivedAt,
          updatedAt:
            prior && prior.updatedAt > ticket.updatedAt ? prior.updatedAt : ticket.updatedAt,
        };
        const record = prior
          ? await tx.collectionRecord.update({
              where: { id: prior.id, spaceId, collectionId },
              data,
            })
          : await tx.collectionRecord.create({
              data: {
                ...data,
                spaceId,
                collectionId,
                createdAt: ticket.createdAt,
                createdByBotId: ticket.createdByBotId,
                createdByUserId: ticket.createdByUserId,
              },
            });
        if (!prior)
          await tx.collectionRecordKey.create({
            data: {
              spaceId,
              collectionId,
              recordId: record.id,
              kind: "source",
              value: `board_ticket:${ticket.id}`,
            },
          });
        await tx.$executeRaw`UPDATE tickets SET "copiedRecordId" = ${record.id}, "copiedVersion" = "updatedAt" WHERE id = ${ticket.id}`;
        if (additions.length)
          await tx.$executeRaw`UPDATE ticket_comments SET "copiedVersion" = "updatedAt" WHERE "ticketId" = ${ticket.id}`;
      }
      await tx.$executeRaw`UPDATE boards SET "copiedCollectionId" = ${collectionId}, "copiedVersion" = "updatedAt" WHERE id = ${board.id} AND "copiedVersion" IS DISTINCT FROM "updatedAt"`;
      return {
        boards: board.copiedCollectionId ? 0 : 1,
        tickets: pending.filter((t) => !t.copiedRecordId).length,
      };
    },
    { timeout: 300_000 },
  );
}
