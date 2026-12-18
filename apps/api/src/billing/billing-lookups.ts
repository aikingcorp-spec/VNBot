import { ORPCError } from "@orpc/server";
import type { BillingByokCatalog, BillingPrice, BillingProvider } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { organizationForMember } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";

const PRICE_CACHE_MS = 60 * 60 * 1000;
export function createBillingLookups(prisma: PrismaClient, provider: BillingProvider) {
  let cachedPrice: { value: BillingPrice; expiresAt: number } | undefined;
  let cachedCatalog: { value: BillingByokCatalog; expiresAt: number } | undefined;

  async function loadByokCatalog(): Promise<BillingByokCatalog | null> {
    if (!provider.getByokCatalog) return null;
    if (cachedCatalog && cachedCatalog.expiresAt > Date.now()) return cachedCatalog.value;
    const value = await provider.getByokCatalog();
    cachedCatalog = { value, expiresAt: Date.now() + PRICE_CACHE_MS };
    return value;
  }

  async function price(): Promise<BillingPrice | null> {
    if (cachedPrice && cachedPrice.expiresAt > Date.now()) return cachedPrice.value;
    try {
      const value = await provider.getPrice();
      cachedPrice = { value, expiresAt: Date.now() + PRICE_CACHE_MS };
      return value;
    } catch (error) {
      getLogger().error("billing price lookup failed", error);
      return null;
    }
  }

  async function organization(actor: Actor) {
    const found = await organizationForMember(prisma, {
      spaceId: actor.spaceId,
      userId: actor.userId,
    });
    if (!found) throw new ORPCError("FORBIDDEN");
    return found;
  }

  async function managedOrganization(actor: Actor) {
    const found = await organization(actor);
    if (!found.isOwner) throw new ORPCError("FORBIDDEN");
    // Deletion cancels billing once, so nothing may start a charge after it claims the org.
    if (await organizationBeingDeleted(found.organizationId))
      throw new ORPCError("CONFLICT", { message: "Organization is being deleted" });
    return found;
  }

  async function organizationBeingDeleted(organizationId: string) {
    const deleting = await prisma.space.findFirst({
      where: { organizationId, isDefault: true, deletingAt: { not: null } },
      select: { id: true },
    });
    return deleting !== null;
  }

  return { price, loadByokCatalog, organization, managedOrganization, organizationBeingDeleted };
}
