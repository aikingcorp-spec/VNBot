import { recordAuditEvent } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import type { RouterDeps } from "../router.js";

/** Records and announces that someone joined an organization, whichever way they came in. */
export async function organizationJoined(
  deps: Pick<RouterDeps, "billing" | "events">,
  joined: {
    userId: string;
    invitationId: string;
    organizationId: string;
    enrolledSpaceIds: string[];
  },
): Promise<void> {
  const { userId, organizationId } = joined;
  await recordAuditEvent({
    action: "organization.member.joined",
    actor: { type: "user", id: userId },
    organizationId,
    target: { type: "invitation", id: joined.invitationId },
  });
  void bestEffort("seat count after a join", deps.billing?.syncSeats(organizationId));
  void deps.events?.publishRosterChange?.({
    spaceIds: joined.enrolledSpaceIds,
    userIds: [userId],
  });
  void deps.events?.publishOrganizationChange?.(organizationId);
}
