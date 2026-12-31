// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { RpcPath } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { cloudOperationsChangesScope } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import {
  cloudOperationsBrowser,
  cloudOperationsMember,
} from "../../auth/enterprise/cloud-operations.js";
import {
  notifyCloudDeviceEnrolled,
  notifyCloudRoleChanged,
} from "../../auth/enterprise/cloud-operations-mail.js";
import {
  beginOperationsConfirmation,
  beginOperationsEnrollment,
  finishOperationsConfirmation,
  finishOperationsEnrollment,
} from "../../auth/enterprise/cloud-operations-passkeys.js";
import {
  operationsConfirmationCookie,
  operationsPasskeyStatus,
  readOperationsConfirmation,
} from "../../auth/enterprise/cloud-operations-security.js";
import {
  cloudAudit,
  cloudComputers,
  cloudCustomers,
  cloudGrants,
  cloudOrderBuyer,
  cloudOrders,
  cloudSignupSources,
  cloudSummary,
} from "../../billing/enterprise/cloud-operations-reads.js";
import {
  issueCloudInvoice,
  renewCloudEnrollment,
  setCloudOperationsGrant,
} from "../../billing/enterprise/cloud-operations-writes.js";
import type { RouterContext } from "../context.js";

type Operation =
  Extract<RpcPath, `cloudOperations/${string}`> extends `cloudOperations/${infer Name}`
    ? Name
    : never;
const access = {
  summary: "view",
  signupSources: "view",
  customers: "view",
  computers: "view",
  audit: "view",
  orders: "orders",
  buyer: "orders",
  issueInvoice: "issue",
  grants: "view",
  setGrant: "admin",
  renewEnrollment: "admin",
  keepOpen: "confirmed",
  passkeyStatus: "ceremony",
  beginEnrollment: "ceremony",
  finishEnrollment: "ceremony",
  beginConfirmation: "ceremony",
  finishConfirmation: "ceremony",
} as const satisfies Record<
  Operation,
  "view" | "orders" | "issue" | "admin" | "confirmed" | "ceremony"
>;

export function cloudOperationsRoutes({ authed, deps }: RouterContext) {
  const guarded = authed.use(async ({ context, path, next }) => {
    const member = await cloudOperationsMember(deps, context.actor.userId);
    const operation = path[1];
    const permission =
      operation && Object.hasOwn(access, operation) ? access[operation as Operation] : null;
    if (
      !member ||
      !permission ||
      (permission === "admin" && member.role !== "admin") ||
      (permission === "view" && member.role === "accounting") ||
      (permission === "issue" && member.role === "viewer")
    )
      throw new ClientError("FORBIDDEN", "Bạn không có quyền dùng mục này.");

    const client = cloudOperationsBrowser(
      deps.env.webOrigin,
      context,
      context.actor.userId,
      member.email,
    );
    if (!client) throw new ClientError("FORBIDDEN", "Hãy mở mục vận hành trên trang web VNBot.");
    if (
      permission !== "ceremony" &&
      !(await readOperationsConfirmation(deps.prisma, client.browser, new Date()))
    )
      throw new ClientError(
        "FORBIDDEN",
        "Hãy xác nhận khóa truy cập để tiếp tục.",
        "CLOUD_PASSKEY_REQUIRED",
      );
    return next({
      context: { ...context, operations: { ...client, appendCookie: context.appendCookie } },
    });
  }).cloudOperations;
  return {
    passkeyStatus: guarded.passkeyStatus.handler(({ context }) =>
      operationsPasskeyStatus(deps.prisma, context.operations.browser),
    ),
    keepOpen: guarded.keepOpen.handler(async ({ context }) => {
      const expiresAt = await readOperationsConfirmation(
        deps.prisma,
        context.operations.browser,
        new Date(),
        true,
      );
      if (!expiresAt)
        throw new ClientError(
          "FORBIDDEN",
          "Hãy xác nhận khóa truy cập để tiếp tục.",
          "CLOUD_PASSKEY_REQUIRED",
        );
      return { expiresAt: expiresAt.toISOString() };
    }),
    beginEnrollment: guarded.beginEnrollment.handler(({ context, input }) =>
      beginOperationsEnrollment(
        deps.prisma,
        context.operations.browser,
        context.operations.party,
        input.code,
      ),
    ),
    finishEnrollment: guarded.finishEnrollment.handler(async ({ context, input }) => {
      const { browser, party } = context.operations;
      await finishOperationsEnrollment(deps.prisma, browser, party, input);
      void deps.events.publishSpaceChange?.(cloudOperationsChangesScope, "cloudOperations");
      void bestEffort(
        "email Cloud operator about their new device",
        notifyCloudDeviceEnrolled(deps, browser.email),
      );
      return { ok: true };
    }),
    beginConfirmation: guarded.beginConfirmation.handler(({ context }) =>
      beginOperationsConfirmation(
        deps.prisma,
        context.operations.browser,
        context.operations.party,
      ),
    ),
    finishConfirmation: guarded.finishConfirmation.handler(async ({ context, input }) => {
      const { browser, party, secure, appendCookie } = context.operations;
      if (!appendCookie)
        throw new ClientError("FORBIDDEN", "Hãy mở mục vận hành trên trang web VNBot.");
      const token = await finishOperationsConfirmation(deps.prisma, browser, party, input).finally(
        () => {
          void deps.events.publishSpaceChange?.(cloudOperationsChangesScope, "cloudOperations");
        },
      );
      appendCookie(operationsConfirmationCookie(token, secure));
      return { ok: true };
    }),
    summary: guarded.summary.handler(() =>
      cloudSummary(deps, deps.env.phoneVerificationDailyLimit),
    ),
    signupSources: guarded.signupSources.handler(() => cloudSignupSources(deps.prisma)),
    customers: guarded.customers.handler(({ input }) => cloudCustomers(deps, input)),
    orders: guarded.orders.handler(({ input }) => cloudOrders(deps.prisma, input)),
    buyer: guarded.buyer.handler(({ input }) => cloudOrderBuyer(deps.prisma, input.code)),
    issueInvoice: guarded.issueInvoice.handler(async ({ context, input }) => {
      const issued = await issueCloudInvoice(
        deps.prisma,
        context.operations.browser.email,
        input.code,
      );
      if (issued.changed)
        void deps.events.publishSpaceChange?.(cloudOperationsChangesScope, "cloudOperations");
      if (issued.changed && issued.organizationId)
        await deps.events.publishOrganizationChange?.(issued.organizationId);
      return { ok: true };
    }),
    computers: guarded.computers.handler(({ input }) => cloudComputers(deps, input.after)),
    grants: guarded.grants.handler(({ input }) => cloudGrants(deps.prisma, input.after)),
    setGrant: guarded.setGrant.handler(async ({ context, input }) => {
      const result = await setCloudOperationsGrant(
        deps.prisma,
        context.operations.browser,
        input.email,
        input.role,
      );
      if (result.changed)
        void deps.events.publishSpaceChange?.(cloudOperationsChangesScope, "cloudOperations");
      if (result.changed && input.role)
        void bestEffort(
          "email server admins about a Cloud operations role change",
          notifyCloudRoleChanged(deps, input.email),
        );
      return { code: result.code };
    }),
    renewEnrollment: guarded.renewEnrollment.handler(async ({ context, input }) => {
      const code = await renewCloudEnrollment(deps.prisma, context.operations.browser, input.email);
      void deps.events.publishSpaceChange?.(cloudOperationsChangesScope, "cloudOperations");
      return { code };
    }),
    audit: guarded.audit.handler(({ input }) => cloudAudit(deps.prisma, input.after)),
  };
}
