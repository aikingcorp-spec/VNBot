// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { passkeyRelyingParty } from "@rakazo/auth";
import type { CloudOperationsRole } from "@rakazo/contracts";
import { CloudOperationsGrantRoleSchema } from "@rakazo/contracts";
import type { RouterDeps } from "../../router.js";
import type { AdminAccount } from "../admins.js";
import { adminSelect, isActiveVerifiedAccount, isVerifiedAdmin } from "../admins.js";
import { operationsBrowserToken } from "./cloud-operations-security.js";

export function cloudOperationsEnabled(deps: RouterDeps) {
  return deps.billing?.prepaidEnabled === true && !deps.localDeviceId;
}

/** This lookup stays in the signed-in account's scope. RLS exposes only its own grant. */
export async function cloudOperationsMember(
  deps: RouterDeps,
  userId: string,
  account?: AdminAccount,
): Promise<{ role: CloudOperationsRole; email: string } | undefined> {
  if (!cloudOperationsEnabled(deps)) return;
  const user =
    account ?? (await deps.prisma.user.findUnique({ where: { id: userId }, select: adminSelect }));
  if (!isActiveVerifiedAccount(user)) return;
  const email = user.email.toLowerCase();
  if (isVerifiedAdmin(deps.env.adminEmails ?? [], user)) return { role: "admin", email };
  const grant = await deps.prisma.cloudOperationsGrant.findUnique({
    where: { email },
    select: { role: true },
  });
  const role = CloudOperationsGrantRoleSchema.safeParse(grant?.role).data;
  if (role) return { role, email };
}

export function cloudOperationsBrowser(
  webOrigin: string,
  { request, sessionId }: { request?: Request; sessionId?: string },
  userId: string,
  email: string,
) {
  const party = passkeyRelyingParty(webOrigin);
  const origin = request?.headers.get("origin");
  const fetchSite = request?.headers.get("sec-fetch-site");
  if (
    !party ||
    !request ||
    !sessionId ||
    request.headers.has("authorization") ||
    (origin && !party.origins.includes(origin)) ||
    fetchSite === "cross-site" ||
    fetchSite === "same-site"
  )
    return null;
  const secure = new URL(webOrigin).protocol === "https:";
  const browser = {
    sessionId,
    email,
    userId,
    browserToken: operationsBrowserToken(request.headers.get("cookie"), secure),
  };
  return { browser, party, secure };
}
