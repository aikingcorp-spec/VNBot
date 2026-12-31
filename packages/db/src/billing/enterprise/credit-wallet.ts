// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { randomUUID } from "node:crypto";
import { prepaidConfig } from "@rakazo/contracts/commerce-config.server";
import { Prisma } from "../../database/client.js";
import { runAsSystem } from "../../database/row-security.js";
import { monthlyAnniversary } from "../monthly-anniversary.js";

/** One period a plan paid for: its own allowance, when it began and when the plan ends. */
type PlanPeriod = {
  since: Date;
  endsAt: Date;
  limitMicros: number;
  /** A yearly plan's start: its allowance renews on every monthly anniversary of it. */
  monthlyFrom?: Date | null;
};
/** A computer running at one rate, in micros a millisecond. */
type CreditUse = { from: Date; until: Date; rate: number };

type Lot = {
  orderId: string | null;
  kind: string;
  amountMicros: number;
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
};

interface CreditBalances {
  /** The running period's own allowance, an operator's extra included, and what it still has. */
  planMicros: number;
  planLeftMicros: number;
  giftMicros: number;
  boughtMicros: number;
  boughtByOrder: Map<string, number>;
  /** When the next gifted credits end. */
  giftExpiresAt: Date | null;
}

/** Periods in order, each ending where the next begins, a yearly plan's months told apart. */
function spans(periods: readonly PlanPeriod[], now: number) {
  const sorted = [...periods].sort((a, b) => +a.since - +b.since);
  return sorted.flatMap(({ since, endsAt, limitMicros, monthlyFrom }, index) => {
    const end = Math.min(+endsAt, +(sorted[index + 1]?.since ?? Infinity), now);
    const starts = [+since];
    if (monthlyFrom)
      for (let month = 1; ; month += 1) {
        const at = +monthlyAnniversary(monthlyFrom, month);
        // At the very moment a month begins it already has its allowance.
        if (at > end || (at === end && (end < now || +endsAt <= now))) break;
        if (at > +since) starts.push(at);
      }
    return starts.map((start, i) => ({ start, end: starts[i + 1] ?? end, limitMicros }));
  });
}

/**
 * What gifted and bought credits are left, worked out from the start each time: every period
 * spends its plan first, then the gift ending soonest, then bought credits, each only while it is
 * valid. Nothing is debited, so a computer whose end becomes known late, a plan switched late or a
 * refund corrects the balance by itself. Use no credits could cover is let go, never owed.
 */
function replayCredits(input: {
  periods: readonly PlanPeriod[];
  lots: readonly Lot[];
  /** Allowance an operator added, good for the rest of the period it was added in. */
  extras: readonly { amountMicros: number; createdAt: Date }[];
  use: readonly CreditUse[];
  now: Date;
  balanceAt: Date;
}): CreditBalances {
  const now = +input.now;
  const lots = input.lots
    .map((lot) => {
      const ends = lot.expiresAt ? +lot.expiresAt : Infinity;
      return {
        orderId: lot.orderId,
        gift: lot.kind === "gift",
        left: lot.amountMicros,
        from: +lot.createdAt,
        ends,
        // A refund ends a lot, but what it paid for until then stays paid by it.
        until: Math.min(ends, +(lot.revokedAt ?? Infinity)),
      };
    })
    .sort((a, b) => Number(b.gift) - Number(a.gift) || a.ends - b.ends || a.from - b.from);
  let planTotal = 0;
  let planLeft = 0;
  for (const { start, end, limitMicros } of spans(input.periods, now)) {
    if (end < start) continue;
    const clip = (at: number) => Math.min(Math.max(at, start), end);
    const plan = [
      { left: limitMicros, from: start, until: Infinity },
      ...input.extras
        .map((extra) => ({ left: extra.amountMicros, from: +extra.createdAt, until: Infinity }))
        .filter(({ from }) => from >= start && (from < end || end === now)),
    ];
    const sources = [...plan, ...lots];
    planTotal = plan.reduce((sum, { left }) => sum + left, 0);
    // How the combined rate changes, and where a source starts or stops being valid.
    const changes = new Map<number, number>([
      [start, 0],
      [end, 0],
    ]);
    const change = (at: number, by: number) => changes.set(at, (changes.get(at) ?? 0) + by);
    for (const { from, until, rate } of input.use) {
      const [a, b] = [clip(+from), clip(+until)];
      if (a >= b) continue;
      change(a, rate);
      change(b, -rate);
    }
    for (const { from, until } of sources) for (const at of [from, until]) change(clip(at), 0);
    const times = [...changes.keys()].sort((a, b) => a - b);
    let rate = 0;
    for (const [position, at] of times.entries()) {
      rate += changes.get(at)!;
      const upTo = times[position + 1];
      if (upTo === undefined) break;
      let due = rate * (upTo - at);
      for (const source of sources) {
        if (due <= 0) break;
        if (source.from > at || source.until <= at) continue;
        const taken = Math.min(due, source.left);
        source.left -= taken;
        due -= taken;
      }
    }
    planLeft = plan.reduce((sum, { left }) => sum + left, 0);
  }
  // Computer use stops at plan expiry, purchases and refunds can still arrive later.
  const at = +input.balanceAt;
  const live = lots.filter((lot) => Math.round(lot.left) > 0 && lot.from <= at && lot.until > at);
  const boughtByOrder = new Map<string, number>();
  for (const lot of live)
    if (!lot.gift && lot.orderId) boughtByOrder.set(lot.orderId, Math.round(lot.left));
  const sum = (gift: boolean) =>
    live.reduce((total, lot) => total + (lot.gift === gift ? lot.left : 0), 0);
  const ending = live.find((lot) => lot.gift)?.ends;
  return {
    planMicros: Math.round(planTotal),
    planLeftMicros: Math.round(planLeft),
    giftMicros: Math.round(sum(true)),
    boughtMicros: Math.round(sum(false)),
    boughtByOrder,
    giftExpiresAt: ending !== undefined && ending < Infinity ? new Date(ending) : null,
  };
}

/** The computer allowance a plan costs today, or null where plans show no credits. */
export function planAllowanceMicros(tier: string): number | null {
  const config = prepaidConfig();
  return config?.creditCents && (tier === "standard" || tier === "pro")
    ? Math.round(config[tier].computerAllowanceCents * 10_000)
    : null;
}

/**
 * The paid periods that have begun, from the orders that paid for them, whether or not the switch
 * to one has run yet, each with the allowance it was paid with. An upgrade can take an order's
 * value before its period begins; that one is left out.
 */
async function paidPeriods(
  db: Pick<Prisma.TransactionClient, "billingOrder">,
  organizationId: string,
  now: Date,
): Promise<PlanPeriod[]> {
  if (!prepaidConfig()?.creditCents) return [];
  const orders = await db.billingOrder.findMany({
    where: { organizationId, status: "paid", credits: null, periodStartsAt: { lte: now } },
    orderBy: { paidAt: "asc" },
    select: {
      tier: true,
      interval: true,
      allowanceMicros: true,
      periodStartsAt: true,
      periodEndsAt: true,
      supersededAt: true,
    },
  });
  return orders.flatMap((order) => {
    const { periodStartsAt: since, periodEndsAt: endsAt, supersededAt } = order;
    const allowance = order.allowanceMicros ?? planAllowanceMicros(order.tier);
    if (!since || !endsAt || allowance === null) return [];
    if (supersededAt && supersededAt <= since) return [];
    return [
      {
        since,
        endsAt,
        limitMicros: Number(allowance),
        monthlyFrom: order.interval === "year" ? since : null,
      },
    ];
  });
}

/** Fixes the allowance of plans paid before orders kept it. Call inside a system transaction. */
async function fixPaidAllowances(
  tx: Pick<Prisma.TransactionClient, "billingOrder">,
  organizationId: string,
) {
  for (const tier of ["standard", "pro"]) {
    const allowanceMicros = planAllowanceMicros(tier);
    if (allowanceMicros === null) return;
    await tx.billingOrder.updateMany({
      where: { organizationId, tier, status: "paid", credits: null, allowanceMicros: null },
      data: { allowanceMicros },
    });
  }
}

/** Whether a period is running, so nothing else says what the plan gives now. */
const covers = (now: Date) => (period: PlanPeriod) => period.since <= now && period.endsAt > now;

/**
 * What an organization has left of its plan and of gifted and bought credits, or null when neither
 * a paid period, credits nor an operator's extra says more than `plan` does. `use` reads what its
 * computers ran since a moment. `plan` is the running period as the account shows it, without an
 * operator's extra; it counts only while no paid order covers the moment, such as in a trial. With
 * `record` the periods are kept.
 */
export async function computerCreditWallet(
  prisma: Prisma.TransactionClient,
  input: {
    organizationId: string;
    plan: PlanPeriod;
    use: (since: Date) => Promise<CreditUse[]>;
    record?: boolean;
    balanceAt?: Date;
    now?: Date;
  },
): Promise<CreditBalances | null> {
  const { organizationId, plan, record = false } = input;
  const now = input.now ?? new Date();
  return runAsSystem("read an organization's credits", async () => {
    if (record) await fixPaidAllowances(prisma, organizationId);
    const [lots, extras, paid] = await Promise.all([
      prisma.computerCreditLot.findMany({
        where: { organizationId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      prisma.computerAllowanceGrant.findMany({ where: { organizationId } }),
      paidPeriods(prisma, organizationId, now),
    ]);
    const running = paid.findLast(covers(now));
    if (!lots.length && !extras.length && !running) return null;
    let periods: PlanPeriod[];
    if (!lots.length && running) {
      // Without credits beyond the plan the past has nothing left to say.
      periods = [running];
    } else {
      const known = new Set(paid.map(({ since }) => +since));
      const unpaid = (
        await prisma.computerCreditPeriod.findMany({ where: { organizationId } })
      ).filter(({ since }) => !known.has(+since));
      periods = [
        ...paid,
        ...unpaid.map((period) => ({ ...period, limitMicros: Number(period.limitMicros) })),
      ];
      if (!running) {
        const current = unpaid.find(({ since }) => +since === +plan.since);
        if (!current) periods.push(plan);
        if (record)
          await prisma.computerCreditPeriod.upsert({
            where: { organizationId_since: { organizationId, since: plan.since } },
            create: {
              organizationId,
              since: plan.since,
              endsAt: plan.endsAt,
              limitMicros: Math.round(plan.limitMicros),
              monthlyFrom: plan.monthlyFrom ?? null,
            },
            // An invite can make a trial longer.
            update: { endsAt: plan.endsAt },
          });
        periods = periods.map((period) =>
          +period.since === +plan.since ? { ...period, endsAt: plan.endsAt } : period,
        );
      }
    }
    const first = periods.reduce((at, { since }) => (since < at ? since : at), periods[0]!.since);
    return replayCredits({
      periods,
      lots: lots.map((lot) => ({ ...lot, amountMicros: Number(lot.amountMicros) })),
      extras: extras.map(({ amountCents, createdAt }) => ({
        amountMicros: amountCents * 10_000,
        createdAt,
      })),
      use: await input.use(first),
      balanceAt: input.balanceAt ?? now,
      now,
    });
  });
}

/** Adds credits once per `source`. Call inside a system transaction. */
export async function grantComputerCredits(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    kind: "gift" | "bought";
    amountMicros: number;
    source: string;
    expiresAt?: Date;
    orderId?: string;
    now?: Date;
  },
): Promise<boolean> {
  if (!Number.isSafeInteger(input.amountMicros) || input.amountMicros <= 0)
    throw new Error("Credits must be a positive amount");
  const { now, ...lot } = input;
  const createdAt = now ?? new Date();
  // The first credits may come long after the plan began, before credits were ever counted.
  await fixPaidAllowances(tx, input.organizationId);
  const { count } = await tx.computerCreditLot.createMany({
    data: [{ id: randomUUID(), ...lot, createdAt }],
    skipDuplicates: true,
  });
  return count === 1;
}

/** What is left of the money an order received, after refunds, in minor units. */
export async function orderMoneyKept(
  tx: Prisma.TransactionClient,
  order: { id: string; code: string | null },
): Promise<number> {
  // A deleted organization takes the order along; its payments keep the code they carried.
  const [kept] = await tx.$queryRaw<{ amount: number }[]>`
    SELECT COALESCE(sum(p."amountMinor" - COALESCE((
      SELECT sum(r."amountVnd") FROM billing_refund_records r WHERE r."paymentId" = p.id
    ), 0)), 0)::int AS amount
    FROM billing_payments p
    WHERE (p."orderId" = ${order.id} OR (p."orderId" IS NULL AND p."matchedCode" = ${order.code}))
      AND p.outcome IN ('applied', 'underpaid')`;
  return kept?.amount ?? 0;
}

/** SQL that is true once everything an order received went back. An order without refunds is not. */
export function orderFullyRefunded(orderId: Prisma.Sql, code: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`COALESCE((
    SELECT sum(money.refunded) > 0 AND sum(money.received - money.refunded) <= 0 FROM (
      SELECT p."amountMinor" AS received, COALESCE((
        SELECT sum(r."amountVnd") FROM billing_refund_records r WHERE r."paymentId" = p.id
      ), 0) AS refunded
      FROM billing_payments p
      WHERE (p."orderId" = ${orderId} OR (p."orderId" IS NULL AND p."matchedCode" = ${code}))
        AND p.outcome IN ('applied', 'underpaid')
    ) money
  ), false)`;
}

/** Withdraws the credits a refunded order brought, from buyer and inviter alike. */
export async function withdrawOrderCredits(
  tx: Prisma.TransactionClient,
  orderId: string,
  now = new Date(),
) {
  return tx.computerCreditLot.updateManyAndReturn({
    where: { orderId, revokedAt: null },
    data: { revokedAt: now },
    select: { id: true },
  });
}
