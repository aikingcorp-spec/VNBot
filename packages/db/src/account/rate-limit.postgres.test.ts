import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createDb } from "../database/client.js";
import { asSystem } from "../database/row-security.js";
import { pruneRateLimits } from "./rate-limit.js";

const databaseUrl = process.env.DATABASE_URL;
const dbTests = process.env.VERIFY_DATABASE === "1" && databaseUrl ? describe : describe.skip;

dbTests("rate limit retention", () => {
  it("removes stale counters without resetting a live Vietnam day or unrelated auth limits", async () => {
    const db = createDb(databaseUrl!);
    const prisma = asSystem(db.prisma);
    const midnight = Date.UTC(2000, 0, 1, 17);
    const day = 86_400_000;
    const counter = (scope: string, start: number) => ({
      id: randomUUID(),
      key: `${scope}:${randomUUID()}`,
      count: 1,
      lastRequest: BigInt(start),
    });
    const unrelated = counter("auth", midnight - day);
    const active = counter("phone-trial", midnight);
    const rows = [
      counter("redeem", midnight - day),
      counter("mcp", midnight - day),
      counter("phone-trial", midnight - day),
      unrelated,
      active,
    ];
    const where = { id: { in: rows.map(({ id }) => id) } };
    try {
      await prisma.rateLimit.createMany({ data: rows });
      await pruneRateLimits(prisma, new Date(midnight + day - 1));
      const remaining = await prisma.rateLimit.findMany({ where, orderBy: { key: "asc" } });
      expect(remaining).toEqual([unrelated, active]);
    } finally {
      await prisma.rateLimit.deleteMany({ where });
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });
});
