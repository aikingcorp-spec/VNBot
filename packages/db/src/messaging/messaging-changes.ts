import { bestEffort } from "@rakazo/logging";
import type { PrismaClient } from "../database/client.js";
import { runAsSystem } from "../database/row-security.js";
import { messagingChanged } from "../spaces/space-changes.js";
import type { ThreadEvents } from "../threads/events.js";
import { sharedBotMessagingIdentity } from "./messaging.js";

type ChangeDeps = { prisma: PrismaClient; events?: Pick<ThreadEvents, "publishSpaceChange"> };

/** Only a bot owner's linked account lists its connections. */
export async function connectionChanged(
  { prisma, events }: ChangeDeps,
  connection: { requesterBotId: string; targetBotId: string },
) {
  if (!events?.publishSpaceChange) return;
  const owners = await bestEffort(
    "read linked owners of a changed connection",
    runAsSystem("find both ends of a messaging connection", () =>
      Promise.all(
        [connection.requesterBotId, connection.targetBotId].map((id) =>
          sharedBotMessagingIdentity(prisma, id),
        ),
      ),
    ),
  );
  if (owners)
    await messagingChanged(events, ...owners.flatMap((owner) => (owner ? [owner.userId] : [])));
}

/** Every linked membership lists the active count, even when the member has left. */
export async function channelMembersChanged({ prisma, events }: ChangeDeps, channelIds: string[]) {
  if (!events?.publishSpaceChange || !channelIds.length) return;
  const identities = await bestEffort(
    "read accounts showing a changed channel",
    runAsSystem("find current links for channel memberships", async () => {
      const members = await prisma.messagingChannelMember.findMany({
        where: { channelId: { in: channelIds }, identityId: { not: null } },
        select: { identityId: true },
      });
      return prisma.messagingIdentity.findMany({
        where: { id: { in: members.flatMap((row) => (row.identityId ? [row.identityId] : [])) } },
        select: { userId: true },
      });
    }),
  );
  if (identities) await messagingChanged(events, ...identities.map((identity) => identity.userId));
}
