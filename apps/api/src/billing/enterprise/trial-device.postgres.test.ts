// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { emulatedZbsSender, SepayBillingProvider } from "@rakazo/adapters";
import { emulatedDeviceRecognition } from "@rakazo/adapters/device-recognition-test-support";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import {
  asSystem,
  createDb,
  expireTrialLimitData,
  trialKey,
  withSecurityRequest,
} from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminContext } from "../../cli/admin/admin-command.js";
import { parseAdminArgs } from "../../cli/admin/commands.js";
import { createBillingService } from "../billing.js";
import { createTrialDeviceCheck, TRIAL_DEVICE_SCRIPT_PATH } from "./trial-device.js";
import type { TrialBrowser } from "./trial-start.js";

const dbTests = process.env.VERIFY_DATABASE && process.env.DATABASE_URL ? describe : describe.skip;

const ORIGIN = "https://app.vnbot.test";
const PAGE = `${ORIGIN}/onboarding`;
const stamp = `${process.pid}-${Date.now()}`;
const HOUR = 3_600_000;
const TEST_PASSWORD = "test-password-123";

const sepay = new SepayBillingProvider({
  apiKey: `sepay-device-${stamp}`,
  bankCode: "MB",
  bankName: "MB Bank",
  accountNumber: "0123456789",
  accountHolder: "VNBOT TEST",
  catalog: {
    currency: "vnd",
    tiers: {
      standard: { monthlyAmount: 123_000, annualAmount: 1_230_000 },
      pro: { monthlyAmount: 456_000, annualAmount: 4_560_000 },
    },
  },
});

const sentCodes: { phoneNumber: string; code: string }[] = [];
const phoneSender = emulatedZbsSender({}, (phoneNumber, code) =>
  sentCodes.push({ phoneNumber, code }),
);
let phones = 0;
const newPhone = () => `+8496${String(Date.now() % 10_000).padStart(4, "0")}${100 + phones++}`;
const codeFor = (phone: string) => sentCodes.findLast((sent) => sent.phoneNumber === phone)!.code;

let configDir: string;
let configs = 0;

async function useLimits(startLimits: unknown) {
  const resources = { computerAllowanceCents: 100, computerHours: 10, storageGB: 10 };
  const path = join(configDir, `config-${configs++}.json`);
  await writeFile(
    path,
    JSON.stringify({
      benefits: [],
      prepaid: {
        trial: { days: 7, referralDays: 14, startLimits, ...resources },
        standard: { monthlyVnd: 123_000, ...resources },
        pro: { monthlyVnd: 456_000, ...resources },
        vatRates: [{ effectiveAt: "1970-01-01T00:00:00Z", ratePercent: 8 }],
        founding: {
          months: 1,
          id: path,
          endsAt: "2000-01-01T00:00:00Z",
          redemptionLimit: 1,
          monthlyVnd: { standard: 1, pro: 1 },
        },
      },
    }),
  );
  vi.stubEnv("COMMERCE_CONFIG_PATH", path);
}

const enforced = {
  windowDays: 30,
  recognized: { mode: "enforce" },
};

function newBrowser(): () => TrialBrowser {
  let cookie: string | undefined;
  return () => ({
    cookie,
    setCookie: (value: string) => {
      cookie = value.split(";")[0];
    },
  });
}

beforeAll(async () => {
  configDir = await mkdtemp(join(tmpdir(), "trial-device-"));
});

afterAll(async () => {
  await rm(configDir, { recursive: true, force: true });
});

dbTests("free trial device recognition", () => {
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  let tenants = 0;
  const device = emulatedDeviceRecognition();
  let service: ReturnType<typeof createBillingService>;
  let unconfigured: ReturnType<typeof createBillingService>;

  beforeAll(() => {
    db = createDb(process.env.DATABASE_URL!);
    prisma = asSystem(db.prisma);
    const shared = {
      prisma,
      provider: sepay,
      phoneVerification: phoneSender,
      webOrigin: ORIGIN,
    };
    service = createBillingService({
      ...shared,
      trialDevice: createTrialDeviceCheck({
        prisma,
        recognizer: device.recognizer,
        origins: [ORIGIN],
        timeoutMs: 200,
      }),
    });
    unconfigured = createBillingService(shared);
  });

  beforeEach(async () => {
    vi.stubEnv("PHONE_TRIAL_HASH_KEY", "synthetic-trial-history-key-0123456789");
    device.failWith(undefined);
    await prisma.trialLimitOutcome.deleteMany();
    await useLimits(enforced);
  });

  afterAll(async () => {
    await db?.prisma.$disconnect();
  });

  async function newTenant() {
    const id = `device-${tenants++}-${stamp}`;
    const email = `${id}@vnbot.test`;
    await prisma.user.create({ data: { id, name: id, email, emailVerified: true } });
    await prisma.organization.create({
      data: { id, name: id, slug: id, createdAt: new Date() },
    });
    await prisma.space.create({
      data: { id, organizationId: id, name: "Personal", isDefault: true },
    });
    await prisma.member.create({
      data: { id, organizationId: id, userId: id, role: "owner", createdAt: new Date() },
    });
    const actor: Actor = { userId: id, spaceId: id, email, isDeploymentOwner: false };
    return { id, actor };
  }

  const event = (deviceId: string, overrides: Partial<Parameters<typeof device.record>[0]> = {}) =>
    device.record({ deviceId, confidence: 1, pageUrl: PAGE, ...overrides });

  type Where = { ip?: string; browser?: () => TrialBrowser; billing?: typeof service };

  async function request(actor: Actor, deviceEvent: string | undefined, where: Where = {}) {
    const phone = newPhone();
    await withSecurityRequest({ ip: where.ip }, () =>
      (where.billing ?? service).requestTrialCode(actor, phone, where.browser?.(), deviceEvent),
    );
    return { phone, code: codeFor(phone) };
  }

  function verify(
    actor: Actor,
    input: { phone: string; code: string },
    deviceEvent: string | undefined,
    where: Where = {},
  ) {
    return withSecurityRequest({ ip: where.ip }, () =>
      (where.billing ?? service).verifyTrialCode(
        actor,
        { ...input, deviceEvent },
        where.browser?.(),
      ),
    );
  }

  /** A whole trial start, sending one event with both calls as the browser does. */
  async function start(actor: Actor, deviceEvent: string | undefined, where: Where = {}) {
    const input = await request(actor, deviceEvent, where);
    return verify(actor, input, deviceEvent, where);
  }

  const grant = (userId: string) => prisma.phoneTrialGrant.findFirstOrThrow({ where: { userId } });

  async function outcomes() {
    const rows = await prisma.trialLimitOutcome.findMany({ where: { layer: "recognized" } });
    const counts: Record<string, number> = {};
    for (const { outcome } of rows) counts[outcome] = (counts[outcome] ?? 0) + 1;
    return counts;
  }

  async function refusal(attempt: Promise<unknown>) {
    const error = (await attempt.then(
      () => undefined,
      (reason: unknown) => reason,
    )) as { code?: string; details?: { reference?: string } } | undefined;
    expect(error?.code).toBe("TRIAL_START_LIMIT");
    return error!.details!.reference!;
  }

  it("refuses the same device behind a new mark, account, phone and address", async () => {
    await useLimits({
      windowDays: 30,
      device: { mode: "enforce" },
      recognized: { mode: "enforce" },
      network: { mode: "enforce", ipv6Limit: 5 },
    });
    const first = await newTenant();
    await start(first.actor, event("same-device"), {
      ip: "2001:db9:2001:1::1",
      browser: newBrowser(),
    });
    const stored = await grant(first.id);
    expect(stored.recognizedKey).toBe(trialKey("recognized", "same-device"));
    expect(JSON.stringify(stored)).not.toContain("same-device");

    const second = await newTenant();
    const sent = sentCodes.length;
    const reference = await refusal(
      request(second.actor, event("same-device"), {
        ip: "2001:db9:2001:2::1",
        browser: newBrowser(),
      }),
    );
    // Refused before the paid message, and nothing but keyed hashes is kept.
    expect(sentCodes).toHaveLength(sent);
    await expect(
      prisma.trialLimitCase.findUniqueOrThrow({ where: { reference } }),
    ).resolves.toMatchObject({
      recognizedKey: trialKey("recognized", "same-device"),
      deviceKey: null,
      networkKey: null,
    });
    expect((await service.status(first.actor)).access).toBe(true);
  });

  it.each([
    ["timeout", "no-answer"],
    ["quota response", 429],
    // A success status carrying the emulator's error body is not a valid event.
    ["malformed answer", 200],
  ] as const)("keeps the verified device through a %s at confirmation", async (reason, failure) => {
    const first = await newTenant();
    const deviceId = `confirmed-${reason}`;
    const sent = event(deviceId);
    const input = await request(first.actor, sent);
    device.failWith(failure);
    expect((await verify(first.actor, input, sent)).access).toBe(true);
    device.failWith(undefined);
    expect((await grant(first.id)).recognizedKey).toBe(trialKey("recognized", deviceId));
    expect(await outcomes()).toEqual({ allowed: 1 });
    const second = await newTenant();
    await refusal(request(second.actor, event(deviceId)));
  });

  it("checks the device again at grant even when only the request identified it", async () => {
    const first = await newTenant();
    const second = await newTenant();
    const sent = event("pending-device");
    const input = await request(first.actor, sent);
    await start(second.actor, event("pending-device"));
    device.failWith(429);
    await refusal(verify(first.actor, input, sent));
    expect(await prisma.phoneTrialGrant.count({ where: { userId: first.id } })).toBe(0);
  });

  it("prefers a fresh device identification at verification", async () => {
    const tenant = await newTenant();
    const input = await request(tenant.actor, event("initial-device"));
    await verify(tenant.actor, input, event("confirmed-device"));
    expect((await grant(tenant.id)).recognizedKey).toBe(trialKey("recognized", "confirmed-device"));
  });

  it("keeps a challenge and its device with the user who requested it", async () => {
    const owner = await newTenant();
    const other = await newTenant();
    await prisma.member.create({
      data: {
        id: `member-${other.id}`,
        organizationId: owner.id,
        userId: other.id,
        role: "owner",
        createdAt: new Date(),
      },
    });
    const actor = { ...other.actor, spaceId: owner.id };
    const input = await request(owner.actor, event("owner-device"));
    await expect(
      prisma.phoneVerificationChallenge.findFirstOrThrow({
        where: { userId: owner.id, phoneNumber: input.phone },
      }),
    ).resolves.toMatchObject({
      organizationId: owner.id,
      recognizedKey: trialKey("recognized", "owner-device"),
    });
    await expect(verify(actor, input, undefined)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await service.requestTrialCode(actor, input.phone);
    await verify(actor, { phone: input.phone, code: codeFor(input.phone) }, undefined);
    expect((await grant(other.id)).recognizedKey).toBeNull();
  });

  it("keeps the challenge on the organization that issued it", async () => {
    const owner = await newTenant();
    const other = await newTenant();
    await prisma.member.create({
      data: {
        id: `member-${owner.id}`,
        organizationId: other.id,
        userId: owner.id,
        role: "owner",
        createdAt: new Date(),
      },
    });
    const input = await request(owner.actor, event("organization-device"));
    await expect(
      verify({ ...owner.actor, spaceId: other.id }, input, undefined),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await verify(owner.actor, input, undefined)).access).toBe(true);
    expect((await grant(owner.id)).recognizedKey).toBe(
      trialKey("recognized", "organization-device"),
    );
  });

  it("clears the temporary device hash on verification and expiry", async () => {
    const tenant = await newTenant();
    const pending = await request(tenant.actor, event("expiring-device"));
    const confirmed = await request(tenant.actor, event("temporary-device"));
    const challenge = (phoneNumber: string) =>
      prisma.phoneVerificationChallenge.findFirstOrThrow({
        where: { userId: tenant.id, phoneNumber },
      });
    await verify(tenant.actor, confirmed, undefined);
    expect((await challenge(confirmed.phone)).recognizedKey).toBeNull();
    expect((await challenge(pending.phone)).recognizedKey).toBe(
      trialKey("recognized", "expiring-device"),
    );
    await expireTrialLimitData(prisma, new Date(Date.now() + HOUR));
    expect((await challenge(pending.phone)).recognizedKey).toBeNull();
  });

  it("removes pending device hashes when the account is deleted", async () => {
    const tenant = await newTenant();
    await request(tenant.actor, event("pending-deletion"));
    const challenges = () =>
      prisma.phoneVerificationChallenge.count({ where: { userId: tenant.id } });
    expect(await challenges()).toBe(1);
    await prisma.organization.delete({ where: { id: tenant.id } });
    await prisma.user.delete({ where: { id: tenant.id } });
    expect(await challenges()).toBe(0);
  });

  it("starts two devices on one network", async () => {
    await useLimits({
      windowDays: 30,
      recognized: { mode: "enforce" },
      network: { mode: "enforce", ipv6Limit: 5 },
    });
    const ip = "2001:db9:2002::1";
    const first = await newTenant();
    const second = await newTenant();
    expect((await start(first.actor, event("desk-one"), { ip })).access).toBe(true);
    expect((await start(second.actor, event("desk-two"), { ip })).access).toBe(true);
    const one = await grant(first.id);
    const two = await grant(second.id);
    expect(one.networkKey).toBeTruthy();
    expect(one.networkKey).toEqual(two.networkKey);
    expect(one.recognizedKey).toBe(trialKey("recognized", "desk-one"));
    expect(two.recognizedKey).toBe(trialKey("recognized", "desk-two"));
  });

  it("counts a match on either the browser mark or the recognized device", async () => {
    await useLimits({
      windowDays: 30,
      device: { mode: "enforce" },
      recognized: { mode: "enforce" },
    });
    const browser = newBrowser();
    const first = await newTenant();
    await start(first.actor, event("either-first"), { browser });
    const sameMark = await newTenant();
    await refusal(request(sameMark.actor, event("either-second"), { browser }));
    const sameDevice = await newTenant();
    await refusal(request(sameDevice.actor, event("either-first"), { browser: newBrowser() }));
  });

  type Bad = (deviceId: string) => string | undefined;
  it.each<[string, string, Bad]>([
    ["low confidence", "low-confidence", (id) => event(id, { confidence: 0.949 })],
    [
      "a stale event",
      "stale",
      (id) => event(id, { occurredAt: new Date(Date.now() - 16 * 60_000) }),
    ],
    [
      "an event from the future",
      "stale",
      (id) => event(id, { occurredAt: new Date(Date.now() + 60_000) }),
    ],
    ["a replayed payload", "replayed", (id) => event(id, { replayed: true })],
    [
      "another site's event",
      "origin",
      (id) => event(id, { pageUrl: "https://app.vnbot.test.example/" }),
    ],
    ["no event", "missing", () => undefined],
    ["a malformed event id", "missing", () => ".."],
    ["an unknown event", "unavailable", () => "never-recorded"],
    [
      "an exhausted quota",
      "unavailable",
      (id) => {
        device.failWith(429);
        return event(id);
      },
    ],
    [
      "a refused key",
      "unavailable",
      (id) => {
        device.failWith(403);
        return event(id);
      },
    ],
    [
      "no answer in time",
      "unavailable",
      (id) => {
        device.failWith("no-answer");
        return event(id);
      },
    ],
  ])("lets %s through and counts it", async (_name, reason, bad) => {
    const deviceId = `bad-${reason}-${phones}`;
    const first = await newTenant();
    await start(first.actor, event(deviceId));
    await prisma.trialLimitOutcome.deleteMany();

    const second = await newTenant();
    expect((await start(second.actor, bad(deviceId))).access).toBe(true);
    expect((await grant(second.id)).recognizedKey).toBeNull();
    // Once for the code request and once for the verification.
    expect(await outcomes()).toEqual({ [`skipped-${reason}`]: 2 });
  });

  it("applies the configured confidence threshold to a fresh event", async () => {
    const first = await newTenant();
    await start(first.actor, event("threshold-device"));
    const atThreshold = await newTenant();
    await refusal(request(atThreshold.actor, event("threshold-device", { confidence: 0.95 })));
    const recent = new Date(Date.now() - 14 * 60_000);
    await refusal(request(atThreshold.actor, event("threshold-device", { occurredAt: recent })));
    await useLimits({ windowDays: 30, recognized: { mode: "enforce", minConfidence: 0.99 } });
    expect(
      (await start(atThreshold.actor, event("threshold-device", { confidence: 0.98 }))).access,
    ).toBe(true);
  });

  it("keeps an event with no confidence score unknown at any threshold", async () => {
    await useLimits({ windowDays: 30, recognized: { mode: "enforce", minConfidence: 0 } });
    const tenant = await newTenant();
    expect((await start(tenant.actor, event("no-score", { confidence: undefined }))).access).toBe(
      true,
    );
    expect((await grant(tenant.id)).recognizedKey).toBeNull();
    expect(await outcomes()).toEqual({ "skipped-low-confidence": 2 });
  });

  it("does not take an event another account already used", async () => {
    const earlier = await newTenant();
    await start(earlier.actor, event("shared-event-device"));
    // The other account's event names a device that would be refused if it were believed.
    const holder = await newTenant();
    const held = event("shared-event-device");
    await refusal(request(holder.actor, held));
    await prisma.trialLimitOutcome.deleteMany();
    const borrower = await newTenant();
    expect((await start(borrower.actor, held)).access).toBe(true);
    expect((await grant(borrower.id)).recognizedKey).toBeNull();
    expect(await outcomes()).toEqual({ "skipped-reused": 2 });
  });

  it("grants one of two simultaneous verifications from one device", async () => {
    const actors = [(await newTenant()).actor, (await newTenant()).actor];
    const events = actors.map(() => event("racing-device"));
    const inputs: { phone: string; code: string }[] = [];
    for (const [i, actor] of actors.entries()) inputs.push(await request(actor, events[i]));
    const settled = await Promise.allSettled(
      actors.map((actor, i) => verify(actor, inputs[i]!, events[i])),
    );
    expect(settled.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(settled.find(({ status }) => status === "rejected")).toMatchObject({
      reason: { code: "TRIAL_START_LIMIT" },
    });
  });

  it("only records in observe mode", async () => {
    await useLimits({ windowDays: 30, recognized: { mode: "observe" } });
    for (const _ of [1, 2]) {
      const tenant = await newTenant();
      expect((await start(tenant.actor, event("observed-device"))).access).toBe(true);
      expect((await grant(tenant.id)).recognizedKey).toBe(
        trialKey("recognized", "observed-device"),
      );
    }
    expect(await outcomes()).toEqual({ allowed: 1, "would-refuse": 1 });
  });

  it.each([
    ["the layer is off", { windowDays: 30, recognized: { mode: "off" } }],
    ["the layer is absent", { windowDays: 30, device: { mode: "enforce" } }],
    ["there are no start limits", undefined],
  ])("reads and records nothing when %s", async (_name, limits) => {
    await useLimits(limits);
    const reads = device.reads.length;
    const tenant = await newTenant();
    expect((await start(tenant.actor, event("untouched-device"))).access).toBe(true);
    await expect(service.trialDeviceCheck(tenant.actor)).resolves.toEqual({ script: null });
    expect(device.reads).toHaveLength(reads);
    expect((await grant(tenant.id)).recognizedKey).toBeNull();
    expect(await outcomes()).toEqual({});
  });

  it("names the script only when configured, and ignores an event otherwise", async () => {
    const tenant = await newTenant();
    await expect(service.trialDeviceCheck(tenant.actor)).resolves.toEqual({
      script: TRIAL_DEVICE_SCRIPT_PATH,
    });
    await expect(unconfigured.trialDeviceCheck(tenant.actor)).resolves.toEqual({ script: null });
    const reads = device.reads.length;
    expect(
      (await start(tenant.actor, event("unconfigured-device"), { billing: unconfigured })).access,
    ).toBe(true);
    expect(device.reads).toHaveLength(reads);
    expect((await grant(tenant.id)).recognizedKey).toBeNull();
    expect(await outcomes()).toEqual({});
  });

  it("offers no script to a paying account", async () => {
    const tenant = await newTenant();
    await prisma.billingAccount.create({
      data: { organizationId: tenant.id, customerId: tenant.id, subscribedAt: new Date() },
    });
    await expect(service.trialDeviceCheck(tenant.actor)).resolves.toEqual({ script: null });
  });

  async function admin(...argv: string[]) {
    const command = parseAdminArgs(argv);
    expect(command).not.toBeNull();
    return command!.run({ prisma } as AdminContext);
  }

  it("lets support exempt or clear a refused device", async () => {
    const first = await newTenant();
    await start(first.actor, event("supported-device"));
    const second = await newTenant();
    const reference = await refusal(request(second.actor, event("supported-device")));
    await admin("trial", "exempt", "recognized", reference, "1", "1");
    expect((await start(second.actor, event("supported-device"))).access).toBe(true);

    const third = await newTenant();
    const next = await refusal(request(third.actor, event("supported-device")));
    await admin("trial", "clear", next);
    expect((await start(third.actor, event("supported-device"))).access).toBe(true);
  });

  it("holds no database lock while it waits for the recognizer", async () => {
    const tenant = await newTenant();
    const advisoryLocks: number[] = [];
    const billing = createBillingService({
      prisma,
      provider: sepay,
      phoneVerification: phoneSender,
      webOrigin: ORIGIN,
      trialDevice: createTrialDeviceCheck({
        prisma,
        origins: [ORIGIN],
        recognizer: {
          browserModule: "",
          async read(eventId, signal) {
            // Fails at once if a trial transaction already holds this account.
            await prisma.$queryRaw`SELECT id FROM "user" WHERE id = ${tenant.id} FOR UPDATE NOWAIT`;
            const [held] = await prisma.$queryRaw<{ count: number }[]>`
              SELECT count(*)::int AS count FROM pg_locks WHERE locktype = 'advisory'
                AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
            advisoryLocks.push(held!.count);
            return device.recognizer.read(eventId, signal);
          },
        },
      }),
    });
    await start(tenant.actor, event("unlocked-device"), { billing });
    expect(advisoryLocks).toEqual([0, 0]);
  });

  it("never logs the event, the device or the address", async () => {
    const logged: unknown[] = [];
    for (const level of ["debug", "info", "warn", "error"] as const)
      vi.spyOn(getLogger(), level).mockImplementation((...args: unknown[]) => {
        logged.push(args);
      });
    const failing = createTrialDeviceCheck({
      prisma,
      origins: [ORIGIN],
      recognizer: {
        browserModule: "",
        read: async (eventId) => {
          throw new Error(`could not read ${eventId} for private-device`);
        },
      },
    });
    await expect(failing.recognize("user", "private-event")).resolves.toEqual({
      skipped: "unavailable",
    });
    const first = await newTenant();
    const sent = event("logged-device");
    await start(first.actor, sent, { ip: "2001:db9:2003::1" });
    const second = await newTenant();
    await refusal(request(second.actor, event("logged-device"), { ip: "2001:db9:2003::1" }));

    const everything = inspect(logged, { depth: 10 });
    expect(everything).toContain("trial device recognition unavailable");
    for (const secret of ["private-event", "private-device", "logged-device", sent, "2001:db9"])
      expect(everything).not.toContain(secret);
  });

  it("keeps the device after account deletion, for good, and drops events once they expire", async () => {
    const first = await newTenant();
    await start(first.actor, event("deleted-account-device"));
    await prisma.organization.delete({ where: { id: first.id } });
    await prisma.user.delete({ where: { id: first.id } });
    const events = () => prisma.trialDeviceEvent.count({ where: { userId: first.id } });
    expect(await events()).toBe(1);
    await expireTrialLimitData(prisma, new Date(Date.now() + HOUR));
    expect(await events()).toBe(0);
    // Far past the network window: a device never frees up.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.now() + 400 * 24 * HOUR));
    const second = await newTenant();
    await refusal(request(second.actor, event("deleted-account-device")));
  });

  it("accepts the rows the previous release writes beside the migration", async () => {
    const id = `previous-${stamp}`;
    const expiresAt = new Date(Date.now() + HOUR);
    const tenant = await newTenant();
    await prisma.$executeRaw`INSERT INTO phone_verification_challenges
      ("id", "userId", "phoneNumber", "codeSalt", "codeHash", "expiresAt")
      VALUES (${id}, ${tenant.id}, ${newPhone()}, 'salt', 'hash', ${expiresAt})`;
    await expect(
      prisma.phoneVerificationChallenge.findUniqueOrThrow({ where: { id } }),
    ).resolves.toMatchObject({ organizationId: null, recognizedKey: null });
    await prisma.$executeRaw`INSERT INTO phone_trial_grants
      ("phoneNumber", "userId", "organizationId", "grantedAt") VALUES (${id}, ${id}, ${id}, now())`;
    await prisma.$executeRaw`INSERT INTO trial_limit_cases
      ("reference", "userId", "refusedAt", "expiresAt") VALUES (${id}, ${id}, now(), ${expiresAt})`;
    const exempt = (layer: string) =>
      prisma.$executeRaw`INSERT INTO trial_limit_exemptions
        ("id", "layer", "subjectKey", "expiresAt", "remaining")
        VALUES (${`${id}-${layer}`}, ${layer}, ${id}, ${expiresAt}, 1)`;
    for (const layer of ["device", "network", "recognized"])
      await expect(exempt(layer)).resolves.toBe(1);
    await expect(exempt("unknown-layer")).rejects.toThrow(/check constraint/);
    await prisma.trialLimitExemption.deleteMany({ where: { subjectKey: id } });
  });

  it("keeps device events and recognized hashes behind row-level security", async () => {
    const tenant = await newTenant();
    await request(tenant.actor, event("private-challenge"));
    await prisma.$executeRaw`INSERT INTO phone_trial_grants
      ("phoneNumber", "userId", "organizationId", "grantedAt", "recognizedKey")
      VALUES (${tenant.id}, 'test-user', ${tenant.id}, now(), 'test-device')`;
    await prisma.$executeRaw`INSERT INTO trial_limit_cases
      ("reference", "userId", "refusedAt", "expiresAt", "recognizedKey")
      VALUES (${tenant.id}, 'test-user', now(), now(), 'test-device')`;
    const client = await db.pool.connect();
    try {
      await client.query("BEGIN");
      const guarded = await client.query<{ active: boolean }>(
        "SELECT row_security_active('trial_device_events') AS active",
      );
      // The restricted login the app uses is guarded itself; an owner login needs a plain role.
      if (!guarded.rows[0]?.active) {
        const role = `trial_device_reader_${process.pid}`;
        await client.query(`CREATE ROLE ${role}`);
        await client.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
        await client.query(
          `GRANT SELECT ON trial_device_events, phone_verification_challenges, phone_trial_grants, trial_limit_cases TO ${role}`,
        );
        await client.query(`SET LOCAL ROLE ${role}`);
      }
      const { rows } = await client.query(`SELECT
        (SELECT count(*)::int FROM trial_device_events) AS events,
        (SELECT count("recognizedKey")::int FROM phone_verification_challenges) AS challenges,
        (SELECT count("recognizedKey")::int FROM phone_trial_grants) AS grants,
        (SELECT count("recognizedKey")::int FROM trial_limit_cases) AS cases`);
      expect(rows[0]).toEqual({ events: 0, challenges: 0, grants: 0, cases: 0 });
    } finally {
      await client.query("ROLLBACK");
      client.release();
      await prisma.$executeRaw`DELETE FROM phone_trial_grants WHERE "organizationId" = ${tenant.id}`;
      await prisma.$executeRaw`DELETE FROM trial_limit_cases WHERE reference = ${tenant.id}`;
    }
  });
});

dbTests("free trial device recognition through the app", () => {
  const device = emulatedDeviceRecognition();
  const webOrigin = "http://127.0.0.1:5173";
  let app: { request: (path: string, init?: RequestInit) => Response | Promise<Response> };
  let stop: () => Promise<void>;
  let db: ReturnType<typeof createDb>;

  beforeAll(async () => {
    vi.stubEnv("WAKEUP_DRIVER", "memory");
    vi.stubEnv("WEB_ORIGIN", webOrigin);
    vi.stubEnv("DEVICE_RECOGNITION_PUBLIC_KEY", "offline-public");
    vi.stubEnv("DEVICE_RECOGNITION_SECRET_KEY", "offline-secret");
    vi.stubEnv("DEVICE_RECOGNITION_REGION", "eu");
    vi.stubGlobal("fetch", device.fetch);
    const { createApp } = await import("../../app.js");
    const handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      dataDir: join(configDir, "data"),
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      billing: sepay,
      phoneVerification: phoneSender,
    });
    app = handles.app;
    stop = handles.stop;
    db = createDb(process.env.DATABASE_URL!);
  }, 60_000);

  afterAll(async () => {
    await stop?.();
    await db?.prisma.$disconnect();
  });

  async function signUp(name: string) {
    const response = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: webOrigin },
      body: JSON.stringify({
        email: `${name}-${stamp}@vnbot.test`,
        password: TEST_PASSWORD,
        name,
      }),
    });
    expect(response.status).toBeLessThan(400);
    return response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0])
      .join("; ");
  }

  async function rpc(cookie: string, procedure: string, input: unknown = {}) {
    const response = await app.request(`/rpc/billing/${procedure}`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, origin: webOrigin },
      body: JSON.stringify({ json: input }),
    });
    return { status: response.status, body: (await response.json()) as { json: unknown } };
  }

  it("serves the script and carries the event of both calls to the recognizer", async () => {
    // Stubs are undone before each test, so what each request reads is set here.
    vi.stubEnv("PHONE_TRIAL_HASH_KEY", "synthetic-trial-history-key-0123456789");
    await useLimits(enforced);
    const first = await signUp("device-app-first");
    await expect(rpc(first, "trialDeviceCheck")).resolves.toMatchObject({
      status: 200,
      body: { json: { script: TRIAL_DEVICE_SCRIPT_PATH } },
    });
    const script = await app.request(TRIAL_DEVICE_SCRIPT_PATH);
    expect(script.status).toBe(200);
    expect(script.headers.get("content-type")).toContain("text/javascript");
    expect(script.headers.get("cache-control")).toBe("no-store");
    const source = await script.text();
    expect(source).toContain("offline-public");
    expect(source).not.toContain("offline-secret");

    const event = () =>
      device.record({ deviceId: "app-device", confidence: 1, pageUrl: `${webOrigin}/app` });
    const phone = newPhone();
    const deviceEvent = event();
    expect((await rpc(first, "requestTrialCode", { phone, deviceEvent })).status).toBe(200);
    const reads = device.reads.length;
    expect(reads).toBe(1);
    const verified = await rpc(first, "verifyTrialCode", {
      phone,
      code: codeFor(phone),
      deviceEvent,
    });
    expect(verified.status).toBe(200);
    expect(device.reads).toHaveLength(2);
    await expect(
      asSystem(db.prisma).phoneTrialGrant.count({
        where: { recognizedKey: trialKey("recognized", "app-device") },
      }),
    ).resolves.toBe(1);

    await expect(rpc(first, "trialDeviceCheck")).resolves.toMatchObject({
      status: 200,
      body: { json: { script: null } },
    });
    const deletion = await app.request("/api/auth/delete-user", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: first, origin: webOrigin },
      body: JSON.stringify({ password: TEST_PASSWORD }),
    });
    expect(deletion.status).toBe(200);
    await expect(
      asSystem(db.prisma).user.count({ where: { email: `device-app-first-${stamp}@vnbot.test` } }),
    ).resolves.toBe(0);

    const second = await signUp("device-app-second");
    await expect(
      rpc(second, "requestTrialCode", { phone: newPhone(), deviceEvent: event() }),
    ).resolves.toMatchObject({ status: 409, body: { json: { code: "TRIAL_START_LIMIT" } } });
  }, 60_000);

  it("ignores a foreign event and a browser-supplied visitor id through RPC", async () => {
    vi.stubEnv("PHONE_TRIAL_HASH_KEY", "synthetic-trial-history-key-0123456789");
    await useLimits(enforced);
    const cookie = await signUp("device-app-foreign");
    const phone = newPhone();
    const deviceEvent = device.record({
      deviceId: "app-device",
      confidence: 1,
      pageUrl: "https://other.example.test/",
    });
    expect((await rpc(cookie, "requestTrialCode", { phone, deviceEvent })).status).toBe(200);
    expect(
      (
        await rpc(cookie, "verifyTrialCode", {
          phone,
          code: codeFor(phone),
          deviceEvent: { malformed: true },
          visitorId: "app-device",
        })
      ).status,
    ).toBe(200);
    const prisma = asSystem(db.prisma);
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: `device-app-foreign-${stamp}@vnbot.test` },
    });
    await expect(
      prisma.phoneTrialGrant.findFirst({ where: { userId: user.id } }),
    ).resolves.toMatchObject({ recognizedKey: null });
    for (const reason of ["origin", "missing"]) {
      await expect(
        prisma.trialLimitOutcome.count({
          where: { layer: "recognized", outcome: `skipped-${reason}`, unknown: true },
        }),
      ).resolves.toBeGreaterThan(0);
    }
  }, 60_000);
});
