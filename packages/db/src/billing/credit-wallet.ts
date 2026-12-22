import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../database/client.js";
import { Prisma } from "../database/client.js";
import { runAsSystem, runAsSystemInTransaction } from "../database/row-security.js";

/** The plan's own allowance, the moment its period began and the moment the plan ends. */
type PlanPeriod = { since: Date; endsAt: Date; limitMicros: number };
/** What the organization's computers cost between two moments, in micros. */
type UsageBetween = (since: Date, until: Date) => Promise<number>;

interface Lot {
  id: string;
  kind: string;
  leftMicros: number;
  expiresAt: Date | null;
  createdAt: Date;
}

interface CreditWindow {
  since: Date;
  endsAt: Date;
  limitMicros: number;
  settledMicros: number;
  settledAt: Date;
}

interface CreditWallet {
  /** This period's use beyond the plan that lots already covered. */
  settledMicros: number;
  giftMicros: number;
  boughtMicros: number;
  /** When the next gifted credits end. */
  giftExpiresAt: Date | null;
}

type Reader = Pick<PrismaClient, "computerCreditLot" | "computerCreditWindow">;

async function readWallet(db: Reader, organizationId: string) {
  const [rows, stored] = await Promise.all([
    db.computerCreditLot.findMany({
      where: { organizationId, revokedAt: null },
      select: {
        id: true,
        kind: true,
        amountMicros: true,
        usedMicros: true,
        expiresAt: true,
        createdAt: true,
      },
    }),
    db.computerCreditWindow.findUnique({ where: { organizationId } }),
  ]);
  const lots: Lot[] = rows
    .map(({ amountMicros, usedMicros, ...lot }) => ({
      ...lot,
      leftMicros: Number(amountMicros - usedMicros),
    }))
    .sort(
      (a, b) =>
        // Gifts go first, the one ending soonest before the rest; bought credits go last.
        Number(a.kind !== "gift") - Number(b.kind !== "gift") ||
        (a.expiresAt?.getTime() ?? Infinity) - (b.expiresAt?.getTime() ?? Infinity) ||
        +a.createdAt - +b.createdAt,
    );
  const window: CreditWindow | null = stored && {
    since: stored.since,
    endsAt: stored.endsAt,
    limitMicros: Number(stored.limitMicros),
    settledMicros: Number(stored.settledMicros),
    settledAt: stored.settledAt,
  };
  return { lots, window };
}

type Stored = Awaited<ReturnType<typeof readWallet>>;

/** The use each step of the settlement needs, read before any lock is taken. */
async function readUsage(
  { lots, window }: Stored,
  plan: PlanPeriod,
  usage: UsageBetween,
  now: Date,
) {
  const current = usage(plan.since, now);
  if (window) {
    const rolledOver = window.since < plan.since;
    return {
      current: await current,
      // A computer that stopped late after a plan ended is not the next plan's to pay.
      earlier: rolledOver
        ? await usage(window.since, window.endsAt < plan.since ? window.endsAt : plan.since)
        : 0,
    };
  }
  // Use beyond the plan before the first lot existed was never the lot's to pay.
  const first = lots.reduce((at, lot) => (lot.createdAt < at ? lot.createdAt : at), now);
  return {
    current: await current,
    earlier: first > plan.since ? await usage(plan.since, first) : 0,
  };
}

/** Takes use beyond the plan from the lots. Changes `lots` and returns the period's new window. */
function settle(
  { lots, window }: Stored,
  plan: PlanPeriod,
  used: { current: number; earlier: number },
  now: Date,
): CreditWindow {
  const draw = (amount: number, since: Date) => {
    let due = amount;
    for (const lot of lots) {
      if (due <= 0) return;
      // A lot that ended after the last settlement could still pay for use since then.
      if (lot.expiresAt && lot.expiresAt <= since) continue;
      const taken = Math.min(due, lot.leftMicros);
      lot.leftMicros -= taken;
      due -= taken;
    }
  };
  let settledMicros: number;
  let settledAt: Date;
  if (!window) {
    settledMicros = Math.max(0, used.earlier - plan.limitMicros);
    settledAt = plan.since;
  } else if (window.since < plan.since) {
    draw(used.earlier - window.limitMicros - window.settledMicros, window.settledAt);
    settledMicros = 0;
    settledAt = plan.since;
  } else {
    ({ settledMicros, settledAt } = window);
  }
  // Use no lot could cover is let go, so later credits are never spent on it.
  const beyond = Math.max(0, used.current - plan.limitMicros - settledMicros);
  draw(beyond, settledAt);
  return {
    since: plan.since,
    endsAt: plan.endsAt,
    limitMicros: plan.limitMicros,
    settledMicros: settledMicros + beyond,
    settledAt: now,
  };
}

function balances(lots: readonly Lot[], window: CreditWindow, now: Date): CreditWallet {
  const live = lots.filter((lot) => lot.leftMicros > 0 && (!lot.expiresAt || lot.expiresAt > now));
  const left = (kind: string) =>
    live.reduce((sum, lot) => sum + (lot.kind === kind ? lot.leftMicros : 0), 0);
  return {
    settledMicros: window.settledMicros,
    giftMicros: left("gift"),
    boughtMicros: left("bought"),
    giftExpiresAt: live.find((lot) => lot.kind === "gift")?.expiresAt ?? null,
  };
}

/**
 * What an organization has beyond its plan, or null when it never had any. Computer use is not
 * debited as it happens, so this compares it with the plan and takes the rest from the lots.
 * With `save` the result is stored, which starts and stops do so that use lands on the credits
 * that were valid at the time.
 */
export async function computerCreditWallet(
  prisma: PrismaClient,
  input: {
    organizationId: string;
    plan: PlanPeriod;
    usage: UsageBetween;
    save?: boolean;
    now?: Date;
  },
): Promise<CreditWallet | null> {
  const { organizationId, plan, usage } = input;
  const now = input.now ?? new Date();
  return runAsSystem("read an organization's gifted and bought credits", async () => {
    const stored = await readWallet(prisma, organizationId);
    if (!stored.window && !stored.lots.length) return null;
    const used = await readUsage(stored, plan, usage, now);
    if (!input.save) return balances(stored.lots, settle(stored, plan, used, now), now);
    return prisma.$transaction((tx) =>
      runAsSystemInTransaction(tx, "settle computer credits", async () => {
        await lockWallet(tx, organizationId);
        const fresh = await readWallet(tx, organizationId);
        // A slower check from before the plan renewed: the renewal already took that use.
        if (fresh.window && fresh.window.since > plan.since)
          return balances(fresh.lots, fresh.window, now);
        // Another settlement moved the period on; its result already covers this use.
        const moved = fresh.window?.since.getTime() !== stored.window?.since.getTime();
        const before = new Map(fresh.lots.map((lot) => [lot.id, lot.leftMicros]));
        const window = settle(fresh, plan, moved ? { ...used, earlier: 0 } : used, now);
        for (const lot of fresh.lots) {
          const taken = before.get(lot.id)! - lot.leftMicros;
          if (taken > 0)
            await tx.computerCreditLot.update({
              where: { id: lot.id },
              data: { usedMicros: { increment: Math.round(taken) } },
            });
        }
        const data = {
          since: window.since,
          endsAt: window.endsAt,
          limitMicros: Math.round(window.limitMicros),
          settledMicros: Math.round(window.settledMicros),
          settledAt: window.settledAt,
        };
        await tx.computerCreditWindow.upsert({
          where: { organizationId },
          create: { organizationId, ...data },
          update: data,
        });
        return balances(fresh.lots, window, now);
      }),
    );
  });
}

async function lockWallet(tx: Prisma.TransactionClient, organizationId: string) {
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId}, 3))::text`,
  );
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

/**
 * Withdraws what is left of the credits a refunded order brought, to buyer and inviter alike. An
 * invite this order was still to settle is closed, so a later plan does not pay for it.
 */
export async function withdrawOrderCredits(
  tx: Prisma.TransactionClient,
  orderId: string,
  now = new Date(),
) {
  await tx.referral.updateMany({
    where: { purchaseOrderId: orderId, purchaseRewardedAt: null },
    data: { purchaseRewardedAt: now },
  });
  return tx.computerCreditLot.updateManyAndReturn({
    where: { orderId, revokedAt: null },
    data: { revokedAt: now },
    select: { organizationId: true, kind: true, amountMicros: true, usedMicros: true },
  });
}
