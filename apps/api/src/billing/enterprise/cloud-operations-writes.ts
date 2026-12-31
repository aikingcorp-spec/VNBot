// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { CloudOperationsGrantRole } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { runAsSystem } from "@rakazo/db";
import type { OperationsBrowser } from "../../auth/enterprise/cloud-operations-security.js";
import {
  operationsIdentityLock,
  readOperationsConfirmation,
  replaceOperationsCode,
} from "../../auth/enterprise/cloud-operations-security.js";
import { markInvoiceIssued } from "./invoice-details.js";

export async function setCloudOperationsGrant(
  prisma: PrismaClient,
  browser: OperationsBrowser,
  email: string,
  role: CloudOperationsGrantRole | null,
) {
  const target = email.toLowerCase();
  return runAsSystem("server admin manages a Cloud operations grant", () =>
    prisma.$transaction(async (tx) => {
      // A grant may not have a row to lock yet. Serialize changes to this email.
      await operationsIdentityLock(tx, target);
      if (!(await readOperationsConfirmation(tx, browser, new Date())))
        throw new ClientError(
          "FORBIDDEN",
          "Hãy xác nhận khóa truy cập để tiếp tục.",
          "CLOUD_PASSKEY_REQUIRED",
        );
      const previous = await tx.cloudOperationsGrant.findUnique({
        where: { email: target },
        select: { role: true },
      });
      if (role === (previous?.role ?? null)) return { changed: false, code: null };
      if (role === null) {
        await tx.cloudOperationsGrant.delete({ where: { email: target } });
        await tx.cloudOperationsIdentity.deleteMany({ where: { email: target } });
      } else
        await tx.cloudOperationsGrant.upsert({
          where: { email: target },
          create: { email: target, role },
          update: { role },
        });
      await tx.cloudOperationsEvent.create({
        data: {
          actorEmail: browser.email,
          action: role === null ? "roleRemoved" : previous ? "roleChanged" : "roleAdded",
          target,
          role: role ?? previous?.role,
        },
      });
      return {
        changed: true,
        code: role && !previous ? await replaceOperationsCode(tx, target) : null,
      };
    }),
  );
}

export function renewCloudEnrollment(
  prisma: PrismaClient,
  browser: OperationsBrowser,
  email: string,
) {
  const target = email.toLowerCase();
  return runAsSystem("server admin renews a Cloud operations enrollment code", () =>
    prisma.$transaction(async (tx) => {
      await operationsIdentityLock(tx, target);
      if (!(await readOperationsConfirmation(tx, browser, new Date())))
        throw new ClientError(
          "FORBIDDEN",
          "Hãy xác nhận khóa truy cập để tiếp tục.",
          "CLOUD_PASSKEY_REQUIRED",
        );
      if (
        !(await tx.cloudOperationsGrant.findUnique({
          where: { email: target },
          select: { email: true },
        }))
      )
        throw new ClientError("NOT_FOUND", "Email này chưa được cấp quyền.");
      return replaceOperationsCode(tx, target);
    }),
  );
}

export async function issueCloudInvoice(prisma: PrismaClient, actorEmail: string, code: string) {
  const order = await markInvoiceIssued(prisma, code.toUpperCase(), actorEmail);
  if (!order) throw new ClientError("NOT_FOUND", "Không tìm thấy đơn đã thanh toán.");
  return order;
}
