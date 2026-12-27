import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { listCollectionRecords, listCollections } from "../artifacts/collections.js";
import { contentEncryptionOf } from "../encryption/content-encryption.js";
import { LocalKeyProvider, masterKeysFromEnv } from "../encryption/content-keys.js";
import { provisionMessagingIdentity } from "../messaging/messaging.js";
import { createDb } from "./client.js";
import {
  hasPendingBoardExport,
  migrateBoardsToCollections,
} from "./migrate-boards-to-collections.js";
import { runAsSystem, runAsTenant } from "./row-security.js";

const databaseUrl = process.env.DATABASE_URL;
const migration = (name: string) =>
  readFileSync(new URL(`../../prisma/migrations/${name}/migration.sql`, import.meta.url), "utf8");

it.skipIf(process.env.VERIFY_DATABASE !== "1" || !databaseUrl)(
  "keeps encrypted boards private, rolls back a partial copy and holds the drop through retries",
  () =>
    runAsSystem("legacy boards fixture", async () => {
      // Keep the legacy tables local to this connection, including on a fresh, already dropped schema.
      const { prisma, pool } = createDb(databaseUrl!, {
        poolMax: 1,
        encryptContent: true,
        keyProvider: new LocalKeyProvider([
          { id: "board-test", key: randomBytes(32) },
          ...masterKeysFromEnv(),
        ]),
      });
      const { spaceId, userId } = await provisionMessagingIdentity(prisma, {
        provider: "test",
        address: randomUUID(),
      });
      try {
        await pool.query(
          migration("20261009120000_add_boards")
            .split("-- CreateIndex")[0]!
            .replaceAll("CREATE TABLE", "CREATE TEMP TABLE"),
        );
        await pool.query(
          'ALTER TABLE boards ADD COLUMN "memberUserId" text, ADD COLUMN "createdByUserId" text',
        );
        await pool.query(migration("20261231230000_ticket_archive"));
        await pool.query(
          migration("20270316005900_track_board_copy").replace(
            "FUNCTION legacy_boards_pending",
            "FUNCTION pg_temp.legacy_boards_pending",
          ),
        );
        const pending = async () =>
          (await pool.query("SELECT pg_temp.legacy_boards_pending() AS pending")).rows[0].pending;
        await prisma.$executeRaw`INSERT INTO boards (id,"spaceId","updatedAt","memberUserId","createdByUserId")
        VALUES ('a',${spaceId},now(),null,null), ('b',${spaceId},now(),${userId},${userId})`;
        const encryption = contentEncryptionOf(prisma)!;
        const ticket = await encryption.sealRow("Ticket", {
          id: "one",
          boardId: "b",
          spaceId,
          title: "Private title",
          description: "Hidden notes",
        });
        const comment = await encryption.sealRow("TicketComment", {
          id: "reply",
          ticketId: "one",
          spaceId,
          body: "Private comment",
        });
        expect(ticket.title).not.toBe("Private title");
        expect(comment.body).not.toBe("Private comment");
        await prisma.$executeRaw`INSERT INTO tickets (id,"boardId","spaceId",number,title,description,"createdByUserId","updatedAt","archivedAt")
        VALUES ('one','b',${spaceId},1,${ticket.title},${ticket.description},${userId},now(),now()),
               ('two','b',${spaceId},2,'Second',null,'missing-user',now(),null),
               ('shared','a',${spaceId},1,'Shared',null,null,now(),null)`;
        await prisma.$executeRaw`INSERT INTO ticket_comments (id,"ticketId","spaceId",body,"updatedAt","authorUserId")
        VALUES ('reply','one',${spaceId},${comment.body},now(),${userId})`;
        expect(await pending()).toBe(true);
        expect(await hasPendingBoardExport(prisma, userId)).toBe(true);
        expect(await hasPendingBoardExport(prisma, randomUUID())).toBe(false);
        await expect(migrateBoardsToCollections(prisma)).rejects.toMatchObject({ code: "P2003" });
        expect(await hasPendingBoardExport(prisma, userId)).toBe(true);
        expect(await pending()).toBe(true);
        expect(await prisma.collectionRecord.count({ where: { spaceId } })).toBe(1);
        await prisma.$executeRaw`UPDATE tickets SET "createdByUserId"=null WHERE id='two'`;
        expect(await migrateBoardsToCollections(prisma)).toEqual({
          boardsMigrated: 1,
          ticketsMigrated: 2,
        });
        expect(await pending()).toBe(false);
        expect(await migrateBoardsToCollections(prisma)).toEqual({
          boardsMigrated: 0,
          ticketsMigrated: 0,
        });
        const board = await prisma.collection.findFirstOrThrow({
          where: { spaceId, memberUserId: userId },
        });
        expect(board.createdByUserId).toBe(userId);
        // Column names are stored text; an account without a language gets Vietnamese.
        expect(JSON.stringify(board.fields)).toContain("Trạng thái");
        const actor = { spaceId, userId: randomUUID() };
        const other = await runAsTenant(actor, () => listCollections(prisma, actor));
        // Another member of the Space cannot open the private board's records either.
        await expect(
          runAsTenant(actor, () =>
            listCollectionRecords(prisma, actor, { collectionId: board.id }),
          ),
        ).rejects.toThrow();
        expect(other.map((c) => c.id)).not.toContain(board.id);
        expect(other.some((c) => c.kind === "migrated_board")).toBe(true);
        const where = { spaceId, collectionId: board.id };
        expect(await prisma.collectionRecord.count({ where })).toBe(2);
        const record = await prisma.collectionRecord.findFirstOrThrow({
          where: { ...where, archivedAt: { not: null } },
        });
        expect(record).toMatchObject({
          createdByUserId: userId,
          values: {
            title: "Private title",
            description: "Hidden notes",
            comments: expect.stringContaining("Private comment"),
          },
        });
        const [raw] = await prisma.$queryRaw<
          { body: string }[]
        >`SELECT "values"::text AS body FROM collection_records WHERE id=${record.id}`;
        expect(raw?.body).not.toContain("Private");
        await prisma.$executeRaw`INSERT INTO ticket_comments (id,"ticketId","spaceId",body,"updatedAt") VALUES ('late','one',${spaceId},'Late reply',now())`;
        expect(await pending()).toBe(true);
        expect(await hasPendingBoardExport(prisma, userId)).toBe(true);
        await migrateBoardsToCollections(prisma);
        expect(await pending()).toBe(false);
        expect(await hasPendingBoardExport(prisma, userId)).toBe(false);
        const updated = await prisma.collectionRecord.findUniqueOrThrow({
          where: { id: record.id },
        });
        expect(updated.values).toMatchObject({
          comments: expect.stringMatching(/Private comment[\s\S]+Late reply/),
        });
        expect(await prisma.collectionRecord.count({ where })).toBe(2);
        await prisma.collection.update({
          where: { id: board.id },
          data: { icon: "star", updatedAt: new Date(board.updatedAt.getTime() + 1000) },
        });
        await prisma.$executeRaw`UPDATE boards SET name='Renamed', "updatedAt"="updatedAt"+interval '2 seconds' WHERE id='b'`;
        await expect(migrateBoardsToCollections(prisma)).rejects.toThrow("Both the legacy board");
        expect(await pending()).toBe(true);
        expect(await hasPendingBoardExport(prisma, userId)).toBe(true);
        const resolved = await prisma.collection.update({
          where: { id: board.id },
          data: { name: "Renamed" },
        });
        expect(resolved.icon).toBe("star");
        await migrateBoardsToCollections(prisma);
        expect(await pending()).toBe(false);
        await prisma.$executeRaw`UPDATE tickets SET "updatedAt"="updatedAt"+interval '1 second' WHERE id='shared'`;
        expect(await hasPendingBoardExport(prisma, userId)).toBe(true);
        await migrateBoardsToCollections(prisma);
        expect(await hasPendingBoardExport(prisma, userId)).toBe(false);
        await prisma.$executeRaw`INSERT INTO boards (id,"spaceId","updatedAt","memberUserId") VALUES ('other',${spaceId},now(),${randomUUID()})`;
        expect(await hasPendingBoardExport(prisma, userId)).toBe(false);
      } finally {
        await prisma.messagingIdentity.deleteMany({ where: { userId } });
        await prisma.organization.deleteMany({ where: { id: spaceId } });
        await prisma.user.deleteMany({ where: { id: userId } });
        await prisma.$disconnect();
        await pool.end();
      }
    }),
);
