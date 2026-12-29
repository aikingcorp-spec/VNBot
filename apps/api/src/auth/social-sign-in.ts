import type { SocialAuthConfig } from "@rakazo/auth";
import type { PrismaClient } from "@rakazo/db";
import { machineOwnerUserId } from "@rakazo/db";
import type { AppEnv } from "../env.js";

/** Older installs allowed social sign-in alongside OIDC. Keep only a stranded owner's linked login. */
export async function resolveSocialSignIn(
  { social, socialOwnerFallback }: Pick<AppEnv, "social" | "socialOwnerFallback">,
  prisma: PrismaClient,
): Promise<{ social?: SocialAuthConfig; socialSignInOwnerId?: string }> {
  if (!social || !socialOwnerFallback) return { social };
  const userId = await machineOwnerUserId(prisma);
  if (!userId) return {};
  const accounts = await prisma.account.findMany({
    where: { userId },
    select: { providerId: true },
  });
  const linked = new Set(accounts.map((account) => account.providerId));
  if (linked.has("oidc")) return {};
  const providers = social.providers.filter(({ id }) => linked.has(id));
  return providers.length ? { social: { providers }, socialSignInOwnerId: userId } : {};
}
