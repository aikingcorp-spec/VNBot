// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import { computerCreditMicros } from "@rakazo/contracts";
import { prepaidConfig } from "@rakazo/contracts/commerce-config.server";
import { getLogger } from "@rakazo/logging";
import type { Prisma } from "../../database/client.js";
import { rowLockClause } from "../../database/row-locks.js";
import { grantComputerCredits, orderMoneyKept } from "./credit-wallet.js";

/** Referral outcomes that already gave the inviter what a friend's trial is worth. */
const TRIAL_REWARDS = ["trial_extension", "trial_credits"];

/** What invites give in credits, or undefined where they give none. */
export function referralCreditTerms() {
  const config = prepaidConfig();
  const referral = config?.credits?.referral;
  if (!config?.creditCents || !config.credits || !referral) return undefined;
  return {
    ...referral,
    limit: config.trial.referralLimit ?? 1,
    giftMonths: config.credits.giftMonths,
    creditMicros: computerCreditMicros(config.creditCents),
  };
}

type ReferralCreditTerms = NonNullable<ReturnType<typeof referralCreditTerms>>;

function giftEnd(terms: ReferralCreditTerms, now: Date) {
  const end = new Date(now);
  end.setUTCMonth(end.getUTCMonth() + terms.giftMonths);
  return end;
}

async function gift(
  tx: Prisma.TransactionClient,
  terms: ReferralCreditTerms,
  input: { organizationId: string; credits: number; source: string; orderId?: string; now: Date },
) {
  const { credits, ...lot } = input;
  if (credits <= 0) return;
  await grantComputerCredits(tx, {
    ...lot,
    kind: "gift",
    amountMicros: credits * terms.creditMicros,
    expiresAt: giftEnd(terms, input.now),
  });
}

/** Holds the inviter's place while one friend is counted, so two friends cannot share the last. */
export async function lockReferrer(tx: Prisma.TransactionClient, inviterId: string) {
  await tx.$queryRaw`SELECT code FROM referral_codes WHERE "organizationId" = ${inviterId} ${rowLockClause("update")}`;
}

/**
 * Friends who already brought this inviter something, whether by a trial or by a plan. The gifts
 * are counted too, since a friend who deletes the organization takes the invite's record along.
 */
export async function rewardedFriends(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  inviterId: string,
  except = "",
) {
  const [friends] = await db.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count FROM (
      SELECT "organizationId" AS friend FROM referrals
      WHERE "referrerOrganizationId" = ${inviterId}
        AND "rewardedAt" IS NOT NULL
      UNION
      SELECT "organizationId" FROM phone_trial_grants WHERE "rewardedInviterId" = ${inviterId}
      UNION
      SELECT split_part(source, ':', 2) FROM computer_credit_lots
      WHERE "organizationId" = ${inviterId}
        AND (source LIKE 'friend-trial:%' OR source LIKE 'friend-plan:%')
    ) AS friends
    WHERE friend <> ${except}`;
  return friends?.count ?? 0;
}

/** Gives an inviter on a paid plan credits for a friend's trial; days would mean nothing to it. */
export async function giftFriendTrial(
  tx: Prisma.TransactionClient,
  terms: ReferralCreditTerms,
  input: { inviterId: string; friendId: string; now: Date },
) {
  await gift(tx, terms, {
    organizationId: input.inviterId,
    credits: terms.trial,
    source: `friend-trial:${input.friendId}`,
    now: input.now,
  });
}

/**
 * Settles an invite with the friend's first plan payment: the friend gets a welcome gift, and the
 * inviter is brought up to what a friend on that plan is worth in all. Part of the payment's
 * transaction, but a failure here never costs the payment: the next plan payment settles the
 * invite, still by the first plan. Returns the inviter when it was given credits.
 */
export async function rewardFriendPlan(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; orderId: string; now: Date },
): Promise<string | undefined> {
  const terms = referralCreditTerms();
  if (!terms) return undefined;
  const { organizationId, now } = input;
  await tx.$executeRaw`SAVEPOINT friend_plan_reward`;
  try {
    const [referral] = await tx.referral.updateManyAndReturn({
      where: { organizationId, purchaseRewardedAt: null },
      data: { purchaseRewardedAt: now },
      select: { referrerOrganizationId: true, outcome: true },
    });
    if (!referral) return undefined;
    // An earlier payment whose reward had to wait is still the one that counts.
    const first = await tx.billingOrder.findFirstOrThrow({
      where: { organizationId, status: "paid", credits: null },
      orderBy: [{ paidAt: "asc" }, { createdAt: "asc" }],
      select: { id: true, orderCode: true, tier: true },
    });
    const orderId = first.id;
    if (orderId !== input.orderId) {
      // A refund holds the same row, so it is either seen here or sees the gifts.
      await tx.$queryRaw`SELECT id FROM billing_orders WHERE id = ${orderId} ${rowLockClause("update")}`;
      const kept = await orderMoneyKept(tx, { id: orderId, code: first.orderCode });
      if (kept <= 0) return undefined;
    }
    await gift(tx, terms, {
      organizationId,
      credits: terms.friend ?? 0,
      source: `friend-welcome:${organizationId}`,
      orderId,
      now,
    });
    const inviterId = referral.referrerOrganizationId;
    const counted = TRIAL_REWARDS.includes(referral.outcome ?? "");
    await lockReferrer(tx, inviterId);
    if (!counted && (await rewardedFriends(tx, inviterId, organizationId)) >= terms.limit)
      return undefined;
    const worth = first.tier === "standard" ? terms.standard : terms.pro;
    const credits = worth - (counted ? terms.trial : 0);
    await gift(tx, terms, {
      organizationId: inviterId,
      credits,
      source: `friend-plan:${organizationId}`,
      orderId,
      now,
    });
    return credits > 0 ? inviterId : undefined;
  } catch (error) {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT friend_plan_reward`;
    getLogger().error("referral plan reward failed", error, { "billing.order_id": input.orderId });
    return undefined;
  }
}
