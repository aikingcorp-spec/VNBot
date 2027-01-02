// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import type { BackgroundJob, JobPublisher, TransactionalEmailProvider } from "@rakazo/adapter-kit";
import { RetryJobLaterError } from "@rakazo/adapter-kit";
import { prepaidTierTerms, vatBreakdown } from "@rakazo/contracts";
import { DAY_MS, deadlineSignal } from "@rakazo/core";
import type { BillingAccountingRecord, HeldLease, PrismaClient } from "@rakazo/db";
import {
  assertLeaseHeld,
  LeaseHeldError,
  orderFullyRefunded,
  Prisma,
  rowLockClause,
  runAsSystem,
  withLease,
} from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { z } from "zod";
import { emailNeverSent } from "../../email/email-provider.js";

const SEND_TIMEOUT_MS = 12_000;
const BACKUP_DELAY_MS = 20_000;
// The supported delivery service holds an idempotency key for 24 hours after acceptance.
const SAFE_REPLAY_MS = 23 * 60 * 60_000;
const REPEAT_LINE = "Có thể trùng với email trước.";
const DAILY = "billing-accounting:daily:";
/** Today and the days before it a stopped worker may have missed. */
const SUMMARY_DAYS = 7;
/** 08:00 in Vietnam. */
const summaryTime = (date: string) => new Date(`${date}T01:00:00Z`);
const VIETNAM = "Asia/Ho_Chi_Minh";
const dateTime = new Intl.DateTimeFormat("vi-VN", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: VIETNAM,
});
const day = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: VIETNAM });

function orderNotice(row: BillingAccountingRecord) {
  const amount = new Intl.NumberFormat("vi-VN", { style: "currency", currency: row.currency });
  const tax = row.vatRatePercent;
  const base = tax === null ? row.amountMinor : vatBreakdown(row.amountMinor, tax).base;
  const details = row.email
    ? [
        row.buyerName && `Tên người mua: ${row.buyerName}`,
        row.companyName && `Tên đơn vị: ${row.companyName}`,
        row.taxId && `Mã số thuế hoặc CCCD: ${row.taxId}`,
        row.address && `Địa chỉ: ${row.address}`,
        row.phone && `Số điện thoại: ${row.phone}`,
        `Email: ${row.email}`,
      ].filter(Boolean)
    : ["Khách không cung cấp thông tin"];
  return {
    subject:
      row.revision === 0
        ? `VNBot đã nhận thanh toán — ${row.orderCode}`
        : `VNBot cập nhật thông tin hóa đơn — ${row.orderCode}`,
    text: [
      `Mã đơn: ${row.orderCode}`,
      ...(row.revision ? [`Lần cập nhật: ${row.revision}`] : []),
      row.periodStartsAt
        ? `Gói: ${prepaidTierTerms(row.tier)?.name ?? row.tier} (${row.interval === "year" ? "năm" : "tháng"})`
        : "Nạp thêm credits",
      ...(row.periodStartsAt && row.periodEndsAt
        ? [
            `Thời hạn: ${dateTime.format(row.periodStartsAt)} – ${dateTime.format(row.periodEndsAt)}`,
          ]
        : []),
      `Trước VAT: ${amount.format(base)}`,
      `Thuế suất VAT: ${tax === null ? "—" : `${tax}%`}`,
      `Sau VAT: ${amount.format(row.amountMinor)}`,
      `Đã nhận: ${amount.format(row.receivedMinor)}`,
      `Thời gian thanh toán: ${dateTime.format(row.paidAt)}`,
      "",
      ...details,
    ].join("\n"),
  };
}

/** An order notice's key ends in the revision of the buyer's details it reports. */
const revisionOf = (key: string) => Number(key.slice(key.lastIndexOf(":") + 1));

function noticeJob(key: string, delay = 0): BackgroundJob {
  return {
    name: "billing.accounting_notice",
    payload: { key },
    replaceKey: key,
    availableAt: new Date(Date.now() + delay),
  };
}

export type AccountingNotices = NonNullable<ReturnType<typeof createAccountingNotices>>;

export function createAccountingNotices(
  {
    prisma,
    jobs,
    email,
  }: {
    prisma: PrismaClient;
    jobs: Pick<JobPublisher, "enqueue" | "enqueueIn" | "cancel">;
    email?: TransactionalEmailProvider;
  },
  rawRecipient: string | undefined,
) {
  const recipient = rawRecipient?.trim();
  if (!recipient) return undefined;
  if (!z.email().safeParse(recipient).success)
    throw new Error("BILLING_ACCOUNTING_EMAIL must be a single email address");

  const refunded = orderFullyRefunded(Prisma.sql`a."orderId"`, Prisma.sql`a."orderCode"`);

  async function queue(tx: Prisma.TransactionClient, orderId: string) {
    const [row] = await tx.$queryRaw<BillingAccountingRecord[]>`
      SELECT * FROM billing_accounting_records a
      WHERE "orderId" = ${orderId} AND "erasedAt" IS NULL AND NOT ${refunded}
        AND revision > COALESCE("notifiedRevision", -1)
      ${rowLockClause("update")}`;
    if (!row) return undefined;
    const key = `billing-accounting:${orderId}:${row.revision}`;
    const { subject, text } = orderNotice(row);
    await tx.$executeRaw`
      INSERT INTO billing_accounting_notices (key, "orderId", subject, body, recipient)
      VALUES (${key}, ${orderId}, ${subject}, ${text}, ${recipient})
      ON CONFLICT (key) DO NOTHING`;
    await jobs.enqueueIn(tx, noticeJob(key, BACKUP_DELAY_MS));
    await tx.$executeRaw`
      UPDATE billing_accounting_records SET "notifiedRevision" = ${row.revision}
      WHERE "orderId" = ${orderId}`;
    return key;
  }

  async function deliver({ key }: { key: string }) {
    await runAsSystem("deliver accounting email", async () => {
      // One mail of an order at a time, so an older revision never lands after a newer one.
      const lease = key.startsWith(DAILY) ? key : key.slice(0, key.lastIndexOf(":"));
      try {
        await withLease(prisma, lease, { ttlMs: 60_000 }, (held) => send(key, held));
      } catch (error) {
        if (!(error instanceof LeaseHeldError && error.key === lease)) throw error;
        throw new RetryJobLaterError(BACKUP_DELAY_MS, { held: true });
      }
    });
  }

  async function send(key: string, lease: HeldLease) {
    const [notice] = await prisma.$queryRaw<
      {
        subject: string;
        body: string;
        firstDeliveryAt: Date | null;
        siblings: string[];
        obsolete: boolean;
      }[]
    >`
      SELECT subject, body, "firstDeliveryAt", EXISTS (
        SELECT 1 FROM billing_accounting_records a WHERE a."orderId" = n."orderId"
          AND (${refunded} OR a.revision > ${key.startsWith(DAILY) ? 0 : revisionOf(key)})
      ) AS obsolete, ARRAY(
        SELECT key FROM billing_accounting_notices WHERE "orderId" = n."orderId"
      ) AS siblings
      FROM billing_accounting_notices n WHERE key = ${key} AND body IS NOT NULL`;
    if (!notice) return;
    if (
      notice.obsolete ||
      notice.siblings.some((sibling) => revisionOf(sibling) > revisionOf(key))
    ) {
      // A refund or a newer revision makes the queued notice obsolete.
      await prisma.$executeRaw`
        UPDATE billing_accounting_notices SET body = NULL, recipient = NULL WHERE key = ${key}`;
      return;
    }
    if (!email) throw new Error("Accounting email requires an outbound email provider");
    // Past this age the provider no longer recognizes a repeat, and SMTP never does. Accounting
    // can ignore a second copy with the same order code, but not a payment it never heard about.
    const mayRepeat =
      notice.firstDeliveryAt !== null &&
      (!email.describe().capabilities.idempotentSend ||
        Date.now() - notice.firstDeliveryAt.getTime() > SAFE_REPLAY_MS);
    await prisma.$executeRaw`
      UPDATE billing_accounting_notices
      SET "firstDeliveryAt" = COALESCE("firstDeliveryAt", statement_timestamp())
      WHERE key = ${key} AND body IS NOT NULL`;
    try {
      await email.send(
        {
          to: recipient!,
          subject: notice.subject,
          text: mayRepeat ? `${notice.body}\n\n${REPEAT_LINE}` : notice.body,
        },
        mayRepeat ? `${key}:repeat` : key,
        deadlineSignal(SEND_TIMEOUT_MS, lease.signal),
      );
    } catch (error) {
      // Mail that certainly never left was no delivery, so it does not age this notice.
      if (!notice.firstDeliveryAt && emailNeverSent(error))
        await prisma.$executeRaw`
          UPDATE billing_accounting_notices SET "firstDeliveryAt" = NULL WHERE key = ${key}`;
      // A transport error can quote a recipient or message text.
      throw new Error("Accounting email delivery failed");
    }
    await prisma.$transaction(async (tx) => {
      await assertLeaseHeld(tx, lease);
      await tx.$executeRaw`
        UPDATE billing_accounting_notices SET "sentAt" = statement_timestamp(),
          body = NULL, recipient = NULL WHERE key = ${key}`;
    });
  }

  function kick(key: string | undefined) {
    if (!key) return;
    void bestEffort(
      "send accounting notice after commit",
      (async () => {
        try {
          await deliver({ key });
        } catch (error) {
          if (!(error instanceof RetryJobLaterError)) await jobs.enqueue(noticeJob(key));
          throw error;
        }
        await jobs.cancel(key);
      })(),
    );
  }

  async function catchUp() {
    await runAsSystem(
      "schedule notices for transfers settled by the previous release",
      async () => {
        const orders = await prisma.$queryRaw<{ orderId: string }[]>`
        SELECT "orderId" FROM billing_accounting_records a
        WHERE NOT ${refunded} AND revision > COALESCE("notifiedRevision", -1) AND "erasedAt" IS NULL
        ORDER BY "paidAt", "orderId" LIMIT 100`;
        for (const { orderId } of orders)
          kick(await prisma.$transaction((tx) => queue(tx, orderId)));
      },
    );
  }

  /** Writes the list for each day whose 08:00 has passed, the ones a stopped worker missed too. */
  async function summary(scheduledAt = new Date()) {
    const due = await runAsSystem("read the last daily prepaid invoice summary", async () => {
      const [known] = await prisma.$queryRaw<{ last: string | null; first: Date | null }[]>`
        SELECT (
          SELECT max(substr(key, ${DAILY.length + 1}::int)) FROM billing_accounting_notices
          WHERE key LIKE ${`${DAILY}____-__-__`}
        ) AS last, (SELECT min("paidAt") FROM billing_accounting_records) AS first`;
      // Before any list was written, the first paid order says how far back there is one to write.
      const missed = (date: string) =>
        known?.last ? date > known.last : known?.first ? date >= day.format(known.first) : false;
      return Array.from({ length: SUMMARY_DAYS }, (_, back) =>
        day.format(new Date(scheduledAt.getTime() - back * DAY_MS)),
      )
        .filter((date, back) => back === 0 || missed(date))
        .filter((date) => scheduledAt >= summaryTime(date))
        .reverse();
    });
    for (const date of due) await summarize(date);
  }

  async function summarize(date: string) {
    const key = `${DAILY}${date}`;
    const summaryAt = summaryTime(date);
    const queued = await runAsSystem("schedule the daily prepaid invoice summary", () =>
      prisma.$transaction(async (tx) => {
        const inserted = await tx.$executeRaw`
          INSERT INTO billing_accounting_notices (key, subject, body, recipient)
          SELECT ${key}, ${`VNBot — Đơn chờ xuất hóa đơn ngày ${date}`},
            COALESCE(string_agg("orderCode" || ' · ' || "amountMinor" || ' ' || upper(currency),
              chr(10) ORDER BY "paidAt", "orderId"), 'Không có đơn chờ xuất hóa đơn.'), ${recipient}
          FROM billing_accounting_records a
          WHERE "paidAt" <= ${summaryAt} AND ("issuedAt" IS NULL OR "issuedAt" > ${summaryAt})
            AND NOT ${refunded}
          ON CONFLICT (key) DO NOTHING`;
        if (inserted) await jobs.enqueueIn(tx, noticeJob(key, BACKUP_DELAY_MS));
        return inserted;
      }),
    );
    if (queued) kick(key);
  }

  /** Queues again what an outage outlasted; a job that is still waiting keeps its place. */
  async function requeue() {
    const waiting = await runAsSystem(
      "find accounting mail without a delivery",
      () =>
        prisma.$queryRaw<{ key: string }[]>`
        SELECT key FROM billing_accounting_notices WHERE body IS NOT NULL ORDER BY key LIMIT 100`,
    );
    for (const { key } of waiting)
      await jobs.enqueue({ ...noticeJob(key, BACKUP_DELAY_MS), keepExisting: true });
  }

  async function reconcile() {
    await summary();
    await catchUp();
    await requeue();
  }

  return { queue, kick, deliver, summary, reconcile };
}
