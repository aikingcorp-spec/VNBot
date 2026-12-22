import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../database/client.js";
import { runAsSystem } from "../database/row-security.js";

/** One period a plan paid for: its own allowance, when it began and when the plan ends. */
type PlanPeriod = { since: Date; endsAt: Date; limitMicros: number };
/** A computer running at one rate, in micros a millisecond. */
type CreditUse = { from: Date; until: Date; rate: number };

type Lot = {
  kind: string;
  amountMicros: number;
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
};

interface CreditBalances {
  giftMicros: number;
  boughtMicros: number;
  /** When the next gifted credits end. */
  giftExpiresAt: Date | null;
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
  use: readonly CreditUse[];
  now: Date;
}): CreditBalances {
  const now = +input.now;
  const lots = input.lots
    .map((lot) => ({
      gift: lot.kind === "gift",
      left: lot.amountMicros,
      from: +lot.createdAt,
      until: Math.min(lot.expiresAt ? +lot.expiresAt : Infinity, +(lot.revokedAt ?? Infinity)),
    }))
    .sort((a, b) => Number(b.gift) - Number(a.gift) || a.until - b.until || a.from - b.from);
  const periods = [...input.periods].sort((a, b) => +a.since - +b.since);
  for (const [index, period] of periods.entries()) {
    const start = +period.since;
    const next = periods[index + 1];
    const end = Math.min(+period.endsAt, next ? +next.since : Infinity, now);
    const clip = (at: number) => Math.min(Math.max(at, start), end);
    // How the combined rate changes, and where a lot starts or stops being valid.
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
    for (const lot of lots) for (const at of [lot.from, lot.until]) change(clip(at), 0);
    const times = [...changes.keys()].sort((a, b) => a - b);
    let plan = period.limitMicros;
    let rate = 0;
    for (const [position, at] of times.entries()) {
      rate += changes.get(at)!;
      const upTo = times[position + 1];
      if (upTo === undefined) break;
      let due = rate * (upTo - at);
      const fromPlan = Math.min(due, plan);
      plan -= fromPlan;
      due -= fromPlan;
      for (const lot of lots) {
        if (due <= 0) break;
        if (lot.from > at || lot.until <= at) continue;
        const taken = Math.min(due, lot.left);
        lot.left -= taken;
        due -= taken;
      }
    }
  }
  const live = lots.filter((lot) => Math.round(lot.left) > 0 && lot.from <= now && lot.until > now);
  const sum = (gift: boolean) =>
    live.reduce((total, lot) => total + (lot.gift === gift ? lot.left : 0), 0);
  const ending = live.find((lot) => lot.gift)?.until;
  return {
    giftMicros: Math.round(sum(true)),
    boughtMicros: Math.round(sum(false)),
    giftExpiresAt: ending !== undefined && ending < Infinity ? new Date(ending) : null,
  };
}

/**
 * An organization's gifted and bought credits, or null when it never had any. `use` reads what its
 * computers ran since a moment. With `record` the period is kept, which every start and check of a
 * computer does, so later periods can still be told apart.
 */
export async function computerCreditWallet(
  prisma: PrismaClient,
  input: {
    organizationId: string;
    plan: PlanPeriod;
    use: (since: Date) => Promise<CreditUse[]>;
    record?: boolean;
    now?: Date;
  },
): Promise<CreditBalances | null> {
  const { organizationId, plan } = input;
  const now = input.now ?? new Date();
  return runAsSystem("read an organization's gifted and bought credits", async () => {
    const lots = await prisma.computerCreditLot.findMany({ where: { organizationId } });
    if (!lots.length) return null;
    const key = { organizationId, since: plan.since };
    const terms = { endsAt: plan.endsAt, limitMicros: Math.round(plan.limitMicros) };
    if (input.record)
      await prisma.computerCreditPeriod.upsert({
        where: { organizationId_since: key },
        create: { ...key, ...terms },
        update: terms,
      });
    const recorded = await prisma.computerCreditPeriod.findMany({
      where: { organizationId, since: { not: plan.since } },
    });
    const periods = [
      plan,
      ...recorded.map((period) => ({ ...period, limitMicros: Number(period.limitMicros) })),
    ];
    const first = periods.reduce((at, { since }) => (since < at ? since : at), plan.since);
    return replayCredits({
      periods,
      lots: lots.map((lot) => ({ ...lot, amountMicros: Number(lot.amountMicros) })),
      use: await input.use(first),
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
  const { count } = await tx.computerCreditLot.createMany({
    data: [{ id: randomUUID(), ...lot, createdAt: now ?? new Date() }],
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
