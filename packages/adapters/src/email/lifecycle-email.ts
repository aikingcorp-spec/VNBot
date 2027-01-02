import type {
  BackgroundJobPayloads,
  JobPublisher,
  ProductAnalytics,
  TransactionalEmailProvider,
} from "@rakazo/adapter-kit";
import { lifecycleEmailJob } from "@rakazo/adapter-kit";
import type { LifecycleEmailKind } from "@rakazo/contracts";
import { ActorSchema } from "@rakazo/contracts";
import { DAY_MS } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  claimProductEmail,
  effectiveBillingStatus,
  grantModelCredit,
  hasBillingAccess,
  isOwnerRole,
  LeaseHeldError,
  modelCreditGrantId,
  prepaidRetentionEndsAt,
  withLease,
} from "@rakazo/db";
import { getLogger } from "@rakazo/logging";

/** No person gets two of our mails closer together than this, whichever kinds they are. */
export const LIFECYCLE_EMAIL_GAP_MS = DAY_MS;
/** Maximum window before expiry during which a scheduled plan-expiry reminder is still relevant. */
const PLAN_EXPIRY_WINDOW_MS = 4 * DAY_MS;

/** No use for this long means a person has gone quiet. */
export const QUIET_AFTER_MS = 3 * DAY_MS;

/** The mails about a new plan stop being checked for this long after it starts. */
const NEW_PLAN_MS = 30 * DAY_MS;

type LifecycleEmailJobMessage = BackgroundJobPayloads["email.lifecycle"]["message"];
type LifecycleEmailJob = BackgroundJobPayloads["email.lifecycle" | "email.plan_expiry"];
type Target = Pick<BackgroundJobPayloads["email.lifecycle"], "organizationId" | "userId">;

/**
 * Whether each mail still applies when its job fires; the facts may have changed since it was
 * scheduled. A date means not yet: the job looks again then. A new lifecycle mail adds its kind
 * to `LIFECYCLE_EMAIL_KINDS` and its check here.
 */
const STILL_WANTED: Record<
  LifecycleEmailKind,
  (prisma: PrismaClient, target: Target & { claimKey?: string }) => Promise<boolean | Date>
> = {
  "model-credit": needsModelConnection,
  "agent-import": hasImportedNothing,
  "first-job": hasNotTried,
  "getting-started": async (prisma, target) =>
    (await hasNotTried(prisma, target)) && !(await isPersonalUse(prisma, target)),
  "unfinished-checkout": hasNotStarted,
  "checkout-help": async (prisma, target) =>
    (await hasNotStarted(prisma, target)) && !(await isPersonalUse(prisma, target)),
  "went-quiet": hasGoneQuiet,
  "first-schedule": hasNothingScheduled,
  "two-weeks": isPayingAndActive,
  "plan-ended": planJustEnded,
  "plan-expiry": prepaidPlanExpiringSoon,
};

/**
 * A paid or trialing own-key plan with no model connected, by its owner or for the whole
 * organization. Hosted credits need no connection, so an organization funded by them is left
 * alone.
 */
async function needsModelConnection(prisma: PrismaClient, target: Target): Promise<boolean> {
  const [organization, connection] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: target.organizationId },
      select: {
        billing: {
          select: {
            status: true,
            prepaid: true,
            trialEndsAt: true,
            currentPeriodEndsAt: true,
            creditAmountCents: true,
          },
        },
        modelCredits: {
          select: {
            mode: true,
            balanceMicros: true,
            lots: {
              where: { id: modelCreditGrantId(target.organizationId), usedMicros: { gt: 0n } },
              select: { id: true },
            },
          },
        },
        modelConnections: { select: { id: true }, take: 1 },
      },
    }),
    prisma.userModelCredential.findFirst({
      where: { userId: target.userId },
      select: { id: true },
    }),
  ]);
  if (!organization?.billing || connection || organization.modelConnections.length > 0)
    return false;
  if (
    organization.billing.prepaid ||
    !hasBillingAccess(effectiveBillingStatus(organization.billing)) ||
    organization.billing.creditAmountCents
  )
    return false;
  const credits = organization.modelCredits;
  if (credits?.lots.length) return false;
  if (credits?.mode === "byok") return true;
  return credits?.mode !== "credits" && (credits?.balanceMicros ?? 0n) <= 0n;
}

/** A plan that is still running whose owner has imported no agent yet. */
async function hasImportedNothing(prisma: PrismaClient, target: Target): Promise<boolean> {
  const [organization, imported] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: target.organizationId },
      select: {
        billing: {
          select: {
            status: true,
            prepaid: true,
            trialEndsAt: true,
            currentPeriodEndsAt: true,
          },
        },
      },
    }),
    prisma.agentImport.findFirst({ where: { userId: target.userId }, select: { id: true } }),
  ]);
  return (
    Boolean(
      organization?.billing && hasBillingAccess(effectiveBillingStatus(organization.billing)),
    ) && !imported
  );
}

/** The last time a person used a bot; a new bot's own greeting is not use. */
async function lastUsedAt(prisma: PrismaClient, { userId }: Target): Promise<number | null> {
  const run = await prisma.run.findFirst({
    where: { userId, trigger: { not: "created" } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  return run?.createdAt.getTime() ?? null;
}

function planOf(prisma: PrismaClient, { organizationId }: Target) {
  return prisma.billingAccount.findUnique({
    where: { organizationId },
    select: {
      status: true,
      prepaid: true,
      trialEndsAt: true,
      currentPeriodEndsAt: true,
      subscribedAt: true,
      paidAt: true,
      endedAt: true,
    },
  });
}

/** Neither a plan, now or before, nor any use of a bot. */
async function hasNotStarted(prisma: PrismaClient, target: Target): Promise<boolean> {
  const [plan, usedAt] = await Promise.all([planOf(prisma, target), lastUsedAt(prisma, target)]);
  return !plan?.subscribedAt && usedAt === null;
}

/** Not started, and no checkout opened either: opening one has mails of its own. */
async function hasNotTried(prisma: PrismaClient, target: Target): Promise<boolean> {
  const [notStarted, account] = await Promise.all([
    hasNotStarted(prisma, target),
    // Opening a checkout is what first creates the billing account.
    planOf(prisma, target),
  ]);
  return notStarted && !account;
}

async function isPersonalUse(prisma: PrismaClient, { userId }: Target): Promise<boolean> {
  const survey = await prisma.signupSurvey.findUnique({
    where: { userId },
    select: { use: true },
  });
  return survey?.use === "personal";
}

/** A running plan's status and its owner's last use, while the plan is still new. */
async function newPlan(prisma: PrismaClient, target: Target) {
  const [plan, usedAt] = await Promise.all([planOf(prisma, target), lastUsedAt(prisma, target)]);
  if (!plan?.subscribedAt || !hasBillingAccess(effectiveBillingStatus(plan))) return null;
  if (plan.subscribedAt.getTime() < Date.now() - NEW_PLAN_MS) return null;
  return { ...plan, usedAt, active: usedAt !== null && usedAt > Date.now() - QUIET_AFTER_MS };
}

const tomorrow = () => new Date(Date.now() + DAY_MS);

/** On a new plan, used before, and not for a while. */
async function hasGoneQuiet(prisma: PrismaClient, target: Target): Promise<boolean | Date> {
  const plan = await newPlan(prisma, target);
  if (!plan) return false;
  if (plan.usedAt === null) return tomorrow();
  return plan.active ? new Date(plan.usedAt + QUIET_AFTER_MS) : true;
}

/** On a new plan and in use, with nothing on a schedule. Waits while its owner is quiet. */
async function hasNothingScheduled(prisma: PrismaClient, target: Target): Promise<boolean | Date> {
  const [plan, routine] = await Promise.all([
    newPlan(prisma, target),
    prisma.routine.findFirst({
      where: { space: { organizationId: target.organizationId } },
      select: { id: true },
    }),
  ]);
  if (!plan || routine) return false;
  return plan.active || tomorrow();
}

/** On a new plan that has been paid for, and in use. Waits out a longer trial or a quiet owner. */
async function isPayingAndActive(prisma: PrismaClient, target: Target): Promise<boolean | Date> {
  const plan = await newPlan(prisma, target);
  if (!plan) return false;
  return (plan.active && plan.status === "active" && plan.paidAt !== null) || tomorrow();
}

/** The mail says the plan ended yesterday, so a job that runs later than that is dropped. */
async function planJustEnded(prisma: PrismaClient, target: Target): Promise<boolean> {
  const plan = await planOf(prisma, target);
  return (
    plan?.status === "canceled" &&
    plan.endedAt !== null &&
    plan.endedAt.getTime() > Date.now() - 2 * DAY_MS
  );
}

/** The owner to write to, or null when they left, opted out, or the organization is going. */
async function recipient(prisma: PrismaClient, target: Target) {
  const [user, deleting] = await Promise.all([
    prisma.user.findFirst({
      where: {
        id: target.userId,
        emailVerified: true,
        marketingEmailOptOutAt: null,
        deactivatedAt: null,
      },
      select: {
        name: true,
        email: true,
        members: { where: { organizationId: target.organizationId }, select: { role: true } },
      },
    }),
    prisma.space.findFirst({
      where: { organizationId: target.organizationId, isDefault: true, deletingAt: { not: null } },
      select: { id: true },
    }),
  ]);
  if (!user || deleting || !user.members.some(({ role }) => isOwnerRole(role))) return null;
  return ActorSchema.shape.email.safeParse(user.email).success ? user : null;
}

/**
 * Answers the `email.lifecycle` job: sends the mail if it still applies, at most once per person
 * and kind (or per `claimKey` when supplied). A mail due within the gap of the person's last one
 * moves to the gap's end instead, so a person's mails form one sequence in the order they come due.
 */
export function createLifecycleEmailSender(deps: {
  /** The kinds whose copy the deployment supplies; a job for another kind is dropped. */
  kinds: readonly LifecycleEmailKind[];
  prisma: PrismaClient;
  email: TransactionalEmailProvider;
  jobs: Pick<JobPublisher, "enqueue">;
  renderExpiry?: (
    user: { email: string; name: string },
    activity: {
      day: number;
      replies: number;
      completed: number;
      trial?: boolean;
      retentionEndsAt?: Date;
    },
  ) => Promise<LifecycleEmailJobMessage>;
  analytics?: ProductAnalytics;
}): (job: LifecycleEmailJob) => Promise<void> {
  const { prisma } = deps;
  return async (job) => {
    if ("day" in job) {
      if (!deps.kinds.includes(job.kind) || !deps.renderExpiry) return;
      const { organizationId, orderId, day } = job;
      const period = await expiringPeriod(prisma, job);
      if (!period) return;
      const { billing, trial, startsAt, endsAt, due } = period;
      const end = endsAt.getTime();
      const members = await prisma.member.findMany({
        where: { organizationId, role: { contains: "owner" } },
        orderBy: { createdAt: "asc" },
        select: { role: true, userId: true },
      });
      const owner = members.find((member) => isOwnerRole(member.role));
      if (!owner) return;
      const user = await recipient(prisma, { organizationId, userId: owner.userId });
      if (!user) return;
      if (
        day === -3 &&
        (await prisma.emailSend.findFirst({
          where: {
            userId: owner.userId,
            kind: `plan-expiry:${endsAt.toISOString().slice(0, 10)}`,
          },
          select: { kind: true },
        }))
      )
        return;
      const window = { gte: startsAt, lt: new Date(Math.min(due, end)) };
      const [completed, replies] = await Promise.all([
        prisma.run.count({
          where: { space: { organizationId }, status: "completed", completedAt: window },
        }),
        prisma.message.count({
          where: {
            thread: { space: { organizationId } },
            role: { in: ["bot", "assistant"] },
            createdAt: window,
          },
        }),
      ]);
      const retentionDeadline = prepaidRetentionEndsAt(billing);
      const message = await deps.renderExpiry(user, {
        day,
        replies,
        completed,
        ...(trial && { trial: true }),
        ...(retentionDeadline && { retentionEndsAt: retentionDeadline }),
      });
      // The receipt belongs to the order, even when ownership transfers between attempts.
      const source = trial
        ? `trial-end:${organizationId}:${endsAt.toISOString()}`
        : `plan-expiry:${orderId}:${day}`;
      try {
        await withLease(prisma, source, { ttlMs: 60000 }, async () => {
          if (
            await prisma.billingAuditEvent.findUnique({ where: { source }, select: { id: true } })
          )
            return;
          // A payment or an invite reward can land while the mail renders.
          if (!(await expiringPeriod(prisma, job))) return;
          const record = () =>
            prisma.billingAuditEvent.create({
              data: {
                source,
                organizationId,
                kind: "prepaid_reminder",
                details: job.trialEndsAt ? { trialEndsAt: job.trialEndsAt, day } : { orderId, day },
              },
            });
          const canReplay = deps.email.describe().capabilities.idempotentSend;
          // SMTP has no idempotency protocol. An ambiguous acceptance must never send twice.
          if (!canReplay) await record();
          await deps.email.send({ ...message, to: user.email }, source);
          if (canReplay) await record();
        });
      } catch (error) {
        if (!(error instanceof LeaseHeldError && error.key === source)) throw error;
      }
      return;
    }
    const { kind, userId } = job;
    if (!deps.kinds.includes(kind)) return;
    const user = await recipient(prisma, job);
    if (!user) return;
    const wanted = await STILL_WANTED[kind](prisma, job);
    if (!wanted) return;
    if (wanted instanceof Date) {
      await deps.jobs.enqueue(lifecycleEmailJob(job, wanted));
      return;
    }
    // The mail announces the one-time credit, so it goes only with it. The grant is keyed to the
    // organization, so a retry or a mail moved past the gap gives nothing twice.
    if (kind === "model-credit") {
      const grant = await grantModelCredit(prisma, {
        organizationId: job.organizationId,
        ownerUserId: userId,
      });
      if (grant === "ineligible") return;
      if (grant === "granted") deps.analytics?.capture(userId, { name: "model_credit_granted" });
    }
    const claim = await claimProductEmail(
      prisma,
      { userId, kind: job.claimKey ?? kind },
      LIFECYCLE_EMAIL_GAP_MS,
    );
    if (claim === "skip") return;
    if (claim !== "claimed") {
      await deps.jobs.enqueue(lifecycleEmailJob(job, claim.clearAt));
      return;
    }
    // Claimed before sending: a delivery that may have gone out is never repeated.
    try {
      await deps.email.send({ ...job.message, to: user.email });
    } catch (error) {
      getLogger().error("lifecycle email delivery failed", error, { "email.kind": kind });
      return;
    }
    deps.analytics?.capture(userId, { name: "lifecycle_email_sent", email: kind });
  };
}

/** The prepaid period a dated reminder is about, while that date still holds and is due. */
async function expiringPeriod(
  prisma: PrismaClient,
  { organizationId, orderId, trialEndsAt, day }: BackgroundJobPayloads["email.plan_expiry"],
) {
  const order = orderId
    ? await prisma.billingOrder.findFirst({
        where: { id: orderId, organizationId, status: "paid", supersededAt: null },
        select: { periodEndsAt: true, periodStartsAt: true },
      })
    : null;
  const billing = await prisma.billingAccount.findUnique({
    where: { organizationId },
    select: {
      prepaid: true,
      status: true,
      paidAt: true,
      trialEndsAt: true,
      currentPeriodStartsAt: true,
      currentPeriodEndsAt: true,
      retentionEndsAt: true,
    },
  });
  if (!billing?.prepaid) return null;
  const trial = Boolean(trialEndsAt);
  if (
    trial &&
    (billing.paidAt ||
      billing.status !== "trialing" ||
      billing.trialEndsAt?.toISOString() !== trialEndsAt)
  )
    return null;
  const startsAt = trial ? billing.currentPeriodStartsAt : order?.periodStartsAt;
  const endsAt = trial ? billing.trialEndsAt : order?.periodEndsAt;
  if (!endsAt || !startsAt || billing.currentPeriodEndsAt?.getTime() !== +endsAt) return null;
  const due = endsAt.getTime() + day * DAY_MS;
  if (Date.now() < due || Date.now() >= due + DAY_MS) return null;
  return { billing, trial, startsAt, endsAt, due };
}

async function prepaidPlanExpiringSoon(
  prisma: PrismaClient,
  target: Target & { claimKey?: string },
): Promise<boolean> {
  const organization = await prisma.organization.findUnique({
    where: { id: target.organizationId },
    select: {
      billing: {
        select: {
          status: true,
          prepaid: true,
          trialEndsAt: true,
          currentPeriodEndsAt: true,
        },
      },
    },
  });
  const billing = organization?.billing;
  if (!billing?.prepaid) return false;
  const now = new Date();
  if (!hasBillingAccess(effectiveBillingStatus(billing, now))) return false;
  const endsAt = billing.status === "trialing" ? billing.trialEndsAt : billing.currentPeriodEndsAt;
  if (!endsAt) return false;
  // The copy names the date in the claim key, so a reminder for a moved end date is wrong.
  const announced = /^plan-expiry:(\d{4}-\d{2}-\d{2})$/.exec(target.claimKey ?? "")?.[1];
  if (announced && announced !== endsAt.toISOString().slice(0, 10)) return false;
  // Paid orders have their own dated jobs. A previously queued trial/legacy mail must
  // not arrive alongside a reminder for an order that now covers this expiry.
  if (
    await prisma.billingOrder.findFirst({
      where: {
        organizationId: target.organizationId,
        status: "paid",
        supersededAt: null,
        periodEndsAt: endsAt,
      },
      select: { id: true },
    })
  )
    return false;
  const remainingMs = endsAt.getTime() - now.getTime();
  return remainingMs > 0 && remainingMs <= PLAN_EXPIRY_WINDOW_MS;
}
