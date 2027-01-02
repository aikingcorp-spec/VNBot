import type { Actor } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { modelDisconnectPreview } from "./model-pins.js";

const actor = {
  spaceId: "space-1",
  userId: "user-1",
  email: "user@rakazo.test",
  isDeploymentOwner: true,
} satisfies Actor;

type Role = { role: string; position: number };

function fixture(input: {
  connections: string[];
  accountRoles?: Role[];
  spaceRoles?: Role[];
  bots?: string[];
  /** Of those bots, the ones on a fixed connection. */
  pinnedBots?: string[];
  routines?: string[];
  lockedProvider?: string;
  /** The Space belongs to someone else, who has a connection to the same provider. */
  ownerConnected?: boolean;
  /** Nothing but this connection can run a model. */
  noMain?: boolean;
}) {
  const named = (names: string[] = []) =>
    vi.fn(async () =>
      names.map((name) => ({
        name,
        spaceId: "space-1",
        modelCredentialId: input.pinnedBots?.includes(name) ? "only" : null,
      })),
    );
  const prisma = {
    spacePolicy: {
      findUnique: async () =>
        input.lockedProvider ? { modelProvider: input.lockedProvider, modelId: "locked" } : null,
    },
    spaceMember: {
      findUnique: async () => null,
      findFirst: async () => ({ userId: input.ownerConnected ? "owner" : "user-1" }),
    },
    spaceSettingOverride: { findUnique: async () => null },
    deploymentSettings: { findUnique: async () => null },
    userModelPreference: { findFirst: async () => null },
    userModelCredential: {
      findMany: vi.fn(async () => input.connections.map((id) => ({ id }))),
      findFirst: async ({ where }: { where: { userId?: string } }) =>
        input.ownerConnected && where.userId === "owner" ? { id: "owner-connection" } : null,
    },
    userModelRoleChoice: { findMany: vi.fn(async () => input.accountRoles ?? []) },
    spaceModelRoleChoice: { findMany: vi.fn(async () => input.spaceRoles ?? []) },
    bot: { findMany: named(input.bots), count: vi.fn(async () => input.bots?.length ?? 0) },
    routine: {
      findMany: named(input.routines),
      count: vi.fn(async () => input.routines?.length ?? 0),
    },
  };
  const env = {
    defaultProvider: "provider-b",
    defaultModel: "main",
    deploymentModelConfigured: !input.noMain,
  };
  const preview = (credentialId: string) =>
    modelDisconnectPreview({ prisma, env } as unknown as RouterDeps, actor, {
      provider: "provider-a",
      credentialId,
    });
  return { prisma, preview };
}

describe("modelDisconnectPreview", () => {
  it("names the member's bots and routines when the provider's last connection goes", async () => {
    const { prisma, preview } = fixture({
      connections: ["only"],
      accountRoles: [{ role: "main", position: 0 }],
      bots: ["Inbox", "Scout"],
      pinnedBots: ["Scout"],
      routines: ["Morning digest", "Inbox"],
    });

    await expect(preview("only")).resolves.toEqual({
      mainModel: true,
      otherChoice: false,
      usedBy: ["Inbox", "Scout", "Morning digest"],
      usedByTotal: 4,
      lastConnection: {
        fallsBack: { names: ["Inbox"], total: 1 },
        stops: { names: ["Scout", "Morning digest", "Inbox"], total: 3 },
      },
    });
    // The legacy rows without a funding pin ran on the last connection, so they count too.
    expect(prisma.userModelRoleChoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [{ credentialId: { in: ["only"] } }, { credentialId: null, creditOfferingId: null }],
        }),
      }),
    );
    expect(prisma.bot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: "user-1",
          modelProvider: "provider-a",
          archivedAt: null,
          space: { memberships: { some: { userId: "user-1" } } },
        },
        take: 3,
      }),
    );
    // A routine that is switched off has no runs to stop.
    expect(prisma.routine.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ active: true }) }),
    );
  });

  it.each([
    ["no main AI is left", { noMain: true }, [], ["Inbox", "Scout", "Digest"]],
    ["the Space locks another provider's model", { lockedProvider: "provider-b" }, [], []],
    [
      "the Space locks a model of this provider",
      { lockedProvider: "provider-a" },
      [],
      ["Inbox", "Scout", "Digest"],
    ],
    ["the Space owner has the same provider", { ownerConnected: true }, [], ["Scout"]],
  ])("promises the main AI only where it will answer: %s", async (_case, space, main, stops) => {
    const { preview } = fixture({
      connections: ["only"],
      bots: ["Inbox", "Scout"],
      pinnedBots: ["Scout"],
      routines: ["Digest"],
      ...space,
    });
    expect((await preview("only")).lastConnection).toEqual({
      fallsBack: { names: main, total: main.length },
      stops: { names: stops, total: stops.length },
    });
  });

  it("reports provider pins without naming them when another connection remains", async () => {
    const { prisma, preview } = fixture({
      connections: ["personal", "work"],
      spaceRoles: [{ role: "main", position: 1 }],
      bots: ["Inbox"],
    });

    await expect(preview("work")).resolves.toEqual({
      mainModel: false,
      otherChoice: true,
      usedBy: [],
      usedByTotal: 1,
    });
    expect(prisma.bot.findMany).not.toHaveBeenCalled();
    expect(prisma.routine.findMany).not.toHaveBeenCalled();
    expect(prisma.spaceModelRoleChoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ OR: [{ credentialId: { in: ["work"] } }] }),
      }),
    );
  });

  it("reports nothing for a connection that is not the member's", async () => {
    const { prisma, preview } = fixture({ connections: ["mine"], bots: ["Inbox"] });

    await expect(preview("someone-elses")).resolves.toEqual({
      mainModel: false,
      otherChoice: false,
      usedBy: [],
      usedByTotal: 0,
    });
    expect(prisma.bot.findMany).not.toHaveBeenCalled();
  });
});
