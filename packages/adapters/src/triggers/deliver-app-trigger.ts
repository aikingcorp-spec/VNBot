import type { NormalizedAppTriggerEvent } from "@rakazo/adapter-kit";
import { StoredRoutineSubscriptionsSchema } from "@rakazo/contracts";
import { routinesMatchingAppTrigger } from "@rakazo/core";
import {
  accountDeactivated,
  lockSpacePolicy,
  rowLockClause,
  SendClaimLostError,
  spacePaused,
  triggerAccountAccess,
} from "@rakazo/db";
import { linkedChatThread } from "../threads/linked-chat-thread.js";
import type { WebhookDeliveryDeps } from "../webhooks/deliver-webhook-event.js";
import { deliverWebhookEvent } from "../webhooks/deliver-webhook-event.js";
import { formatAppTriggerPrompt } from "./app-triggers.prompt.js";

export async function deliverAppTrigger(
  deps: Required<WebhookDeliveryDeps>,
  event: NormalizedAppTriggerEvent,
) {
  if (await accountDeactivated(deps.prisma, event.userId)) return;
  if (await spacePaused(deps.prisma, event.spaceId)) return;

  const rows = await deps.prisma.routine.findMany({
    where: {
      spaceId: event.spaceId,
      userId: event.userId,
      active: true,
      bot: { userId: event.userId, archivedAt: null },
      subscriptions: { array_contains: [{ kind: "app" }] },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      botId: true,
      memberUserId: true,
      name: true,
      prompt: true,
      subscriptions: true,
      modelProvider: true,
      modelId: true,
      thinkingLevel: true,
    },
  });
  if (rows.length === 0) return;

  const account = await deps.prisma.externalTriggerAccount.findFirst({
    where: {
      id: event.accountId,
      spaceId: event.spaceId,
      userId: event.userId,
      provider: event.provider,
      app: event.app,
    },
    select: { provider: true, app: true, externalAccountId: true },
  });
  if (!account) return;
  const allowed = await triggerAccountAccess(deps.prisma, event);
  const byBot = new Map<string, typeof rows>();
  for (const row of rows) {
    if (!allowed(account, row.botId)) continue;
    const list = byBot.get(row.botId) ?? [];
    list.push(row);
    byBot.set(row.botId, list);
  }

  const prompt = formatAppTriggerPrompt(event);
  const routineEvent = {
    text: event.summaryText,
    field: (name: string) => event.fields[name],
  };

  for (const [botId, botRoutines] of byBot) {
    const parsed = botRoutines.flatMap((row) => {
      const subs = StoredRoutineSubscriptionsSchema.safeParse(row.subscriptions);
      return subs.success ? [{ ...row, subscriptions: subs.data }] : [];
    });
    const matched = routinesMatchingAppTrigger(parsed, event, routineEvent);
    if (matched.length === 0) continue;

    const owner = { botId, spaceId: event.spaceId, userId: event.userId };
    const chat = await linkedChatThread(deps.prisma, owner);
    if (!chat) continue;

    await deliverWebhookEvent(
      deps,
      {
        bot: { id: botId, spaceId: event.spaceId, userId: event.userId },
        threadId: chat.id,
        memberUserId: chat.memberUserId,
      },
      {
        prompt,
        routines: matched,
        source: "app_trigger",
        idempotencyKey: event.idempotencyKey,
        ownerChat: true,
        // The grant may change while another bot receives the same event.
        claim: async (tx) => {
          await lockSpacePolicy(tx, event.spaceId);
          await tx.$queryRaw`SELECT id FROM connections WHERE "spaceId" = ${event.spaceId}
            AND "userId" = ${event.userId} AND "connectorId" = ${account.provider}
            AND lower(provider) = lower(${account.app}) ${rowLockClause("share")}`;
          return (await triggerAccountAccess(tx, event))(account, botId);
        },
      },
    ).catch((error: unknown) => {
      if (!(error instanceof SendClaimLostError)) throw error;
    });
  }
}
