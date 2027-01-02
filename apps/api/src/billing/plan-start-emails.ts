import type { BillingSubscriptionSnapshot } from "@rakazo/adapter-kit";
import { QUIET_AFTER_MS } from "@rakazo/adapters";
import { retry } from "@rakazo/core";
import type { BillingAccount } from "@rakazo/db";
import { hasBillingAccess, needsBillingPortal } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import type { ScheduleLifecycleEmail } from "../email/lifecycle-email.js";
import {
  AGENT_IMPORT_EMAIL_DELAY_MS,
  FIRST_SCHEDULE_EMAIL_DELAY_MS,
  MODEL_CONNECTION_EMAIL_DELAY_MS,
  PLAN_ENDED_EMAIL_DELAY_MS,
  PLAN_EXPIRY_REMINDER_LEAD_MS,
  TWO_WEEKS_EMAIL_DELAY_MS,
} from "../email/lifecycle-email.js";

/**
 * The mails a plan's start queues for its owner. Concurrent syncs that both see the start queue
 * the same keyed jobs. Scheduling is outside the billing snapshot's transaction, so a brief
 * queue outage is ridden out here and a failure never stops the sync.
 */
export async function schedulePlanStartEmails(
  deps: {
    schedule?: ScheduleLifecycleEmail;
    modelCredits: boolean;
    ownerUserId: (organizationId: string) => Promise<string | undefined>;
  },
  organizationId: string,
  live: BillingSubscriptionSnapshot,
): Promise<void> {
  const { schedule } = deps;
  if (!schedule) return;
  // The owner is looked up inside the guarded call: a failed read must not stop the sync either.
  const queue = (kind: Parameters<ScheduleLifecycleEmail>[0], delayMs: number) =>
    bestEffort(
      `schedule the ${kind} email`,
      retry(
        async () => {
          const userId = await deps.ownerUserId(organizationId);
          if (userId)
            await schedule(kind, { organizationId, userId }, dueAfterStart(live, delayMs));
        },
        { attempts: 3 },
      ),
    );
  // Remind trial owners about unused starter credits. Plans without a trial
  // still get their one-time grant at reminder time.
  if (deps.modelCredits && live.byokPlan && !live.creditAmountCents)
    await queue("model-credit", MODEL_CONNECTION_EMAIL_DELAY_MS);
  // Two days into any plan its owner is shown how to bring an assistant over, unless they
  // already have: a day after the model reminder, so the two never arrive together.
  await queue("agent-import", AGENT_IMPORT_EMAIL_DELAY_MS);
  // Each of these looks at how the plan is used when it comes due, and waits if it is too early.
  await queue("went-quiet", QUIET_AFTER_MS);
  await queue("first-schedule", FIRST_SCHEDULE_EMAIL_DELAY_MS);
  await queue("two-weeks", TWO_WEEKS_EMAIL_DELAY_MS);
}

/** Queues the mail for the day after a plan ends, when a sync first records the end. */
export async function schedulePlanEndedEmail(
  deps: {
    schedule?: ScheduleLifecycleEmail;
    ownerUserId: (organizationId: string) => Promise<string | undefined>;
  },
  previous: Pick<BillingAccount, "organizationId" | "status" | "subscriptionId">,
  live: BillingSubscriptionSnapshot,
): Promise<void> {
  const { schedule } = deps;
  const { organizationId, status } = previous;
  if (
    !schedule ||
    live.status !== "canceled" ||
    live.subscriptionId !== previous.subscriptionId ||
    !(hasBillingAccess(status) || needsBillingPortal(status))
  )
    return;
  const endedAt = live.endedAt?.getTime() ?? Date.now();
  await bestEffort(
    "schedule the plan-ended email",
    retry(
      async () => {
        const userId = await deps.ownerUserId(organizationId);
        if (userId)
          await schedule(
            "plan-ended",
            { organizationId, userId },
            new Date(endedAt + PLAN_ENDED_EMAIL_DELAY_MS),
          );
      },
      { attempts: 3 },
    ),
  );
}

/**
 * Queues (or reschedules on renewal) the prepaid plan-expiry reminder a few days before `expiresAt`.
 * Uses a per-expiry-date claim key so renewals in later periods still get their own reminder.
 */
export async function schedulePlanExpiryReminder(
  deps: {
    schedule?: ScheduleLifecycleEmail;
    ownerUserId: (organizationId: string) => Promise<string | undefined>;
  },
  organizationId: string,
  input: { expiresAt: Date; tierName?: string },
): Promise<void> {
  const { schedule } = deps;
  if (!schedule) return;
  const now = Date.now();
  if (input.expiresAt.getTime() <= now) return;
  const targetMs = input.expiresAt.getTime() - PLAN_EXPIRY_REMINDER_LEAD_MS;
  const dueAt = new Date(Math.max(targetMs, now));
  const claimKey = `plan-expiry:${input.expiresAt.toISOString().slice(0, 10)}`;
  await bestEffort(
    "schedule the plan-expiry email",
    retry(
      async () => {
        const userId = await deps.ownerUserId(organizationId);
        if (userId) {
          await schedule("plan-expiry", { organizationId, userId }, dueAt, {
            claimKey,
            expiresAt: input.expiresAt,
            tierName: input.tierName,
          });
        }
      },
      { attempts: 3 },
    ),
  );
}

/**
 * From the plan's own start, so every sync that sees it names the same time. A start recorded
 * later than the delay still leaves the owner the whole delay.
 */
function dueAfterStart(live: BillingSubscriptionSnapshot, delayMs: number): Date {
  const now = Date.now();
  const fromStart = (live.currentPeriodStartsAt?.getTime() ?? now) + delayMs;
  return new Date(fromStart > now ? fromStart : now + delayMs);
}
