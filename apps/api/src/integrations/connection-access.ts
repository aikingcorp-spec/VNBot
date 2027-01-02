import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { Prisma } from "@rakazo/db";
import {
  IsolationError,
  isSpaceOwner,
  lockManagedOrganization,
  runAsSystemInTransaction,
  visibleBotWhere,
} from "@rakazo/db";
import { findManagedConnection } from "./connection-ownership.js";

export async function visibleConnectionBots(
  db: Pick<Prisma.TransactionClient, "spaceMember">,
  actor: Actor,
) {
  return {
    spaceId: actor.spaceId,
    archivedAt: null,
    ...visibleBotWhere(actor.userId, await isSpaceOwner(db, actor)),
  };
}

export async function setConnectionAccess(
  tx: Prisma.TransactionClient,
  actor: Actor,
  {
    connectionId,
    allBots,
    botIds,
    expectedAccess,
  }: {
    connectionId: string;
    allBots: boolean;
    botIds: string[];
    expectedAccess?: { allBots: boolean; botIds: string[] };
  },
) {
  const existing = await findManagedConnection(tx, actor, connectionId);
  if (!existing) throw new IsolationError();
  if (
    existing.organizationId &&
    (await lockManagedOrganization(tx, actor)) !== existing.organizationId
  )
    throw new IsolationError();

  const visible = await visibleConnectionBots(tx, actor);
  if (existing.organizationId && expectedAccess) {
    // Re-read after the organization lock: another admin may have confirmed first.
    const current = await tx.connection.findFirst({
      where: { id: connectionId, organizationId: existing.organizationId },
      select: {
        allBots: true,
        assignments: { where: { spaceId: actor.spaceId, bot: visible }, select: { botId: true } },
      },
    });
    if (!current) throw new IsolationError();
    const selected = current.allBots
      ? (await tx.bot.findMany({ where: visible, select: { id: true } })).map((bot) => bot.id)
      : current.assignments.map((row) => row.botId);
    const expected = new Set(expectedAccess.botIds);
    if (
      current.allBots !== expectedAccess.allBots ||
      selected.length !== expected.size ||
      selected.some((id) => !expected.has(id))
    )
      throw new ClientError(
        "CONFLICT",
        "Bot access changed. Review which bots can use this account and try again.",
      );
  }

  // Serialize replacements on the connection, even when only the chosen bots change.
  const row = await tx.connection.update({ where: { id: connectionId }, data: { allBots } });
  const ids = [...new Set(botIds)];
  if (ids.length && (await tx.bot.count({ where: { ...visible, id: { in: ids } } })) !== ids.length)
    throw new IsolationError();

  if (allBots) {
    // The organization-wide setting supersedes every Space's list. Do not revive old
    // grants if a manager later switches back to chosen bots from another Space.
    const clear = async () => tx.botConnection.deleteMany({ where: { connectionId } });
    if (row.organizationId) {
      await runAsSystemInTransaction(
        tx,
        "clear assignments for an organization app open to all bots",
        clear,
      );
    } else await clear();
  } else {
    await tx.botConnection.deleteMany({
      where: { connectionId, spaceId: actor.spaceId, bot: visible, botId: { notIn: ids } },
    });
    if (ids.length)
      await tx.botConnection.createMany({
        data: ids.map((botId) => ({ connectionId, botId, spaceId: actor.spaceId })),
        skipDuplicates: true,
      });
  }
  return { ...row, assignments: allBots ? [] : ids.map((botId) => ({ botId })) };
}
