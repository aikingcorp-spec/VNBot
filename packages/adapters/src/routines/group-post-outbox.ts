import type { Prisma } from "@rakazo/db";
import { CUSTOMER_REPLY_KEY } from "@rakazo/db";

export const GROUP_POST_KEY = `${CUSTOMER_REPLY_KEY}routine:`;

/** A routine's last post may still wait for its provider after the run that wrote it is done. */
export async function groupPostWaiting(db: Prisma.TransactionClient, routineId: string) {
  const runs = await db.run.findMany({
    where: { routineId, trigger: "routine" },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { id: true },
  });
  return Boolean(
    await db.messagingOutbound.findFirst({
      where: {
        idempotencyKey: { in: runs.map(({ id }) => `${GROUP_POST_KEY}${id}:0`) },
        OR: [
          { status: { in: ["pending", "retry"] } },
          { status: "sent", providerHandle: null, claimedAt: { not: null } },
        ],
      },
      select: { id: true },
    }),
  );
}
