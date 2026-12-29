import { createHash } from "node:crypto";
import type { AdapterContext } from "@rakazo/adapter-kit";
import type { AppTriggerRoutineSubscription } from "@rakazo/contracts";
import {
  appTriggerConfigHash,
  appTriggerKey,
  StoredRoutineSubscriptionsSchema,
} from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { triggerAccountAccess } from "@rakazo/db";
export type ExternalAccount = { provider: string; app: string; externalAccountId: string };

/** Recheck the same current grant before subscribing, renewing or reading a push. */
export async function wantedAppTriggers(
  prisma: PrismaClient,
  { spaceId, userId }: { spaceId: string; userId: string },
  accounts: (ExternalAccount & { id: string })[],
) {
  const routines = await prisma.routine.findMany({
    where: { spaceId, userId, active: true, bot: { archivedAt: null } },
    select: { botId: true, subscriptions: true },
  });
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const allowed =
    accounts.length && routines.length
      ? await triggerAccountAccess(prisma, { spaceId, userId })
      : undefined;
  const wanted = new Map<string, { sub: AppTriggerRoutineSubscription; configHash: string }>();
  for (const routine of routines) {
    const parsed = StoredRoutineSubscriptionsSchema.safeParse(routine.subscriptions);
    if (!parsed.success) continue;
    for (const sub of parsed.data) {
      if (sub.kind !== "app") continue;
      const account = accountById.get(sub.accountId);
      if (
        !account ||
        account.provider !== sub.provider ||
        account.app !== sub.app ||
        !allowed?.(account, routine.botId)
      )
        continue;
      const configHash = appTriggerConfigHash(sub.config);
      const key = appTriggerKey(sub);
      if (!wanted.has(key)) wanted.set(key, { sub, configHash });
    }
  }

  return wanted;
}

export function grantLeaseKey({ provider, app, externalAccountId }: ExternalAccount) {
  const digest = createHash("sha256")
    .update(JSON.stringify([provider, app, externalAccountId]))
    .digest("hex");
  return `app-trigger-grant:${digest}`;
}

export function secretContext(spaceId: string, userId: string): AdapterContext {
  return {
    operationId: `app-trigger:${spaceId}:${userId}`,
    traceId: `app-trigger:${spaceId}:${userId}`,
    spaceId,
    userId,
    signal: new AbortController().signal,
  };
}
