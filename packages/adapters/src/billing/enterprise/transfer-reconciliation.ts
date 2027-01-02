// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import type {
  BillingPrepaidTransfer,
  BillingProvider,
  JobPublisher,
  RealtimeFanout,
} from "@rakazo/adapter-kit";
import {
  computerAllowanceCheckJob,
  lifecycleEmailJob,
  PREPAID_REMINDER_DAYS,
  prepaidPeriodJob,
} from "@rakazo/adapter-kit";
import type { Prisma, PrismaClient } from "@rakazo/db";
import {
  assertLeaseHeld,
  LeaseHeldError,
  publishOrganizationChange,
  recordPrepaidTransfer,
  runAsSystem,
  withLease,
} from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";

import type { AccountingNotices } from "./accounting-notices.js";

/** Fires the post-credit-addition hook without failing the billing call. */
export async function notifyCreditsAdded(
  organizationId: string,
  onCreditsAdded?: (organizationId: string) => Promise<void> | void,
): Promise<void> {
  if (onCreditsAdded) {
    await bestEffort(
      "resume paused routines",
      Promise.resolve().then(() => onCreditsAdded(organizationId)),
    );
  }
}

interface TransferSettlement {
  prisma: PrismaClient;
  provider: BillingProvider;
  jobs?: Pick<JobPublisher, "enqueueIn">;
  realtime?: RealtimeFanout;
  accountingNotices?: AccountingNotices;
  onCreditsAdded?: (organizationId: string) => Promise<void> | void;
}

export async function queuePrepaidComputerChecks(
  jobs: Pick<JobPublisher, "enqueueIn">,
  tx: Prisma.TransactionClient,
  organizationId: string,
) {
  const computers = await tx.computer.findMany({
    where: { state: "running", space: { organizationId } },
    select: { id: true },
  });
  for (const { id } of computers) await jobs.enqueueIn(tx, computerAllowanceCheckJob(id));
}

export async function queuePrepaidReminders(
  jobs: Pick<JobPublisher, "enqueueIn">,
  tx: Prisma.TransactionClient,
  { organizationId, orderId, endsAt }: { organizationId: string; orderId: string; endsAt: Date },
) {
  for (const day of PREPAID_REMINDER_DAYS)
    await jobs.enqueueIn(
      tx,
      lifecycleEmailJob(
        { kind: "plan-expiry", organizationId, orderId, day },
        new Date(endsAt.getTime() + day * 86400000),
      ),
    );
}

export async function settleIncomingTransfer(
  deps: TransferSettlement,
  transfer: BillingPrepaidTransfer,
  /** The recorded transfer an operator matched to an order by hand; see recordPrepaidTransfer. */
  unmatchedPaymentId?: string,
) {
  const { prisma, provider, jobs, realtime, accountingNotices } = deps;
  let noticeKey: string | undefined;
  const result = await recordPrepaidTransfer(prisma, {
    provider: provider.describe().id,
    transfer,
    ...(unmatchedPaymentId && { unmatchedPaymentId }),
    ...(accountingNotices && {
      async scheduleAccountingNotice(tx, orderId) {
        noticeKey = await accountingNotices.queue(tx, orderId);
      },
    }),
    ...(jobs
      ? {
          async schedulePeriodDeadlines(tx, { organizationId, orderId, endsAt }) {
            // An upgrade may change both the allowance and the paid-through date while a machine is up.
            await queuePrepaidComputerChecks(jobs, tx, organizationId);
            await queuePrepaidReminders(jobs, tx, { organizationId, orderId, endsAt });
          },
          scheduleOrderStart: (tx, start) =>
            jobs.enqueueIn(
              tx,
              prepaidPeriodJob(
                { organizationId: start.organizationId, orderId: start.orderId },
                start.startsAt,
              ),
            ),
        }
      : {}),
  });
  if (result.granted) accountingNotices?.kick(noticeKey);
  if (
    result.outcome === "credits" ||
    (result.outcome === "applied" && result.periodStartsAt.getTime() <= Date.now())
  ) {
    await notifyCreditsAdded(result.organizationId, deps.onCreditsAdded);
  }
  if (
    result.organizationId &&
    (result.granted || result.outcome === "underpaid" || result.outcome === "duplicate_order")
  )
    await publishOrganizationChange(prisma, realtime, result.organizationId);
  if (result.outcome === "applied" && result.inviterId)
    await publishOrganizationChange(prisma, realtime, result.inviterId);
  return result;
}

export function createTransferReconciliationJob(deps: TransferSettlement, signal?: AbortSignal) {
  const { prisma, provider } = deps;
  const feed = provider.incomingTransfers;
  if (!feed) return undefined;
  const { key } = feed;
  return () =>
    runAsSystem("reconcile prepaid transfers", async () => {
      try {
        await withLease(
          prisma,
          "billing-transfer:" + key,
          { ttlMs: 60000, ...(signal && { signal }) },
          async (lease) => {
            const saved = await prisma.billingTransferCursor.upsert({
              where: { key },
              create: { key, since: new Date(Date.now() - 2 * 86400000) },
              update: {},
            });
            const cursor = await feed.read({ ...saved, signal: lease.signal }, async (transfer) => {
              lease.signal.throwIfAborted();
              await settleIncomingTransfer(deps, transfer);
            });
            if (cursor !== saved.cursor)
              await prisma.$transaction(async (tx) => {
                await assertLeaseHeld(tx, lease);
                await tx.billingTransferCursor.update({ where: { key }, data: { cursor } });
              });
          },
        );
      } catch (error) {
        if (!(error instanceof LeaseHeldError && error.key === "billing-transfer:" + key))
          throw error;
      }
    });
}
