import { isVitestRuntime } from "@rakazo/core/node/test-runtime";
import { Prisma } from "./client.js";

/**
 * Every transaction takes row locks in this order, keys ascending within a table, so no two
 * transactions can each hold a row the other waits for. Each table is locked by its key column.
 */
const LOCK_ORDER = [
  ["organization", "id"],
  ["user", "id"],
  ["spaces", "id"],
  ["mcp_servers", "id"],
  ["secrets", "id"],
  ["chat_groups", "id"],
  ["threads", "id"],
  ["runs", "id"],
  ["bots", "id"],
  ["routines", "id"],
  ["pages", "id"],
  ["taught_skills", "id"],
  ["computers", "id"],
  ["meeting_sessions", "id"],
  ["phone_calls", "id"],
  ["model_credit_accounts", "organizationId"],
  ["model_credit_entries", "id"],
  ["billing_accounts", "organizationId"],
] as const;

type RowLocks = Partial<
  Record<(typeof LOCK_ORDER)[number][0], string | readonly string[] | null | undefined>
>;

const LOCK_MODE = {
  update: "FOR UPDATE",
  noKeyUpdate: "FOR NO KEY UPDATE",
  share: "FOR SHARE",
  keyShare: "FOR KEY SHARE",
};

const LOCK_WAIT = { skipLocked: "SKIP LOCKED", noWait: "NOWAIT" };

type LockMode = keyof typeof LOCK_MODE;
type LockWait = keyof typeof LOCK_WAIT;

type LockOptions = {
  /** `update` by default. `noKeyUpdate` still lets other rows reference the locked ones. */
  mode?: LockMode;
  /** Locks only rows of this Space; the others are left out of the result. */
  spaceId?: string;
  /** Leaves out rows another transaction holds, or fails at once, instead of waiting. */
  wait?: LockWait;
};

/** Allows selection and locking together for joins and ordered batches without known row IDs. */
export function rowLockClause(
  mode: LockMode,
  options: { of?: readonly string[]; wait?: LockWait } = {},
): Prisma.Sql {
  const { of, wait } = options;
  const tables = of?.map((table) => `"${table.replaceAll('"', '""')}"`).join(", ");
  return Prisma.raw(
    [LOCK_MODE[mode], tables ? `OF ${tables}` : "", wait ? LOCK_WAIT[wait] : ""]
      .filter(Boolean)
      .join(" "),
  );
}

type Position = { rank: number; id: string };
type TakenLocks = { last: Position; held: Set<string> };

const takenByTransaction = new WeakMap<object, TakenLocks>();

/** Locks the named rows in the one shared order and returns the ids of those that exist. */
export async function lockRows(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  rows: RowLocks,
  { mode = "update", spaceId, wait }: LockOptions = {},
): Promise<string[]> {
  const locked: string[] = [];
  for (const [rank, [table, key]] of LOCK_ORDER.entries()) {
    const value = rows[table];
    if (!value) continue;
    const ids = [...new Set(typeof value === "string" ? [value] : value)].sort();
    if (ids.length === 0) continue;
    if (isVitestRuntime()) recordInOrder(tx, rank, ids);
    const inSpace =
      spaceId === undefined
        ? Prisma.empty
        : Prisma.sql`${Prisma.raw(table === "spaces" ? "id" : `"spaceId"`)} = ${spaceId} AND`;
    const column = Prisma.raw(`"${key}"`);
    const rowsOf = Prisma.sql`${column} AS id FROM ${Prisma.raw(`"${table}"`)} WHERE ${inSpace}`;
    const found = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT ${rowsOf} ${column} = ANY(${ids}::text[])
      ORDER BY ${column} COLLATE "C" ${rowLockClause(mode, { wait })}`;
    locked.push(...found.map((row) => row.id));
  }
  return locked;
}

/** Under test, a lock that sorts before one this transaction already took fails the test. */
function recordInOrder(tx: object, rank: number, ids: string[]) {
  const taken = takenByTransaction.get(tx) ?? { last: { rank: -1, id: "" }, held: new Set() };
  for (const id of ids) {
    const key = `${LOCK_ORDER[rank]?.[0]}:${id}`;
    if (taken.held.has(key)) continue;
    if (rank < taken.last.rank || (rank === taken.last.rank && id < taken.last.id)) {
      const last = `${LOCK_ORDER[taken.last.rank]?.[0]}:${taken.last.id}`;
      throw new Error(`Row lock ${key} taken after ${last}, against the order in row-locks.ts`);
    }
    taken.held.add(key);
    taken.last = { rank, id };
  }
  takenByTransaction.set(tx, taken);
}
