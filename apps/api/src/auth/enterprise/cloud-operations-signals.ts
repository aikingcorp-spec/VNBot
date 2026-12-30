// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { RealtimeFanout } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import { abortableDelay } from "@rakazo/core";
import { cloudOperationsChangesScope, publishSpaceChange } from "@rakazo/db";
import type { RouterDeps } from "../../router.js";
import { SIGNAL_FAILURE_HOLD_MS } from "../../routes/shared.js";
import { cloudOperationsBrowser, cloudOperationsMember } from "./cloud-operations.js";
import { readOperationsConfirmation } from "./cloud-operations-security.js";

export function notifyCloudOperationsChange(realtime?: RealtimeFanout) {
  return publishSpaceChange(realtime, cloudOperationsChangesScope, "cloudOperations");
}

export async function* cloudOperationsSignals(
  deps: RouterDeps,
  context: { actor: Actor; request?: Request; sessionId?: string },
  signal: AbortSignal,
): AsyncGenerator<{ spaceChange: "cloudOperations" }> {
  const follow = deps.events.followSpaceChanges;
  if (!follow) return;
  const { userId } = context.actor;
  const member = await cloudOperationsMember(deps, userId);
  if (!member) return;
  const client = cloudOperationsBrowser(deps.env.webOrigin, context, userId, member.email);
  if (!client || !(await readOperationsConfirmation(deps.prisma, client.browser, new Date())))
    return;
  try {
    for await (const kind of follow(cloudOperationsChangesScope, signal)) {
      if (kind !== "cloudOperations") continue;
      const confirmed = await readOperationsConfirmation(deps.prisma, client.browser, new Date());
      yield { spaceChange: kind };
      if (!confirmed) return;
    }
  } catch (error) {
    await abortableDelay(SIGNAL_FAILURE_HOLD_MS, signal);
    throw error;
  }
}
