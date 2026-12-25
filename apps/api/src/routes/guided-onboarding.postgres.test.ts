import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import {
  asSystem,
  bootstrapUserSpace,
  createDb,
  createOrganizationForUser,
  personalOrganizationSlug,
  runAsSystem,
} from "@rakazo/db";
import { afterAll, describe, expect, it } from "vitest";
import type { RouterDeps } from "../router.js";
import { needsGuidedOnboarding } from "./shared.js";

const databaseUrl = process.env.VERIFY_DATABASE === "1" ? process.env.DATABASE_URL : undefined;

describe.skipIf(!databaseUrl)("guided onboarding eligibility", () => {
  const handles = databaseUrl ? createDb(databaseUrl) : undefined;
  const userIds: string[] = [];

  afterAll(async () => {
    if (!handles) return;
    try {
      await runAsSystem("clean guided onboarding eligibility fixtures", async () => {
        if (userIds.length) {
          await handles.prisma.user.deleteMany({ where: { id: { in: userIds } } });
        }
      });
    } finally {
      await handles.prisma.$disconnect();
      await handles.pool.end();
    }
  });

  function makeActor(userId: string, spaceId: string, email: string): Actor {
    return { userId, spaceId, email, isDeploymentOwner: false };
  }

  it("keeps the column default false so accounts from an older release skip the interview", async () => {
    const prisma = handles!.prisma;
    const system = asSystem(prisma);
    const userId = `legacy-${randomUUID()}`;
    const email = `${userId}@example.test`;
    userIds.push(userId);
    const created = await runAsSystem("create legacy user", async () => {
      const user = await system.user.create({ data: { id: userId, name: "Legacy", email } });
      const { spaceId } = await bootstrapUserSpace(system, { id: userId });
      return { user, spaceId };
    });
    expect(created.user.guidedOnboarding).toBe(false);
    await expect(
      needsGuidedOnboarding(
        { prisma } as Pick<RouterDeps, "prisma">,
        makeActor(userId, created.spaceId, email),
        { guidedOnboarding: created.user.guidedOnboarding, signupSurvey: null },
      ),
    ).resolves.toBe(false);
  });

  it("shows the interview on a new account's own first Space and hides it after chat history or another Space/org", async () => {
    const prisma = handles!.prisma;
    const system = asSystem(prisma);
    const userId = `new-${randomUUID()}`;
    const email = `${userId}@example.test`;
    userIds.push(userId);
    const { spaceId } = await runAsSystem("create new user", async () => {
      await system.user.create({
        data: { id: userId, name: "New", email, guidedOnboarding: true },
      });
      return bootstrapUserSpace(system, { id: userId });
    });
    const deps = { prisma } as Pick<RouterDeps, "prisma">;
    await expect(
      needsGuidedOnboarding(deps, makeActor(userId, spaceId, email), {
        guidedOnboarding: true,
        signupSurvey: null,
      }),
    ).resolves.toBe(true);

    // Simulates native mobile without billing: chats without submitting a signup survey.
    const secondSpaceId = await runAsSystem("add chat history and second space/org", async () => {
      const personalOrg = await system.organization.findUniqueOrThrow({
        where: { slug: personalOrganizationSlug(userId) },
        select: { id: true },
      });
      await system.bot.create({
        data: {
          spaceId,
          userId,
          name: "Mobile Bot",
          color: "blue",
        },
      });
      const second = await system.space.create({
        data: {
          id: randomUUID(),
          organizationId: personalOrg.id,
          name: "Second Space",
          isDefault: false,
          createdByUserId: userId,
        },
        select: { id: true },
      });
      return second.id;
    });

    for (const candidateSpaceId of [spaceId, secondSpaceId]) {
      await expect(
        needsGuidedOnboarding(deps, makeActor(userId, candidateSpaceId, email), {
          guidedOnboarding: true,
          signupSurvey: null,
        }),
      ).resolves.toBe(false);
    }

    const secondOrg = await runAsSystem("create second org", () =>
      createOrganizationForUser(system, { userId, name: "Second Org" }),
    );
    await expect(
      needsGuidedOnboarding(deps, makeActor(userId, secondOrg.defaultSpaceId, email), {
        guidedOnboarding: true,
        signupSurvey: null,
      }),
    ).resolves.toBe(false);
  });

  it("hides the interview for invited users even after they create another Space or organization", async () => {
    const prisma = handles!.prisma;
    const system = asSystem(prisma);
    const ownerId = `owner-${randomUUID()}`;
    const guestId = `guest-${randomUUID()}`;
    const guestEmail = `${guestId}@example.test`;
    userIds.push(ownerId, guestId);

    const { ownerSpaceId, guestOrgSpaceId } = await runAsSystem("seed invited user", async () => {
      await system.user.create({
        data: { id: ownerId, name: "Owner", email: `${ownerId}@example.test` },
      });
      const ownerSpace = await bootstrapUserSpace(system, { id: ownerId });
      const ownerOrg = await system.organization.findUniqueOrThrow({
        where: { slug: personalOrganizationSlug(ownerId) },
        select: { id: true },
      });
      await system.user.create({
        data: { id: guestId, name: "Guest", email: guestEmail, guidedOnboarding: true },
      });
      await system.member.create({
        data: {
          id: randomUUID(),
          organizationId: ownerOrg.id,
          userId: guestId,
          role: "member",
          createdAt: new Date(),
        },
      });
      // Joining an organization also adds the person to its default Space.
      expect(
        await system.spaceMember.count({
          where: { userId: guestId, spaceId: ownerSpace.spaceId },
        }),
      ).toBe(1);
      const ownOrg = await createOrganizationForUser(system, {
        userId: guestId,
        name: "Guest Second Org",
      });
      return { ownerSpaceId: ownerSpace.spaceId, guestOrgSpaceId: ownOrg.defaultSpaceId };
    });

    const deps = { prisma } as Pick<RouterDeps, "prisma">;
    await expect(
      needsGuidedOnboarding(deps, makeActor(guestId, ownerSpaceId, guestEmail), {
        guidedOnboarding: true,
        signupSurvey: null,
      }),
    ).resolves.toBe(false);
    await expect(
      needsGuidedOnboarding(deps, makeActor(guestId, guestOrgSpaceId, guestEmail), {
        guidedOnboarding: true,
        signupSurvey: null,
      }),
    ).resolves.toBe(false);
  });
});
