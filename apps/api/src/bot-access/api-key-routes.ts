import type { Auth } from "@rakazo/auth";
import { MCP_SCOPE } from "@rakazo/auth/mcp-oauth-config";
import type { Actor, ApiKey, RpcInput } from "@rakazo/contracts";
import { API_KEYS_PAGE_PATH } from "@rakazo/contracts";
import { mcpClientLabel } from "@rakazo/contracts/mcp-paths";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { accountPreferencesChangesScope, LeaseHeldError, withLease } from "@rakazo/db";
import { requireIdentityConfirmation } from "../auth/identity-confirmation.js";
import type { RouterContext } from "../routes/context.js";

export const MAX_API_KEYS_PER_ACCOUNT = 50;

const listed = {
  id: true,
  name: true,
  start: true,
  botId: true,
  createdAt: true,
  lastRequest: true,
} as const;

function apiKeyDto(
  spaceId: string,
  row: {
    id: string;
    name: string | null;
    start: string | null;
    botId: string | null;
    createdAt: Date;
    lastRequest: Date | null;
  },
): ApiKey {
  return {
    id: row.id,
    name: row.name ?? "",
    spaceId,
    start: row.start,
    botId: row.botId,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastRequest?.toISOString() ?? null,
  };
}

async function issueApiKey(
  prisma: PrismaClient,
  auth: Pick<NonNullable<Auth["apiKeys"]>, "createApiKey">,
  actor: Actor,
  input: RpcInput<"apiKeys/create">,
  maxKeys: number,
) {
  const { userId, spaceId } = actor;
  const botId = input.scope === "bot" ? input.botId : null;
  const boundKeys = { referenceId: userId, spaceId: { not: null } };
  const existing = await prisma.apiKey.count({ where: boundKeys });
  if (existing >= maxKeys) throw new ClientError("CONFLICT", "Delete a key before adding another");
  const issue = async () => {
    const created = await auth.createApiKey(userId, input.name);
    try {
      const row = await prisma.$transaction(async (tx) => {
        // Serialize the account cap across Spaces. Unbound plugin rows never grant access.
        await tx.$queryRaw`SELECT id FROM "user" WHERE id = ${userId} FOR UPDATE`;
        const member = await tx.spaceMember.findFirst({
          where: {
            userId,
            spaceId,
            space: { deletingAt: null, pausedAt: null },
            member: { user: { deactivatedAt: null } },
          },
          select: { id: true },
        });
        if (!member) throw new ClientError("NOT_FOUND", "Space not found");
        if (botId !== null) {
          const bot = await tx.bot.findFirst({
            where: { id: botId, spaceId, archivedAt: null },
            select: { id: true },
          });
          if (!bot) throw new ClientError("NOT_FOUND", "Bot not found");
        }
        const count = await tx.apiKey.count({
          where: boundKeys,
        });
        if (count >= maxKeys)
          throw new ClientError("CONFLICT", "Delete a key before adding another");
        return tx.apiKey.update({
          where: { id: created.id, referenceId: userId, spaceId: null },
          data: { spaceId, botId },
          select: listed,
        });
      });
      return { ...apiKeyDto(spaceId, row), key: created.key };
    } catch (error) {
      await prisma.apiKey.deleteMany({ where: { id: created.id, referenceId: userId } });
      throw error;
    }
  };
  // Allow independent requests while there is capacity. The row lock above
  // still enforces the limit if a concurrent request changes the count.
  if (existing + 1 < maxKeys) return issue();
  try {
    return await withLease(
      prisma,
      `api-key-create:${userId}`,
      { ttlMs: 60_000 },
      async ({ signal }) => {
        signal.throwIfAborted();
        if ((await prisma.apiKey.count({ where: boundKeys })) >= maxKeys)
          throw new ClientError("CONFLICT", "Delete a key before adding another");
        return issue();
      },
    );
  } catch (error) {
    if (error instanceof LeaseHeldError)
      throw new ClientError("CONFLICT", "Another key is being created. Try again shortly.");
    throw error;
  }
}

export function apiKeysRoutes({ deps, authed }: RouterContext) {
  const config = () => {
    if (!deps.env.botApi || !deps.auth.apiKeys)
      throw new ClientError("NOT_FOUND", "Bot API unavailable");
    return { ...deps.env.botApi, auth: deps.auth.apiKeys };
  };
  const notify = (userId: string) =>
    deps.events.publishSpaceChange?.(accountPreferencesChangesScope(userId), "preferences");
  return {
    mcpConsent: authed.mcpConsent.handler(async ({ context, input }) => {
      if (!context.browserSessionCookie)
        throw new ClientError("UNAUTHORIZED", "MCP consent requires a browser sign-in");
      if (!deps.auth.api.oauth2Consent)
        throw new ClientError("NOT_FOUND", "MCP sign-in is unavailable");
      const { answerMcpConsent } = await import("@rakazo/auth/mcp-oauth");
      const result = await answerMcpConsent(deps.auth, context.browserSessionCookie, input);
      if (input.accept) await notify(context.actor.userId);
      return result;
    }),
    mcpClients: {
      list: authed.mcpClients.list.handler(async ({ context }) => {
        const consents = await deps.prisma.oauthConsent.findMany({
          where: { userId: context.actor.userId, scopes: { has: MCP_SCOPE } },
          distinct: ["clientId"],
          orderBy: { updatedAt: "desc" },
          select: { clientId: true, client: { select: { redirectUris: true } } },
        });
        return consents.map(({ clientId, client }) => ({
          id: clientId,
          label: mcpClientLabel(client.redirectUris[0]),
        }));
      }),
      disconnect: authed.mcpClients.disconnect.handler(async ({ context, input }) => {
        const userId = context.actor.userId;
        const where = { userId, clientId: input.id };
        await deps.prisma.$transaction(async (tx) => {
          const { count } = await tx.oauthConsent.deleteMany({ where });
          if (!count) throw new ClientError("NOT_FOUND", "MCP client connection not found");
          // Old refresh and access tokens must stay revoked if this client is approved again.
          await tx.oauthRefreshToken.deleteMany({ where });
          await tx.oauthAccessToken.deleteMany({ where });
        });
        await notify(userId);
        return { ok: true as const };
      }),
    },
    apiKeys: {
      settingsPage: authed.apiKeys.settingsPage.handler(() => ({
        url: new URL(API_KEYS_PAGE_PATH, deps.env.webOrigin).href,
      })),
      list: authed.apiKeys.list.handler(async ({ context }) => {
        config();
        const { spaceId, userId } = context.actor;
        const rows = await deps.prisma.apiKey.findMany({
          where: { referenceId: userId, spaceId },
          orderBy: { createdAt: "desc" },
          select: listed,
        });
        return rows.map((row) => apiKeyDto(spaceId, row));
      }),
      create: authed.apiKeys.create.handler(async ({ context, input }) => {
        const { maxApiKeysPerAccount, auth } = config();
        await requireIdentityConfirmation(deps.auth, context);
        const issued = await issueApiKey(
          deps.prisma,
          auth,
          context.actor,
          input,
          maxApiKeysPerAccount,
        );
        await notify(context.actor.userId);
        return issued;
      }),
      revoke: authed.apiKeys.revoke.handler(async ({ context, input }) => {
        config();
        const { spaceId, userId } = context.actor;
        const { count } = await deps.prisma.apiKey.deleteMany({
          where: { id: input.id, referenceId: userId, spaceId },
        });
        if (!count) throw new ClientError("NOT_FOUND", "API key not found");
        await notify(userId);
        return { ok: true as const };
      }),
    },
  };
}
