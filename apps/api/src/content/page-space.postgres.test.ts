import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import { asSystem, createDb, IsolationError, runAsTenant } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import {
  addPageComment,
  getPageReview,
  listPageReviews,
  pageComments,
  pageSpaceAccess,
  savePageReaderState,
  setPageSpaceAccess,
} from "./page-collaboration.js";
import { askPageRevision } from "./page-revisions.js";
import { storedPageBinding } from "./page-source.js";
import { setPageVisibility } from "./pages.js";

it.skipIf(process.env.VERIFY_DATABASE !== "1" || !process.env.DATABASE_URL)(
  "limits shared dashboards to the receiving Space and revokes interaction without letting its members call the source bot",
  async () => {
    const db = createDb(process.env.DATABASE_URL!, { poolMax: 1 });
    const tx = asSystem(db.prisma);
    const org = randomUUID(),
      other = randomUUID(),
      marketing = randomUUID(),
      sales = randomUUID(),
      outside = randomUUID();
    const owner = { userId: randomUUID(), spaceId: marketing } as Actor;
    const reader = { userId: randomUUID(), spaceId: sales } as Actor;
    const deps = {
      prisma: db.prisma,
      events: { publishSpaceChange: vi.fn(async () => {}) },
    } as unknown as Parameters<typeof setPageSpaceAccess>[0];
    const createdAt = new Date();
    try {
      for (const id of [org, other])
        await tx.organization.create({ data: { id, name: id, slug: id, createdAt } });
      for (const u of [owner, reader]) {
        await tx.user.create({
          data: {
            id: u.userId,
            name: "Tester",
            email: `${u.userId}@example.test`,
            emailVerified: true,
          },
        });
        for (const organizationId of [org, other])
          await tx.member.create({
            data: { id: randomUUID(), userId: u.userId, organizationId, role: "member", createdAt },
          });
      }
      for (const id of [marketing, sales, outside]) {
        const organizationId = id === outside ? other : org;
        await tx.space.create({ data: { id, organizationId, name: id } });
        for (const user of id === marketing ? [owner] : [owner, reader])
          await tx.spaceMember.create({
            data: {
              id: randomUUID(),
              spaceId: id,
              userId: user.userId,
              organizationId,
              role: "member",
              createdAt,
            },
          });
      }
      const page = await tx.page.create({
        data: {
          spaceId: marketing,
          userId: owner.userId,
          title: "Leads",
          visibility: "people",
          currentVersion: 2,
          versions: {
            create: [1, 2].map((version) => ({
              version,
              title: "Leads",
              source: "",
              code: "",
              abilities: [],
            })),
          },
        },
      });
      const pageId = page.id;
      const set = (access: "view" | "interact" | null, spaceId = sales) =>
        setPageSpaceAccess(deps, owner, { pageId, spaceId, access });
      const read = () => getPageReview(db.prisma, reader, { pageId });
      await expect(read()).rejects.toBeInstanceOf(IsolationError);
      await expect(set("view", outside)).rejects.toBeInstanceOf(IsolationError);
      await set("view");
      expect(await pageSpaceAccess(db.prisma, owner, pageId)).toMatchObject([
        { id: sales, access: "view" },
      ]);
      expect((await listPageReviews(db.prisma, reader)).items).toContainEqual({
        id: pageId,
        title: "Leads",
      });
      expect(await read()).toMatchObject({ readOnly: true, canRequestRevision: false });
      await expect(
        getPageReview(db.prisma, { ...reader, spaceId: outside }, { pageId }),
      ).rejects.toBeInstanceOf(IsolationError);
      await expect(getPageReview(db.prisma, reader, { pageId, version: 1 })).rejects.toBeInstanceOf(
        IsolationError,
      );
      await expect(
        storedPageBinding(db.prisma)(reader, { pageId, version: 1, sourceId: "leads" }),
      ).rejects.toBeInstanceOf(IsolationError);
      await expect(
        setPageSpaceAccess(deps, reader, { pageId, spaceId: sales, access: "interact" }),
      ).rejects.toBeInstanceOf(IsolationError);
      const post = () =>
        addPageComment(deps, reader, {
          pageId,
          version: 2,
          submissionId: randomUUID(),
          section: "Sales",
          body: "Follow up",
        });
      await expect(post()).rejects.toBeInstanceOf(IsolationError);
      await expect(savePageReaderState(db.prisma, reader, pageId, {})).rejects.toBeInstanceOf(
        IsolationError,
      );
      await set("interact");
      const comment = await post();
      expect((await pageComments(db.prisma, reader, { pageId })).items[0]?.body).toBe("Follow up");
      const start = vi.fn();
      await expect(
        askPageRevision({ ...deps, jobs: {} as never, start }, reader, {
          pageId,
          commentId: comment.id,
        }),
      ).rejects.toBeInstanceOf(IsolationError);
      expect(start).not.toHaveBeenCalled();
      await set("view");
      await expect(post()).rejects.toBeInstanceOf(IsolationError);
      await set(null);
      await expect(read()).rejects.toBeInstanceOf(IsolationError);
      await set("view");
      const visibility = async (visibility: "private" | "people") =>
        runAsTenant(owner, () =>
          setPageVisibility(
            {
              ...deps,
              webOrigin: "https://example.test",
              artifacts: {} as never,
              secrets: {} as never,
            },
            owner,
            { pageId, visibility },
            new AbortController().signal,
          ),
        );
      vi.mocked(deps.events.publishSpaceChange!).mockClear();
      await visibility("private");
      expect(deps.events.publishSpaceChange).toHaveBeenCalledWith(sales, "pages");
      await visibility("people");
      await expect(read()).rejects.toBeInstanceOf(IsolationError);
      await set("view");
      await tx.spaceMember.deleteMany({ where: { spaceId: sales, userId: reader.userId } });
      await expect(read()).rejects.toBeInstanceOf(IsolationError);
    } finally {
      await tx.organization.deleteMany({ where: { id: { in: [org, other] } } });
      await tx.user.deleteMany({ where: { id: { in: [owner.userId, reader.userId] } } });
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  },
  30000,
);
