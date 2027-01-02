import type { BillingByokCatalog, BillingPrice, BillingProvider } from "@rakazo/adapter-kit";
import { BillingCustomerNotFoundError } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { BillingAccount, PrismaClient } from "@rakazo/db";
import { organizationForMember, replaceBillingCustomer } from "@rakazo/db";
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
    if (!found) throw new ClientError("FORBIDDEN", "Forbidden");
    return found;
  }

  async function managedOrganization(actor: Actor) {
    const found = await organization(actor);
    if (!found.isOwner) throw new ClientError("FORBIDDEN", "Forbidden");
    // Deletion cancels billing once, so nothing may start a charge after it claims the org.
    if (await organizationBeingDeleted(found.organizationId))
      throw new ClientError("CONFLICT", "Organization is being deleted");
    return found;
  }

  async function organizationBeingDeleted(organizationId: string) {
    const deleting = await prisma.space.findFirst({
      where: { organizationId, isDefault: true, deletingAt: { not: null } },
      select: { id: true },
    });
    return deleting !== null;
  }

  async function newCustomer(actor: Actor, organizationId: string) {
    return (await provider.createCustomer({ email: actor.email, organizationId })).customerId;
  }

  /** Runs `call`; if the provider deleted the customer, swaps in a new one and runs it again. */
  async function withLiveCustomer<T>(
    actor: Actor,
    account: BillingAccount,
    call: (customerId: string) => Promise<T>,
  ): Promise<T> {
    try {
      return await call(account.customerId);
    } catch (error) {
      if (!(error instanceof BillingCustomerNotFoundError)) throw error;
      const replaced = await replaceBillingCustomer(prisma, {
        organizationId: account.organizationId,
        previousCustomerId: account.customerId,
        customerId: await newCustomer(actor, account.organizationId),
      });
      return call(replaced.customerId);
    }
  }

  return {
    price,
    loadByokCatalog,
    organization,
    managedOrganization,
    organizationBeingDeleted,
    newCustomer,
    withLiveCustomer,
  };
}
