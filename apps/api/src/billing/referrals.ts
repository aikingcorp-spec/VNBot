import { randomInt } from "node:crypto";
import type { BillingProvider } from "@rakazo/adapter-kit";
import type { BillingStatus } from "@rakazo/contracts";
import { BYOK_TIERS, wholeCredits } from "@rakazo/contracts";
import { prepaidConfig } from "@rakazo/contracts/commerce-config.server";
import type { BillingAccount, Prisma, PrismaClient } from "@rakazo/db";
import {
  boundLockWaits,
  extendByokFreePeriod,
  FREE_MONTH_DAYS,
  giftFriendTrial,
  hasBillingAccess,
  isUniqueViolation,
  lockReferrer,
  needsBillingPortal,
  prepaidTrialReferralCount,
  reconcileCreditPurchase,
  referralCreditTerms,
  rewardedFriends,
  runAsSystem,
  runAsSystemInTransaction,
  runningPrepaidPlan,
} from "@rakazo/db";
import { getLogger } from "@rakazo/logging";

const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const CODE_LENGTH = 8;

type Outcome = "declined" | "balance" | "credits" | "free_period";

/**
 * Each owner earns a free month for every invited organization that subscribes with a card no
 * other referral has used.
 */
export function createReferrals(deps: {
  prisma: PrismaClient;
  provider: BillingProvider;
  webOrigin: string;
}) {
  const { prisma, provider } = deps;
  const prepaid = provider.describe?.().capabilities?.prepaid === true;
  const rewardCents = BYOK_TIERS.standard.monthlyPriceCents;
  const enabled = prepaid || (rewardCents !== null && Boolean(provider.grantBalanceCredit));

  async function codeFor(organizationId: string): Promise<string> {
    for (;;) {
      const existing = await prisma.referralCode.findUnique({ where: { organizationId } });
      if (existing) return existing.code;
      try {
        const created = await prisma.referralCode.create({
          data: { organizationId, code: newCode() },
        });
        return created.code;
      } catch (error) {
        // A concurrent create for this organization, or a code collision; the next pass settles it.
        if (!isUniqueViolation(error)) throw error;
      }
    }
  }

  async function inviteUrl(organizationId: string) {
    return `${deps.webOrigin}/sign-up?ref=${await codeFor(organizationId)}`;
  }

  /** Saves the outcome once and returns the stored one, which a concurrent settle may have set. */
  async function decide(organizationId: string, outcome: Outcome, cardFingerprint: string | null) {
    const undecided = { organizationId, outcome: null };
    try {
      await prisma.referral.updateMany({ where: undecided, data: { outcome, cardFingerprint } });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Another referral was already settled with this card.
      await prisma.referral.updateMany({ where: undecided, data: { outcome: "declined" } });
    }
    const stored = await prisma.referral.findUniqueOrThrow({
      where: { organizationId },
      select: { outcome: true },
    });
    return stored.outcome;
  }

  /** The invite screen's totals, on prepaid deployments that give credits for friends. */
  async function friendInvites(
    organizationId: string,
    account: BillingAccount | null,
  ): Promise<BillingStatus["friendInvites"]> {
    const terms = referralCreditTerms();
    if (!terms) return undefined;
    const [friends, extended, gifts, claimed] = await runAsSystem("read invite totals", () =>
      Promise.all([
        rewardedFriends(prisma, organizationId),
        prisma.referral.count({
          where: { referrerOrganizationId: organizationId, outcome: "trial_extension" },
        }),
        prisma.computerCreditLot.aggregate({
          where: {
            organizationId,
            revokedAt: null,
            OR: [
              { source: { startsWith: "friend-trial:" } },
              { source: { startsWith: "friend-plan:" } },
            ],
          },
          _sum: { amountMicros: true },
        }),
        prisma.referral.count({ where: { organizationId } }),
      ]),
    );
    const used = Math.min(
      terms.limit,
      Math.max(friends, account ? prepaidTrialReferralCount(account) : 0),
    );
    const trialing = account?.status === "trialing" && !account.paidAt;
    const days = trialing ? prepaidConfig()?.trial.referralDays : undefined;
    return {
      ...(used < terms.limit && { url: await inviteUrl(organizationId) }),
      used,
      limit: terms.limit,
      earnedCredits:
        (prepaidConfig()?.trial.referralComputerAllowanceCents ? extended * terms.trial : 0) +
        Math.floor(Number(gifts._sum.amountMicros ?? 0n) / terms.creditMicros),
      credits: { trial: terms.trial, standard: terms.standard, pro: terms.pro },
      ...(terms.friend && { friendCredits: terms.friend }),
      ...(days && { trialDays: days }),
      giftMonths: terms.giftMonths,
      canClaim: !account?.paidAt && !claimed,
    };
  }

  async function extendFreePeriod(organizationId: string, referrerOrganizationId: string) {
    await prisma.$transaction(async (tx) => {
      const marked = await tx.referral.updateMany({
        where: { organizationId, rewardedAt: null },
        data: { rewardedAt: new Date() },
      });
      if (marked.count === 0) return;
      await tx.modelCreditAccount.upsert({
        where: { organizationId: referrerOrganizationId },
        create: { organizationId: referrerOrganizationId },
        update: {},
      });
      await extendByokFreePeriod(tx, referrerOrganizationId, FREE_MONTH_DAYS);
    });
  }

  return {
    enabled,
    async status(
      organizationId: string,
      isOwner: boolean,
      account: BillingAccount | null,
    ): Promise<Pick<BillingStatus, "referral" | "prepaidTrialInvite" | "friendInvites">> {
      if (!enabled || !isOwner) return { referral: null };
      const { trial, creditCents } = (prepaid ? prepaidConfig() : undefined) ?? {};
      if (trial) {
        const invites = await friendInvites(organizationId, account);
        const friends = invites && { friendInvites: invites };
        if (
          !account?.prepaid ||
          account.status !== "trialing" ||
          account.paidAt ||
          !account.trialEndsAt
        ) {
          return { referral: null, ...friends };
        }
        const used = prepaidTrialReferralCount(account);
        const limit = trial.referralLimit ?? 1;
        const extraCents = trial.referralComputerAllowanceCents;
        const extraCredits =
          extraCents && creditCents ? wholeCredits(extraCents * 10_000, creditCents) : 0;
        return {
          referral: null,
          ...friends,
          prepaidTrialInvite: {
            ...(used < limit && { url: await inviteUrl(organizationId) }),
            used,
            limit,
            extensionDays: trial.referralDays,
            // Rounded down, so the invite never promises more than the allowance it adds.
            ...(extraCredits
              ? { extensionCredits: extraCredits }
              : creditCents === undefined &&
                extraCents && {
                  extensionComputerPercent:
                    Math.floor((100 * extraCents) / trial.computerAllowanceCents) || undefined,
                }),
          },
        };
      }
      const [url, rewards] = await Promise.all([
        inviteUrl(organizationId),
        prisma.referral.count({
          where: { referrerOrganizationId: organizationId, rewardedAt: { not: null } },
        }),
      ]);
      return { referral: { url, rewards } };
    },

    /** Whether the organization was invited and has not subscribed yet, so its trial is longer. */
    async invited(organizationId: string) {
      if (!enabled) return false;
      const count = await prisma.referral.count({ where: { organizationId, outcome: null } });
      return count > 0;
    },

    /**
     * Only before the organization's first subscription, so nobody claims after paying; where
     * friends bring credits, a running trial can still name its inviter. Returns whether the code's
     * owner is now the recorded inviter.
     */
    async claim(organizationId: string, code: string, userId: string): Promise<boolean> {
      if (!enabled) return false;
      const referrer = await prisma.referralCode.findUnique({ where: { code } });
      if (!referrer || referrer.organizationId === organizationId) return false;
      const duringTrial = prepaid && Boolean(referralCreditTerms());
      return prisma.$transaction((tx) =>
        runAsSystemInTransaction(
          tx,
          "record an invite before the friend's first trial",
          async () => {
            await boundLockWaits(tx);
            // Phone verification holds the same user lock before granting the trial.
            await tx.$queryRaw`SELECT id FROM "user" WHERE id = ${userId} FOR UPDATE`;
            const [account, self] = await Promise.all([
              tx.billingAccount.findUnique({
                where: { organizationId },
                select: { subscribedAt: true, paidAt: true },
              }),
              tx.member.count({ where: { organizationId: referrer.organizationId, userId } }),
            ]);
            if ((duringTrial ? account?.paidAt : account?.subscribedAt) || self) return false;
            await tx.referral.createMany({
              data: [{ organizationId, referrerOrganizationId: referrer.organizationId }],
              skipDuplicates: true,
            });
            const recorded = await tx.referral.findUnique({
              where: { organizationId },
              select: { referrerOrganizationId: true },
            });
            return recorded?.referrerOrganizationId === referrer.organizationId;
          },
        ),
      );
    },

    /** Decides a prepaid invite as part of the friend's first successful phone trial. */
    async rewardTrial(
      tx: Prisma.TransactionClient,
      organizationId: string,
      userId: string,
      now: Date,
      scheduleEnd: (organizationId: string, endsAt: Date) => Promise<void>,
      networkKey?: string,
    ): Promise<{ organizationId: string; trialEndsAt?: Date } | undefined> {
      const trial = prepaid ? prepaidConfig()?.trial : undefined;
      if (!trial) return;
      await tx.$executeRaw`SAVEPOINT prepaid_referral`;
      let rewarded: { organizationId: string; trialEndsAt?: Date } | undefined;
      try {
        // Deleting the inviter can hold this row, so waiting for it must not cost the friend's trial.
        const [referral] = await tx.referral.updateManyAndReturn({
          where: { organizationId, outcome: null },
          data: { outcome: "declined" },
          select: { referrerOrganizationId: true },
        });
        if (!referral) return;
        const inviterId = referral.referrerOrganizationId;
        // A later failure returns here and keeps the recorded decline.
        await tx.$executeRaw`SAVEPOINT prepaid_referral`;
        const [account] = await tx.$queryRaw<
          Pick<BillingAccount, "trialEndsAt" | "trialExtensionCount" | "trialExtendedAt">[]
        >`SELECT "trialEndsAt", "trialExtensionCount", "trialExtendedAt"
          FROM billing_accounts
          WHERE "organizationId" = ${inviterId} AND prepaid AND status = 'trialing'
            AND "paidAt" IS NULL AND "trialEndsAt" IS NOT NULL
            AND NOT EXISTS (
              SELECT 1 FROM member WHERE "organizationId" = ${inviterId} AND "userId" = ${userId}
            )
          FOR UPDATE`;
        const terms = referralCreditTerms();
        const paying = !account && terms && (await payingInviter(tx, inviterId, userId, now));
        if (!account?.trialEndsAt && !paying) return;
        await lockReferrer(tx, inviterId);
        const friends = Math.max(
          account ? prepaidTrialReferralCount(account) : 0,
          terms ? await rewardedFriends(tx, inviterId) : 0,
        );
        if (
          friends >= (trial.referralLimit ?? 1) ||
          (await sameNetworkReferralCapReached(
            tx,
            inviterId,
            networkKey,
            now,
            trial.startLimits?.network?.sameNetworkReferralLimit,
          ))
        )
          return;
        if (paying) {
          await giftFriendTrial(tx, terms, { inviterId, friendId: organizationId, now });
          await tx.referral.update({
            where: { organizationId },
            data: { outcome: "trial_credits", rewardedAt: now },
          });
          await tx.phoneTrialGrant.updateMany({
            where: { organizationId },
            data: { rewardedInviterId: inviterId },
          });
          rewarded = { organizationId: inviterId };
        } else if (account?.trialEndsAt) {
          const end = new Date(
            Math.max(+now, +account.trialEndsAt) + trial.referralDays * 86_400_000,
          );
          await tx.billingAccount.update({
            where: { organizationId: inviterId },
            data: {
              trialEndsAt: end,
              currentPeriodEndsAt: end,
              trialExtensionCount: { increment: 1 },
            },
          });
          // Where the longer trial brings no allowance of its own, the credits are a gift.
          if (terms && !trial.referralComputerAllowanceCents)
            await giftFriendTrial(tx, terms, { inviterId, friendId: organizationId, now });
          await tx.referral.update({
            where: { organizationId },
            data: { outcome: "trial_extension", rewardedAt: now },
          });
          await tx.phoneTrialGrant.updateMany({
            where: { organizationId },
            data: { rewardedInviterId: inviterId },
          });
          await scheduleEnd(inviterId, end);
          rewarded = { organizationId: inviterId, trialEndsAt: end };
        }
      } catch (error) {
        // Keep the friend's trial if the reward fails.
        await tx.$executeRaw`ROLLBACK TO SAVEPOINT prepaid_referral`;
        getLogger().error("prepaid trial referral reward failed", error);
      }
      return rewarded;
    },

    /**
     * Called whenever the invited organization's subscription grants access. The outcome is saved
     * before granting and every grant is idempotent, so the next sync finishes an interrupted
     * reward exactly as decided. A failure never blocks the sync.
     */
    async settle(organizationId: string, cardFingerprint: string | undefined) {
      if (!enabled) return;
      if (prepaid && prepaidConfig()) return;
      if (!prepaid && !cardFingerprint) return;
      try {
        const referral = await prisma.referral.findUnique({
          where: { organizationId },
          select: {
            outcome: true,
            rewardedAt: true,
            referrerOrganizationId: true,
            referrer: { select: { billing: true, modelCredits: { select: { mode: true } } } },
          },
        });
        if (!referral || referral.rewardedAt) return;
        const { billing, modelCredits } = referral.referrer;
        let outcome = referral.outcome;
        if (!outcome) {
          const referrerCard =
            cardFingerprint && billing
              ? (await provider.getCustomerSubscription(billing.customerId))?.cardFingerprint
              : undefined;
          const sameCard = Boolean(
            cardFingerprint && referrerCard && referrerCard === cardFingerprint,
          );
          const grantBalance =
            !prepaid &&
            provider.grantBalanceCredit &&
            rewardCents !== null &&
            billing &&
            (hasBillingAccess(billing.status) || needsBillingPortal(billing.status));
          outcome = await decide(
            organizationId,
            sameCard
              ? "declined"
              : // Monthly credit invoices turn what is paid into credits, so a balance buys nothing.
                modelCredits?.mode === "credits" && rewardCents !== null
                ? "credits"
                : // A plan that owes a payment takes it off a later invoice: free days would restore access
                  // beside the unpaid one.
                  grantBalance
                  ? "balance"
                  : "free_period",
            cardFingerprint ?? null,
          );
        }
        const referenceId = `referral_${organizationId}`;
        if (outcome === "free_period") {
          await extendFreePeriod(organizationId, referral.referrerOrganizationId);
          return;
        }
        if (outcome === "credits" && rewardCents !== null)
          await reconcileCreditPurchase(prisma, referral.referrerOrganizationId, {
            id: referenceId,
            amountCents: rewardCents,
          });
        else if (
          outcome === "balance" &&
          billing &&
          provider.grantBalanceCredit &&
          rewardCents !== null
        )
          await provider.grantBalanceCredit(billing.customerId, rewardCents, referenceId);
        else return;
        await prisma.referral.updateMany({
          where: { organizationId, rewardedAt: null },
          data: { rewardedAt: new Date() },
        });
      } catch (error) {
        getLogger().error("referral reward failed", error);
      }
    },
  };
}

async function payingInviter(
  tx: Prisma.TransactionClient,
  inviterId: string,
  friendUserId: string,
  now: Date,
) {
  const [account, self] = await Promise.all([
    tx.billingAccount.findUnique({ where: { organizationId: inviterId } }),
    tx.member.count({ where: { organizationId: inviterId, userId: friendUserId } }),
  ]);
  return !self && runningPrepaidPlan(account, now) !== null;
}

function newCode() {
  return Array.from(
    { length: CODE_LENGTH },
    () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)],
  ).join("");
}

async function sameNetworkReferralCapReached(
  tx: Prisma.TransactionClient,
  inviterId: string,
  networkKey: string | undefined,
  now: Date,
  limit: number | undefined,
) {
  if (!networkKey || limit === undefined) return false;
  await tx.$executeRaw`SAVEPOINT trial_referral_network`;
  let capped = false;
  try {
    // The inviter's billing row is already locked, including when friends grant concurrently.
    const [result] = await tx.$queryRaw<{ sameNetwork: boolean; rewarded: bigint }[]>`
      SELECT EXISTS (
        SELECT 1 FROM phone_trial_grants
        WHERE "organizationId" = ${inviterId}
          AND "networkKey" = ${networkKey} AND "networkExpiresAt" > ${now}
      ) AS "sameNetwork",
      (
        SELECT count(*) FROM phone_trial_grants
        WHERE "rewardedInviterId" = ${inviterId}
          AND "networkKey" = ${networkKey} AND "networkExpiresAt" > ${now}
      ) AS rewarded
    `;
    capped = Boolean(result?.sameNetwork && result.rewarded >= BigInt(limit));
  } catch {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT trial_referral_network`;
    getLogger().warn("trial referral network cap failed open");
  }
  await tx.$executeRaw`RELEASE SAVEPOINT trial_referral_network`;
  return capped;
}
