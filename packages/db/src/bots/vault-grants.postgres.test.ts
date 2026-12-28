import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { createDb } from "../database/client.js";
import { asSystem, runAsSystem, runAsTenant } from "../database/row-security.js";
import { provisionMessagingIdentity } from "../messaging/messaging.js";

const databaseUrl = process.env.DATABASE_URL;

it.skipIf(process.env.VERIFY_DATABASE !== "1" || !databaseUrl)(
  "removes a deleted bot from only its owner's vault grants",
  async () => {
    const { prisma, pool } = createDb(databaseUrl!);
    const system = asSystem(prisma);
    const provision = () =>
      runAsSystem("test fixture", () =>
        provisionMessagingIdentity(prisma, { provider: "test", address: `grant-${randomUUID()}` }),
      );
    const owner = await provision();
    const other = await provision();
    try {
      const grant = (userId: string, name: string, providerBotIds: string[]) => ({
        id: `${userId}-${name}`,
        userId,
        name,
        origin: "https://example.test",
        auth: {},
        ciphertext: "fixture",
        providerBotIds,
      });
      const scoped = grant(owner.userId, "scoped", [owner.botId, "another-bot"]);
      const wildcard = grant(owner.userId, "wildcard", ["*"]);
      const last = grant(owner.userId, "last", [owner.botId]);
      const otherGrant = grant(other.userId, "other", [owner.botId]);
      await system.vaultCredential.createMany({ data: [scoped, wildcard, last, otherGrant] });
      await runAsTenant(owner, () => prisma.bot.delete({ where: { id: owner.botId } }));

      const grants = await system.vaultCredential.findMany({
        where: { id: { in: [scoped.id, wildcard.id, last.id, otherGrant.id] } },
        select: { id: true, providerBotIds: true, policy: true },
      });
      expect(
        Object.fromEntries(grants.map(({ id, providerBotIds }) => [id, providerBotIds])),
      ).toEqual({
        [scoped.id]: ["another-bot"],
        [wildcard.id]: ["*"],
        [last.id]: [],
        [otherGrant.id]: [owner.botId],
      });
      expect(grants.find(({ id }) => id === last.id)?.policy).toBe("off");
    } finally {
      await system.user.deleteMany({ where: { id: { in: [owner.userId, other.userId] } } });
      await prisma.$disconnect();
      await pool.end();
    }
  },
);
