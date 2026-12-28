import type { PrismaClient } from "@rakazo/db";
import {
  acceptOrganizationInvitation,
  acceptSpaceInvite,
  machineOwnerUserId,
  organizationInvitationIsOpen,
  runAsSystem,
  spaceInviteIsOpen,
} from "@rakazo/db";

/** Marks an organization invitation where a Space invite token would be; no token has a dot. */
const ORGANIZATION_INVITE = "org.";

function organizationInvitationId(invite: string): string | undefined {
  return invite.startsWith(ORGANIZATION_INVITE)
    ? invite.slice(ORGANIZATION_INVITE.length)
    : undefined;
}

function acceptInvite(db: PrismaClient, invite: string, userId: string) {
  const invitationId = organizationInvitationId(invite);
  return invitationId === undefined
    ? acceptSpaceInvite(db, { token: invite, userId, requireVerifiedEmail: true })
    : acceptOrganizationInvitation(db, { invitationId, userId, requireVerifiedEmail: true });
}

/**
 * A central subject gets a host session only as themselves.
 * An existing space member, including the computer's owner, is admitted.
 * Someone with no membership is admitted only after their open invite link adds
 * them as a guest of its Space or a member of its organization. A ticket alone does not create a user or an owner.
 */
export async function admitRemoteVisitor(
  db: PrismaClient,
  input: {
    accountId: string;
    subject?: string;
    email?: string;
    inviteToken?: string;
    createUser: (email: string) => Promise<string | null>;
    onAdmit?: (subject: string) => Promise<void>;
  },
): Promise<string | null> {
  const notifyMember = async (userId: string) => {
    if (!input.subject || !input.onAdmit) return;
    const ownerId =
      "member" in db && db.member ? await machineOwnerUserId(db).catch(() => null) : null;
    if (ownerId && ownerId === userId) return;
    await input.onAdmit(input.subject).catch(() => undefined);
  };

  const existing = await runAsSystem("resolve a remote visitor", async () => {
    const account = await db.account.findFirst({
      where: { providerId: "verified-identity", accountId: input.accountId },
      select: { id: true, userId: true, scope: true },
    });
    if (!account) return null;
    if (
      input.subject &&
      !account.scope &&
      account.id &&
      typeof db.account.updateMany === "function"
    ) {
      await db.account
        .updateMany({ where: { id: account.id, scope: null }, data: { scope: input.subject } })
        .catch(() => undefined);
    }
    const member = await db.spaceMember.findFirst({
      where: { userId: account.userId },
      select: { id: true },
    });
    if (member) return account.userId;
    const invite = input.inviteToken;
    if (!invite) return null;
    // An organization invitation checks the account's own address as it is accepted.
    if (organizationInvitationId(invite) === undefined && !(await spaceInviteIsOpen(db, invite)))
      return null;
    await acceptInvite(db, invite, account.userId);
    return account.userId;
  });
  if (existing) {
    await notifyMember(existing);
    return existing;
  }
  const { inviteToken, email } = input;
  if (!inviteToken || !email) return null;
  const invitationId = organizationInvitationId(inviteToken);
  const open = await runAsSystem("check a remote invite", () =>
    invitationId === undefined
      ? spaceInviteIsOpen(db, inviteToken, email)
      : organizationInvitationIsOpen(db, invitationId, email),
  );
  if (!open) return null;
  const userId = await input.createUser(email);
  if (!userId) return null;
  try {
    await runAsSystem("accept a remote invite", () => acceptInvite(db, inviteToken, userId));
  } catch {
    return null;
  }
  await notifyMember(userId);
  return userId;
}
