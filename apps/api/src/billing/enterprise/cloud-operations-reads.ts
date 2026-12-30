// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { SandboxProvider } from "@rakazo/adapter-kit";
import { sandboxAllowance, sandboxHourlyCostMicros } from "@rakazo/adapters";
import {
  CloudOperationsActionSchema,
  CloudOperationsGrantRoleSchema,
  creditBalances,
  creditsFromMicros,
  normalizeSignupSourceChannel,
} from "@rakazo/contracts";
import { prepaidConfig } from "@rakazo/contracts/commerce-config.server";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  effectiveBillingStatus,
  effectiveOrderStatus,
  orderFullyRefunded,
  Prisma,
  phoneCodesUsedToday,
  prepaidTrialReferralCount,
  rewardedFriends,
  runAsSystem,
  vietnamDayStart,
} from "@rakazo/db";

const PAGE_SIZE = 25;
const TAKE = PAGE_SIZE + 1;
type ReadDeps = { prisma: PrismaClient; sandbox: SandboxProvider };
const iso = (date: Date | null) => date?.toISOString() ?? null;
const maskPhone = (phone: string | null) =>
  phone ? `•••${phone.replace(/\D/g, "").slice(-3)}` : null;

/**
 * People write their number into names and addresses too: `0` or a country code and nine digits,
 * however they are spaced. House numbers do not start that way, and a labelled tax ID stays.
 */
const PHONE_IN_TEXT =
  /(?<!\d|(?:mst|mã số thuế)[\s:.]{0,3})(?:\+[1-9]\d?|84|0)(?:[\s().\p{Pd}·]{0,3}\d){9}(?!\d)/giu;
const hidePhones = <Text extends string | null>(text: Text) =>
  (text === null ? null : text.replace(PHONE_IN_TEXT, (found) => maskPhone(found)!)) as Text;

function page<Row>(rows: Row[], key: (row: Row) => string) {
  const result = rows.slice(0, PAGE_SIZE);
  return { rows: result, next: rows.length > PAGE_SIZE ? key(result[PAGE_SIZE - 1]!) : null };
}

export function cloudSummary(
  { prisma, sandbox }: ReadDeps,
  phoneCodesLimit?: number,
  now = new Date(),
) {
  const start = vietnamDayStart(now);
  return runAsSystem("read Cloud operations deployment totals", async () => {
    const [newTrials, phoneCodesUsed, runningComputers, waitingInvoices, runs] = await Promise.all([
      prisma.phoneTrialGrant.count({ where: { grantedAt: { gte: start, lte: now } } }),
      phoneCodesLimit === undefined ? 0 : phoneCodesUsedToday(prisma, now),
      prisma.computer.count({ where: { state: "running" } }),
      prisma.$queryRaw<{ count: number }[]>`
        SELECT count(*)::int AS count FROM billing_accounting_records a
        WHERE "issuedAt" IS NULL AND NOT ${orderFullyRefunded(Prisma.sql`a."orderId"`, Prisma.sql`a."orderCode"`)}`,
      prisma.$queryRaw<{ kind: string; size: string | null; hours: number }[]>`
        SELECT kind, size, sum(EXTRACT(EPOCH FROM (
          LEAST(COALESCE("endedAt", ${now}), ${now}) - GREATEST("startedAt", ${start})
        )))::float8 / 3600 AS hours
        FROM computer_runs WHERE NOT "ownConnection" AND "startedAt" < ${now}
          AND ("endedAt" IS NULL OR "endedAt" > ${start})
        GROUP BY kind, size`,
    ]);
    const machineCostMicros = Math.round(
      runs.reduce(
        (sum, run) =>
          sum + run.hours * sandboxHourlyCostMicros(sandbox, { ...run, ownConnection: false }),
        0,
      ),
    );
    return {
      newTrials,
      phoneCodes:
        phoneCodesLimit === undefined ? null : { used: phoneCodesUsed, limit: phoneCodesLimit },
      runningComputers,
      waitingInvoices: waitingInvoices[0]?.count ?? 0,
      machineCostMicros,
    };
  });
}

type Customer = {
  id: string;
  name: string;
  email: string;
  phoneNumber: string | null;
  organizationId: string;
  prepaid: boolean | null;
  tier: string | null;
  status: string | null;
  trialEndsAt: Date | null;
  currentPeriodEndsAt: Date | null;
  trialExtendedAt: Date | null;
  trialExtensionCount: number;
  computerState: string | null;
  computerSize: string | null;
  lastActivityAt: Date | null;
};

export function cloudCustomers(
  { prisma, sandbox }: ReadDeps,
  input: { after?: string; search?: string },
) {
  const prefix = input.search?.trim();
  const pattern = prefix && `${prefix.replace(/[\\%_]/g, "\\$&")}%`;
  return runAsSystem("read a page of Cloud customer accounts and balances", async () => {
    const rows = page(
      await prisma.$queryRaw<Customer[]>`
      SELECT u.id, u.name, u.email, u."phoneNumber", m."organizationId",
        b.prepaid, b."byokTier" AS tier, b.status, b."trialEndsAt", b."currentPeriodEndsAt",
        b."trialExtendedAt", COALESCE(b."trialExtensionCount", 0) AS "trialExtensionCount",
        c.state AS "computerState", c.size AS "computerSize",
        GREATEST(c."lastInteractionAt", s."lastActivityAt") AS "lastActivityAt"
      FROM "user" u
      JOIN LATERAL (
        SELECT m."organizationId" FROM member m
        LEFT JOIN billing_accounts a ON a."organizationId" = m."organizationId"
        WHERE m."userId" = u.id AND m.role = 'owner'
        ORDER BY COALESCE(a.prepaid, false) DESC, m."createdAt", m.id LIMIT 1
      ) m ON true
      LEFT JOIN billing_accounts b ON b."organizationId" = m."organizationId" AND b.prepaid
      LEFT JOIN LATERAL (
        SELECT c.state, COALESCE(c."runningSize", c.size) AS size,
          MAX(c."lastInteractionAt") OVER () AS "lastInteractionAt"
        FROM computers c JOIN spaces sp ON sp.id = c."spaceId"
        WHERE c."userId" = u.id AND sp."organizationId" = m."organizationId"
        ORDER BY (c.state = 'running') DESC, c."lastInteractionAt" DESC NULLS LAST, c.id LIMIT 1
      ) c ON true
      LEFT JOIN LATERAL (
        SELECT max(s."updatedAt") AS "lastActivityAt" FROM session s WHERE s."userId" = u.id
      ) s ON true
      WHERE u."deactivatedAt" IS NULL AND NOT u."accountTeardownStarted"
        ${input.after ? Prisma.sql`AND u.id > ${input.after}` : Prisma.empty}
        ${pattern ? Prisma.sql`AND (lower(u.email) LIKE lower(${pattern}) OR lower(left(u.name, 254)) LIKE lower(${pattern}))` : Prisma.empty}
      ORDER BY u.id LIMIT ${TAKE}`,
      (row) => row.id,
    );
    const now = new Date();
    return {
      ...rows,
      rows: await Promise.all(
        rows.rows.map(async (row) => {
          const status = effectiveBillingStatus({ ...row, prepaid: row.prepaid === true }, now);
          const [allowance, friends] = await Promise.all([
            row.prepaid ? sandboxAllowance({ prisma, sandbox }, row.organizationId, now) : null,
            rewardedFriends(prisma, row.organizationId),
          ]);
          const balances = allowance?.creditCents
            ? creditBalances(allowance, allowance.creditCents)
            : null;
          return {
            id: row.id,
            name: hidePhones(row.name),
            email: row.email,
            phone: maskPhone(row.phoneNumber),
            status,
            plan: row.status === "trialing" ? "trial" : row.tier,
            endsAt: iso(
              row.status === "trialing"
                ? (row.trialEndsAt ?? row.currentPeriodEndsAt)
                : row.currentPeriodEndsAt,
            ),
            planCredits: balances?.left ?? null,
            giftCredits: balances ? (balances.gift?.left ?? 0) : null,
            boughtCredits: balances ? (balances.bought?.left ?? 0) : null,
            invitedFriends: Math.max(friends, prepaidTrialReferralCount(row)),
            computer:
              row.computerState && row.computerSize
                ? { state: row.computerState, size: row.computerSize }
                : null,
            lastActivityAt: iso(row.lastActivityAt),
          };
        }),
      ),
    };
  });
}

export function cloudOrders(prisma: PrismaClient, input: { after?: string; waiting?: boolean }) {
  const after = input.after ? Prisma.sql`AND "orderCode" > ${input.after}` : Prisma.empty;
  return runAsSystem("read a page of Cloud orders and invoice states", async () => {
    const rows = await prisma.$queryRaw<
      Array<{
        code: string;
        status: string;
        expiresAt: Date | null;
        paidAt: Date | null;
        amountMinor: number;
        currency: string;
        vatRatePercent: number | null;
        issuedAt: Date | null;
        erasedAt: Date | null;
        hasBuyer: boolean;
      }>
    >`
      SELECT * FROM (
      (SELECT "orderCode" AS code,
        CASE WHEN ${orderFullyRefunded(Prisma.sql`a."orderId"`, Prisma.sql`a."orderCode"`)} THEN 'refunded' ELSE 'paid' END AS status, NULL::timestamp AS "expiresAt", "paidAt",
        "amountMinor", currency, "vatRatePercent", "issuedAt", "erasedAt",
        ("erasedAt" IS NULL AND COALESCE("buyerName", "companyName", email, phone, address, "taxId") IS NOT NULL) AS "hasBuyer"
       FROM billing_accounting_records a
       WHERE true ${after} ${input.waiting ? Prisma.sql`AND "issuedAt" IS NULL AND NOT ${orderFullyRefunded(Prisma.sql`a."orderId"`, Prisma.sql`a."orderCode"`)}` : Prisma.empty}
       ORDER BY "orderCode" LIMIT ${TAKE})
      ${
        input.waiting
          ? Prisma.empty
          : Prisma.sql`
        UNION ALL
        (SELECT "orderCode" AS code, status, "expiresAt", "paidAt", "amountMinor", currency,
          "vatRatePercent", NULL AS "issuedAt", NULL AS "erasedAt",
          EXISTS (SELECT 1 FROM company_invoice_requests WHERE "orderId" = o.id) AS "hasBuyer"
         FROM billing_orders o WHERE status <> 'paid' ${after} ORDER BY "orderCode" LIMIT ${TAKE})
      `
      }
      ) AS orders ORDER BY code LIMIT ${TAKE}`;
    const now = new Date();
    return page(
      rows.map((order) => ({
        code: order.code,
        amountMinor: order.amountMinor,
        currency: order.currency,
        vatRatePercent: order.vatRatePercent,
        status:
          order.status === "refunded"
            ? ("refunded" as const)
            : effectiveOrderStatus(
                { status: order.status, expiresAt: order.expiresAt ?? now },
                now,
              ),
        paidAt: iso(order.paidAt),
        issuedAt: iso(order.issuedAt),
        erasedAt: iso(order.erasedAt),
        hasBuyer: order.hasBuyer,
      })),
      (order) => order.code,
    );
  });
}

export function cloudOrderBuyer(prisma: PrismaClient, code: string) {
  return runAsSystem("read retained invoice buyer fields for a Cloud order", async () => {
    const orderCode = code.toUpperCase();
    const [data] = await prisma.$queryRaw<
      Array<{
        buyerName: string | null;
        companyName: string | null;
        taxId: string | null;
        address: string | null;
        phone: string | null;
        email: string | null;
        erasedAt: Date | null;
      }>
    >`
      SELECT "buyerName", "companyName", "taxId", address, phone, email, "erasedAt"
      FROM billing_accounting_records WHERE "orderCode" = ${orderCode}
      UNION ALL
      SELECT i."buyerName", i."companyName", i."taxId", i.address, i.phone, i.email, NULL AS "erasedAt"
      FROM billing_orders o LEFT JOIN company_invoice_requests i ON i."orderId" = o.id
      WHERE o."orderCode" = ${orderCode} AND o.status <> 'paid'`;
    if (!data) throw new ClientError("NOT_FOUND", "Không tìm thấy đơn.");
    if (data.erasedAt) return { buyer: null, erasedAt: iso(data.erasedAt) };
    const buyer = {
      buyerName: hidePhones(data.buyerName),
      companyName: hidePhones(data.companyName),
      taxId: data.taxId,
      address: hidePhones(data.address),
      phone: maskPhone(data.phone),
      email: data.email,
    };
    return { buyer: Object.values(buyer).some(Boolean) ? buyer : null, erasedAt: null };
  });
}

export function cloudComputers({ prisma, sandbox }: ReadDeps, after?: string, now = new Date()) {
  return runAsSystem("read a page of running Cloud computers and their current runs", async () => {
    const rows = await prisma.$queryRaw<
      Array<{
        id: string;
        name: string | null;
        email: string | null;
        kind: string;
        size: string;
        ownConnection: boolean;
        runningSince: Date | null;
      }>
    >`
      SELECT c.id, u.name, u.email, COALESCE(r.kind, c.kind) AS kind,
        COALESCE(r.size, c."runningSize", c.size) AS size,
        COALESCE(r."ownConnection", c."ownConnection") AS "ownConnection",
        COALESCE(r."startedAt", c."runningSince") AS "runningSince"
      FROM computers c LEFT JOIN "user" u ON u.id = c."userId"
      LEFT JOIN LATERAL (
        SELECT kind, size, "ownConnection", "startedAt" FROM computer_runs
        WHERE "computerId" = c.id AND "endedAt" IS NULL
        ORDER BY "startedAt" DESC LIMIT 1
      ) r ON true
      WHERE c.state = 'running' ${after ? Prisma.sql`AND c.id > ${after}` : Prisma.empty}
      ORDER BY c.id LIMIT ${TAKE}`;
    const creditCents = prepaidConfig()?.creditCents;
    return page(
      rows.map((row) => {
        const rate = sandboxHourlyCostMicros(sandbox, row);
        const hours = row.runningSince ? Math.max(0, +now - +row.runningSince) / 3_600_000 : 0;
        return {
          id: row.id,
          name: hidePhones(row.name),
          email: row.email,
          size: row.size,
          runningSince: iso(row.runningSince),
          creditsUsed:
            creditCents && row.runningSince ? creditsFromMicros(hours * rate, creditCents) : null,
        };
      }),
      (row) => row.id,
    );
  });
}

export function cloudGrants(prisma: PrismaClient, after?: string) {
  return runAsSystem("read a page of Cloud operations grants", async () => {
    const rows = await prisma.cloudOperationsGrant.findMany({
      where: after ? { email: { gt: after } } : undefined,
      orderBy: { email: "asc" },
      take: TAKE,
    });
    return page(
      rows.map((row) => ({
        email: row.email,
        role: CloudOperationsGrantRoleSchema.parse(row.role),
      })),
      (row) => row.email,
    );
  });
}

export function cloudAudit(prisma: PrismaClient, after?: string) {
  if (after !== undefined && !/^\d{1,18}$/.test(after))
    throw new ClientError("BAD_REQUEST", "Trang nhật ký không hợp lệ.");
  return runAsSystem("read a page of the Cloud operations audit record", async () => {
    const rows = await prisma.cloudOperationsEvent.findMany({
      where: after ? { id: { lt: BigInt(after) } } : undefined,
      orderBy: { id: "desc" },
      take: TAKE,
    });
    return page(
      rows.map((row) => ({
        ...row,
        id: row.id.toString(),
        createdAt: row.createdAt.toISOString(),
        action: CloudOperationsActionSchema.parse(row.action),
        role: row.role ? CloudOperationsGrantRoleSchema.parse(row.role) : null,
      })),
      (row) => row.id,
    );
  });
}

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

type SourceBucket = { label: string; last30Days: number; allTime: number };

function addSourceCount(
  buckets: Map<string, SourceBucket>,
  label: string | null | undefined,
  inLast30Days: boolean,
) {
  const key = label?.trim().toLowerCase();
  if (!key) return;
  const display = label!.trim();
  const current = buckets.get(key) ?? { label: display, last30Days: 0, allTime: 0 };
  current.allTime += 1;
  if (inLast30Days) current.last30Days += 1;
  buckets.set(key, current);
}

function sortedSourceBuckets(buckets: Map<string, SourceBucket>): SourceBucket[] {
  return [...buckets.values()].sort(
    (a, b) =>
      b.allTime - a.allTime || b.last30Days - a.last30Days || a.label.localeCompare(b.label),
  );
}

/**
 * Groups where customers heard about VNBot using counts only.
 * Free-text survey answers are collapsed into known channels and "Khác", never returned verbatim.
 */
export function cloudSignupSources(prisma: PrismaClient, now = new Date()) {
  const since = now.getTime() - THIRTY_DAYS_MS;
  return runAsSystem("read Cloud operations signup source counts", async () => {
    const users = await prisma.user.findMany({
      select: {
        createdAt: true,
        signupReferringDomain: true,
        signupUtmSource: true,
        signupSurvey: { select: { source: true, createdAt: true } },
      },
    });
    const channels = new Map<string, SourceBucket>();
    const referringDomains = new Map<string, SourceBucket>();
    const utmSources = new Map<string, SourceBucket>();
    for (const user of users) {
      const userRecent = user.createdAt.getTime() >= since;
      const surveyRecent = (user.signupSurvey?.createdAt ?? user.createdAt).getTime() >= since;
      const channel = normalizeSignupSourceChannel(user.signupSurvey?.source);
      if (channel) addSourceCount(channels, channel, surveyRecent);
      const domain = user.signupReferringDomain?.trim().toLowerCase();
      if (domain) addSourceCount(referringDomains, domain, userRecent);
      const utm = user.signupUtmSource?.trim().toLowerCase();
      if (utm) addSourceCount(utmSources, utm, userRecent);
    }
    return {
      channels: sortedSourceBuckets(channels),
      referringDomains: sortedSourceBuckets(referringDomains),
      utmSources: sortedSourceBuckets(utmSources),
    };
  });
}
