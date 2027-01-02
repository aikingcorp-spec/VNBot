import { notifyCreditsAdded } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { applyAccessGrants } from "../auth/access-grants.js";

/** Applies pending grants, notifying when new credits arrive. */
export async function refreshOrganizationCredits(
  prisma: PrismaClient,
  actor: Actor,
  organizationId: string,
  options: {
    isOwner: boolean;
    onCreditsAdded?: (organizationId: string) => Promise<void> | void;
  },
): Promise<void> {
  const granted =
    options.isOwner &&
    (await applyAccessGrants(prisma, { ...actor, organizationId }).catch((error) => {
      getLogger().error("access grant failed", error);
      return false;
    }));
  if (granted) await notifyCreditsAdded(organizationId, options.onCreditsAdded);
}
