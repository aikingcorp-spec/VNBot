// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { BillingProvider, PhoneVerificationSender } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import {
  asSystem,
  createDb,
  PHONE_CODE_MAX_PER_ACCOUNT_24H,
  phoneCodesUsedToday,
  pruneRateLimits,
  withSecurityRequest,
} from "@rakazo/db";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createBillingService } from "../billing.js";

const databaseUrl = process.env.DATABASE_URL;

describe.skipIf(process.env.VERIFY_DATABASE !== "1" || !databaseUrl)(
  "Cloud phone network budget",
  () => {
    let db: ReturnType<typeof createDb>;
    const provider = {
      describe: () => ({ capabilities: { prepaid: true, currency: "vnd" } }),
    } as unknown as BillingProvider;
    const send = vi.fn<PhoneVerificationSender["send"]>(async () => {});
    const alert = vi.fn(async (_day: string) => {});

    beforeAll(() => {
      db = createDb(databaseUrl!);
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.clearAllMocks();
    });
    afterAll(async () => {
      await db?.prisma.$disconnect();
      await db?.pool.end();
    });

    async function owner(suffix: string): Promise<Actor> {
      const prisma = asSystem(db.prisma);
      const userId = `phone-fixture-user-${suffix}`;
      const organizationId = `phone-fixture-org-${suffix}`;
      const spaceId = `phone-fixture-space-${suffix}`;
      const email = `phone-fixture-${suffix}@example.test`;
      const createdAt = new Date();
      await prisma.user.create({
        data: { id: userId, name: "Fixture owner", email, emailVerified: true },
      });
      await prisma.organization.create({
        data: { id: organizationId, slug: organizationId, name: "Fixture team", createdAt },
      });
      await prisma.space.create({
        data: { id: spaceId, organizationId, name: "Fixture space", isDefault: true },
      });
      await prisma.member.create({
        data: {
          id: userId,
          userId,
          organizationId,
          role: "owner",
          createdAt,
        },
      });
      return { userId, email, spaceId, isDeploymentOwner: false };
    }

    function service(limits: {
      phoneVerificationIpHourlyLimit?: number;
      phoneVerificationIpDailyLimit?: number;
      phoneVerificationDailyLimit?: number;
    }) {
      return createBillingService({
        prisma: db.prisma,
        provider,
        webOrigin: "https://cloud.example.test",
        phoneVerification: {
          send,
          describe: () => ({
            id: "fixture",
            contractVersion: "1",
            adapterVersion: "1",
            capabilities: { channel: "fixture" },
          }),
        },
        phoneVerificationBudgetAlert: alert,
        ...limits,
      });
    }

    function request(billing: ReturnType<typeof service>, actor: Actor, phone: string, ip: string) {
      return withSecurityRequest({ ip }, () => billing.requestTrialCode(actor, phone));
    }

    it("shares /64, stacks the hourly and daily limits and resets at Vietnamese midnight", async () => {
      const a = await owner("a");
      const b = await owner("b");
      const c = await owner("c");
      const billing = service({
        phoneVerificationIpHourlyLimit: 1,
        phoneVerificationIpDailyLimit: 1,
        phoneVerificationDailyLimit: 2,
      });
      const network = "2001:db8:ac1::5";
      const sameNetwork = "2001:0db8:0ac1:0000:abcd::1";
      const different = "2001:db8:ac2::5";
      const nearMidnight = Date.parse("2088-02-12T16:59:59Z");
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(nearMidnight - 3_600_000);
      await expect(request(billing, a, "0900000011", network)).resolves.toMatchObject({ ok: true });
      await expect(request(billing, b, "0900000012", sameNetwork)).rejects.toMatchObject({
        kind: "TOO_MANY_REQUESTS",
        retryAfterSeconds: expect.any(Number),
      });
      vi.setSystemTime(nearMidnight);
      await pruneRateLimits(db.prisma, new Date());
      await expect(request(billing, b, "0900000012", sameNetwork)).rejects.toMatchObject({
        code: "PHONE_NETWORK_DAILY_LIMIT",
      });
      await expect(request(billing, b, "0900000012", different)).resolves.toMatchObject({
        ok: true,
      });
      await expect(request(billing, c, "0900000013", "192.0.2.41")).rejects.toMatchObject({
        code: "PHONE_DAILY_LIMIT",
      });
      expect(send).toHaveBeenCalledTimes(2);
      expect(alert).toHaveBeenCalledTimes(1);
      vi.setSystemTime(nearMidnight + 1000);
      await expect(request(billing, c, "0900000013", sameNetwork)).resolves.toMatchObject({
        ok: true,
      });
      expect(send).toHaveBeenCalledTimes(3);
    });

    it("keeps the network daily limit optional and alerts once without affecting delivery", async () => {
      const a = await owner("d");
      const b = await owner("e");
      const c = await owner("f");
      const d = await owner("g");
      const e = await owner("h");
      const billing = service({ phoneVerificationDailyLimit: 5 });
      alert.mockRejectedValueOnce(new Error("fixture email unavailable"));
      const network = "192.0.2.55";
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2089-02-12T14:00:00Z"));
      for (const [actor, phone] of [
        [a, "0910000031"],
        [b, "0910000032"],
        [c, "0910000033"],
      ] as const)
        await expect(request(billing, actor, phone, network)).resolves.toMatchObject({ ok: true });
      expect(alert).not.toHaveBeenCalled();
      await expect(request(billing, d, "0910000034", network)).resolves.toMatchObject({ ok: true });
      await expect(request(billing, e, "0910000035", network)).resolves.toMatchObject({ ok: true });
      expect(alert).toHaveBeenCalledExactlyOnceWith("2089-02-11T17:00:00.000Z");
      expect(send).toHaveBeenCalledTimes(5);
      expect(await phoneCodesUsedToday(db.prisma, new Date())).toBe(5);
      await asSystem(db.prisma).user.delete({ where: { id: a.userId } });
      expect(await phoneCodesUsedToday(db.prisma, new Date())).toBe(5);
      vi.setSystemTime(new Date("2089-02-12T17:00:01Z"));
      expect(await phoneCodesUsedToday(db.prisma, new Date())).toBe(0);
    });
    it("counts delivery attempts for the account while allowing an immediate retry", async () => {
      const a = await owner("retry");
      const network = "192.0.2.56";
      const cap = PHONE_CODE_MAX_PER_ACCOUNT_24H;
      const billing = service({ phoneVerificationDailyLimit: cap + 2 });
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2090-02-12T14:00:00Z"));
      for (let i = 0; i < cap; i++) {
        send.mockRejectedValueOnce(new Error("delivery failed"));
        const phone = i < 2 ? "0910000041" : `091000004${i}`;
        await expect(request(billing, a, phone, network)).rejects.toMatchObject({
          code: "PHONE_DELIVERY_UNAVAILABLE",
        });
      }
      await expect(request(billing, a, "0910000049", network)).rejects.toMatchObject({
        kind: "TOO_MANY_REQUESTS",
        retryAfterSeconds: 86400,
      });
      expect(await phoneCodesUsedToday(db.prisma, new Date())).toBe(cap);
      expect(send).toHaveBeenCalledTimes(cap);
      vi.setSystemTime(Date.now() + 86400_000);
      await expect(request(billing, a, "0910000049", network)).resolves.toMatchObject({ ok: true });
    });
  },
);
