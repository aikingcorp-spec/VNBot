import type { Actor, RpcInput } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { Prisma } from "@rakazo/db";
import { assertCanChangeBot, IsolationError } from "@rakazo/db";
import { visibleConnectionBots } from "./connection-access.js";
import { revertConnectedMcpApprovals } from "./mcp-approval.js";

/** Refuses a choice made from an outdated list, counting only the bots the person can see. */
export async function checkMcpServerAccess(
  tx: Prisma.TransactionClient,
  actor: Actor,
  server: { id: string; allBots: boolean },
  expected: RpcInput<"mcp/servers/agents">["expectedAccess"],
) {
  if (!expected) return;
  const assignments = await tx.botMcpServer.findMany({
    where: {
      spaceId: actor.spaceId,
      userId: actor.userId,
      serverId: server.id,
      bot: await visibleConnectionBots(tx, actor),
    },
    select: { botId: true },
  });
  const ids = new Set(expected.botIds);
  if (
    server.allBots !== expected.allBots ||
    assignments.length !== ids.size ||
    assignments.some(({ botId }) => !ids.has(botId))
  ) {
    throw new ClientError(
      "CONFLICT",
      "Bot access changed. Review which bots can use this server and try again.",
    );
  }
}

/** Leaves the server with `botIds` alone among the member's active bots, reopening the cards
 * of any bot that loses it; returns those cards' events to send once the write commits. */
export async function chooseMcpServerBots(
  tx: Prisma.TransactionClient,
  actor: Actor,
  serverId: string,
  botIds: string[],
) {
  const owner = { spaceId: actor.spaceId, userId: actor.userId };
  const requested = [...new Set(botIds)];
  // Any editable bot in the Space can use the member's own servers, as assignments.replace allows.
  const bots = await tx.bot.findMany({
    where: { spaceId: owner.spaceId, id: { in: requested } },
    select: {
      id: true,
      userId: true,
      conversationMode: true,
      access: true,
      spaceRole: true,
      archivedAt: true,
    },
  });
  if (bots.length !== requested.length) throw new IsolationError();
  for (const bot of bots) {
    await assertCanChangeBot(tx, actor, bot, { ignorePrivateMode: true });
  }
  const chosen = bots.filter((bot) => !bot.archivedAt).map((bot) => bot.id);
  // The picker cannot remove assignments it does not show.
  const visible = await visibleConnectionBots(tx, actor);
  const previous = await tx.botMcpServer.findMany({
    where: { ...owner, serverId, bot: visible },
    select: { botId: true },
  });
  // A bot named in the choice is never removed, even one restored since the read above.
  const removed = previous.map((row) => row.botId).filter((botId) => !requested.includes(botId));
  const seqs = await revertConnectedMcpApprovals(
    tx,
    actor,
    removed.map((botId) => ({ botId, serverId })),
  );
  await tx.botMcpServer.deleteMany({
    where: { ...owner, serverId, bot: visible, botId: { in: removed } },
  });
  await tx.botMcpServer.createMany({
    data: chosen.map((botId) => ({ ...owner, botId, serverId })),
    skipDuplicates: true,
  });
  return seqs;
}
