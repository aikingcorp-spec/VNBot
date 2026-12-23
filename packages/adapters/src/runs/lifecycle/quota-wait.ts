import type { JobPublisher } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { wakeRun } from "../wakeups/wake-run.js";

/** A model choice only releases the sender's own quota wait. Stop and a due claim take precedence. */
export async function resumeQuotaWait(
  deps: { prisma: PrismaClient; jobs: JobPublisher },
  actor: { spaceId: string; userId: string },
  botId: string,
) {
  const runs = await deps.prisma.run.updateManyAndReturn({
    where: {
      botId,
      spaceId: actor.spaceId,
      userId: actor.userId,
      status: "queued",
      checkpoint: "quota",
      modelPinned: false,
    },
    data: { wakeAt: new Date(), checkpoint: null },
    select: { id: true },
  });
  await Promise.all(runs.map(({ id }) => wakeRun(deps.jobs, id, { keepExisting: true })));
}
