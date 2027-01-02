import { retry } from "@rakazo/core";
import { z } from "zod";
import { rowLockClause } from "../database/row-locks.js";
import { contentEncryptionOf, loadSpaceContentKeys } from "../encryption/content-encryption.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { Prisma } from "../generated/prisma/client.js";
import { advisoryLock, legacyBoardCopyLock, tryAdvisoryLock } from "./advisory-locks.js";
import { readJsonColumn } from "./json-column.js";
import { migratedBoardShape, VI } from "./migrated-board-shape.js";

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
  copiedName: string | null;
  copiedArchivedAt: Date | null;
};

type LegacyTicketRow = {
  id: string;
  boardId: string;
  copiedRecordId: string | null;
  copiedVersion: Date | null;
  spaceId: string;
  copiedTicketId: string | null;
  copiedTitle: string | null;
  copiedDescription: string | null;
  copiedStatus: string | null;
  copiedPriority: string | null;
  copiedAssignee: string | null;
  copiedArchivedAt: Date | null;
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
export async function prepareBoardExport(prisma: PrismaClient, userId: string) {
  const incompleteBoards: string[] = [];
  if (!(await legacyBoardsPresent(prisma))) return { busy: false, incompleteBoards };
  const pending = await prisma.$queryRaw<
    Array<{ id: string; spaceId: string; name: string; spaceName: string }>
  >`
      SELECT b.id, b."spaceId", b.name, s.name AS "spaceName" FROM boards b
      JOIN space_members m ON m."spaceId" = b."spaceId" AND m."userId" = ${userId}
      JOIN spaces s ON s.id = b."spaceId" AND s."deletingAt" IS NULL
      WHERE (${legacyMember} = m."userId" OR (m.role = 'owner' AND ${legacyMember} IS NULL
        AND COALESCE(to_jsonb(b)->>'visibility', 'shared') IN ('shared','space')))
        AND (${pendingBoard})
      ORDER BY s.name, b.name, b.id
  `;
  // The worker runs at startup. Retry late writes and failed copies here too.
  for (const board of pending) {
    try {
      const result = await retry(() => copyBoard(prisma, board, true), { attempts: 2 });
      if (result === null) return { busy: true, incompleteBoards };
    } catch {
      incompleteBoards.push(`${board.spaceName} — ${board.name.trim() || VI.board}`);
    }
  }
  return { busy: false, incompleteBoards };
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

// The baseline is the last source value, even when Collections won a previous conflict.
// Older copies have only a row timestamp. If both changed, keep the visible value.
function reconcile(
  source: { updatedAt: Date; copiedVersion: Date | null },
  destination: { updatedAt: Date },
) {
  const notes: string[] = [];
  function field<T>(label: string, baseline: T | undefined, incoming: T, visible: T): T {
    if (incoming === visible || incoming === baseline) return visible;
    if (
      baseline !== undefined
        ? visible === baseline
        : destination.updatedAt.getTime() === source.copiedVersion?.getTime()
    )
      return incoming;
    const newer = baseline !== undefined && source.updatedAt > destination.updatedAt;
    const lost = newer ? visible : incoming;
    const value =
      typeof lost === "string" &&
      (label === VI.status || label === VI.priority) &&
      Object.hasOwn(VI, lost)
        ? VI[lost as keyof typeof VI]
        : lost;
    notes.push(
      `${newer ? "Trước khi gộp bảng cũ" : "Từ bảng cũ"} · ${label}: ${value || "(trống)"}`,
    );
    return newer ? incoming : visible;
  }
  function archive(baseline: Date | null | undefined, incoming: Date | null, visible: Date | null) {
    const date = field(
      "Ngày lưu trữ",
      baseline === undefined ? undefined : (baseline?.toISOString() ?? null),
      incoming?.toISOString() ?? null,
      visible?.toISOString() ?? null,
    );
    return date ? new Date(date) : null;
  }
  return {
    field,
    archive,
    notes,
    updatedAt: new Date(Math.max(source.updatedAt.getTime(), destination.updatedAt.getTime())),
  };
}

async function copyBoard(
  prisma: PrismaClient,
  source: { id: string; spaceId: string },
  forExport = false,
) {
  await loadSpaceContentKeys(prisma, source.spaceId);
  return prisma.$transaction(
    async (tx) => {
      const lock = legacyBoardCopyLock(source.id);
      if (forExport) {
        if (!(await tryAdvisoryLock(tx, lock))) return null;
      } else await advisoryLock(tx, lock);
      const [board] = await tx.$queryRaw<LegacyBoardRow[]>`
        SELECT b.id, b."spaceId", b.name, b."ticketPrefix", b."createdAt", b."updatedAt", b."copiedCollectionId", b."copiedVersion",
          b."copiedName", b."copiedArchivedAt", ${legacyMember} AS "memberUserId",
          to_jsonb(b)->>'visibility' AS visibility,
          COALESCE(to_jsonb(b)->>'createdByUserId', to_jsonb(b)->>'ownerUserId') AS "createdByUserId",
          to_jsonb(b)->>'createdByBotId' AS "createdByBotId",
          (to_jsonb(b)->>'archivedAt')::timestamp AS "archivedAt"
        FROM boards b WHERE id = ${source.id} AND b."spaceId" = ${source.spaceId} ${rowLockClause("update")}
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
        WHERE t."boardId" = ${board.id} ORDER BY t.number ${rowLockClause("update", { of: ["t"] })}
      `;
      const comments = await tx.$queryRaw<LegacyCommentRow[]>`
        SELECT c.*, bot.name AS "authorBotName", u.name AS "authorUserName"
        FROM ticket_comments c JOIN tickets t ON t.id = c."ticketId"
        LEFT JOIN bots bot ON bot.id = c."authorBotId" AND bot."spaceId" = c."spaceId"
        LEFT JOIN "user" u ON u.id = c."authorUserId"
        WHERE t."boardId" = ${board.id} ORDER BY c."createdAt", c.id ${rowLockClause("update", { of: ["c"] })}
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
        await tx.$executeRaw`SELECT id FROM collections WHERE id = ${collectionId} AND "spaceId" = ${spaceId} ${rowLockClause("update")}`;
        const previous = await tx.collection.findFirstOrThrow({
          where: { id: collectionId, spaceId, memberUserId },
          select: { name: true, archivedAt: true, updatedAt: true },
        });
        const changed = board.copiedVersion?.getTime() !== board.updatedAt.getTime();
        if (changed) {
          // A name has one holder: the newer one, or the one people already see.
          const merge = reconcile(board, previous);
          const mergedName = merge.field(
            "Tên bảng",
            board.copiedName ?? undefined,
            name,
            previous.name,
          );
          const archivedAt = merge.archive(
            board.copiedName === null ? undefined : board.copiedArchivedAt,
            board.archivedAt,
            previous.archivedAt,
          );
          await tx.collection.update({
            where: { id: collectionId, spaceId, memberUserId },
            data: {
              name: mergedName,
              archivedAt,
              updatedAt: merge.updatedAt,
            },
          });
        }
      }
      for (const ticket of pending) {
        const additions = pendingComments.get(ticket.id) ?? [];
        // Serialize a late legacy comment with edits to the destination record.
        if (ticket.copiedRecordId)
          await tx.$executeRaw`SELECT id FROM collection_records WHERE id = ${ticket.copiedRecordId} AND "spaceId" = ${spaceId} AND "collectionId" = ${collectionId} ${rowLockClause("update")}`;
        const prior = ticket.copiedRecordId
          ? await tx.collectionRecord.findFirstOrThrow({
              where: { id: ticket.copiedRecordId, collectionId, spaceId },
            })
          : null;
        const changed = ticket.copiedVersion?.getTime() !== ticket.updatedAt.getTime();
        const fields = {
          ticket_id: `${board.ticketPrefix}-${ticket.number}`,
          title: ticket.title,
          status: ticket.status,
          priority: ticket.priority,
          description: ticket.description,
          assignee: ticket.assigneeName,
        };
        const values: Record<string, Prisma.InputJsonValue | null> = prior
          ? readJsonColumn(
              z.record(z.string(), z.json()),
              prior.values,
              { table: "collection_records", column: "values", id: prior.id },
              "reject",
            )
          : { ...fields };
        const comments = [values.comments, formatTicketComments(additions)];
        let archivedAt = prior ? prior.archivedAt : ticket.archivedAt;
        let updatedAt = prior ? prior.updatedAt : ticket.updatedAt;
        if (prior && changed) {
          const baseline =
            ticket.copiedTitle === null
              ? undefined
              : {
                  id: ticket.id,
                  boardId: ticket.boardId,
                  spaceId,
                  ticket_id: ticket.copiedTicketId,
                  title: ticket.copiedTitle,
                  status: ticket.copiedStatus,
                  priority: ticket.copiedPriority,
                  description: ticket.copiedDescription,
                  assignee: ticket.copiedAssignee,
                };
          if (baseline) await encryption.openRows("Ticket", [baseline]);
          const merge = reconcile(ticket, prior);
          for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
            values[key] = merge.field(VI[key], baseline?.[key], fields[key], values[key] ?? null);
          }
          archivedAt = merge.archive(
            baseline && ticket.copiedArchivedAt,
            ticket.archivedAt,
            prior.archivedAt,
          );
          updatedAt = merge.updatedAt;
          comments.push(...merge.notes);
        }
        if (comments.slice(1).some(Boolean))
          values.comments = comments.filter(Boolean).join("\n\n");
        const data = { values, archivedAt, updatedAt };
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
        // Copy the original ciphertext in SQL. Decrypted titles and descriptions stay in memory.
        await tx.$executeRaw`UPDATE tickets SET "copiedRecordId" = ${record.id}, "copiedVersion" = "updatedAt",
          "copiedTicketId" = ${fields.ticket_id}, "copiedTitle" = title, "copiedDescription" = description,
          "copiedStatus" = status, "copiedPriority" = priority, "copiedAssignee" = ${ticket.assigneeName},
          "copiedArchivedAt" = "archivedAt" WHERE id = ${ticket.id}`;
        if (additions.length)
          await tx.$executeRaw`UPDATE ticket_comments SET "copiedVersion" = "updatedAt" WHERE "ticketId" = ${ticket.id}`;
      }
      await tx.$executeRaw`UPDATE boards SET "copiedCollectionId" = ${collectionId}, "copiedVersion" = "updatedAt",
        "copiedName" = ${name}, "copiedArchivedAt" = ${board.archivedAt} WHERE id = ${board.id} AND "copiedVersion" IS DISTINCT FROM "updatedAt"`;
      return {
        boards: board.copiedCollectionId ? 0 : 1,
        tickets: pending.filter((t) => !t.copiedRecordId).length,
      };
    },
    { timeout: 300_000 },
  );
}
