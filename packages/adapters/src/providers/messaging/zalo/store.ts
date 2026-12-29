import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { JobPublisher, RealtimeFanout, SecretStore } from "@rakazo/adapter-kit";
import type {
  Actor,
  PluginRuntime,
  ZaloAudience,
  ZaloConnection,
  ZaloQr,
  ZaloStatus,
  ZaloSubmit,
  ZaloWay,
} from "@rakazo/contracts";
import {
  isBlockedHostname,
  isPrivateNetworkHost,
  ZALO_DEFAULT_AUDIENCE,
  ZaloConnectionSchema,
  ZaloWaySchema,
} from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { HeldLease, MessagingInstallation, Prisma, PrismaClient } from "@rakazo/db";
import {
  accountDeactivated,
  assertLeaseHeld,
  isSpaceOwner,
  publishSpaceChange,
  requireSpaceOwner,
} from "@rakazo/db";
import {
  cleanUpUnsavedSecret,
  finishSecretCleanup,
  recordSecretCleanup,
  savedSecretIn,
} from "../../../secrets/secret-cleanup.js";
import { Credentials } from "./protocol.js";

export const provider = "zalo";
export const changedTopic = "channel:zalo:reload";
export type ChannelDeps = {
  prisma: PrismaClient;
  secrets: SecretStore;
  jobs: JobPublisher;
  realtime: RealtimeFanout;
  encryptionKey: string;
  origin?: string;
  remoteOrigin?: () => string | undefined;
};
export type Row = MessagingInstallation;
const unavailable = () => new ClientError("NOT_FOUND", "Connection not found");
const identity = (actor: Pick<Actor, "userId" | "spaceId">) => ({
  userId: actor.userId,
  spaceId: actor.spaceId,
});
export function businessScope(row: Pick<Row, "id" | "spaceId" | "userId">) {
  return { provider, workspaceId: `biz:${row.id}`, ...identity(row) };
}
function publicAddress(value: string | undefined) {
  const url = value ? URL.parse(value) : null;
  return url?.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !isBlockedHostname(url.hostname) &&
    !isPrivateNetworkHost(url.hostname) &&
    url.hostname.includes(".")
    ? url.origin
    : undefined;
}
function authorization(credentials: Credentials, callbackUrl: string) {
  if (
    credentials.way !== "oa" ||
    !credentials.state ||
    !credentials.verifier ||
    !credentials.appId ||
    (credentials.deadline ?? 0) < Date.now()
  )
    return;
  const url = new URL("https://oauth.zaloapp.com/v4/oa/permission");
  url.search = new URLSearchParams({
    app_id: credentials.appId,
    redirect_uri: callbackUrl,
    state: credentials.state,
    code_challenge: createHash("sha256").update(credentials.verifier).digest("base64url"),
  }).toString();
  return url.href;
}
export class ZaloConnections {
  constructor(readonly deps: ChannelDeps) {}
  get origin() {
    return publicAddress(this.deps.origin) ?? publicAddress(this.deps.remoteOrigin?.());
  }
  async changed(row: Pick<Row, "spaceId" | "id">, reload = false) {
    await publishSpaceChange(this.deps.realtime, row.spaceId, "integrations");
    if (reload) await this.deps.realtime.publish(changedTopic, row.id);
  }
  async active(id: string) {
    const { prisma } = this.deps;
    const row = await prisma.messagingInstallation.findFirst({
      where: {
        id,
        provider,
        channelState: { in: ["scan", "starting", "connected"] },
        space: { pausedAt: null, deletingAt: null },
        bot: { archivedAt: null },
      },
    });
    if (
      !row ||
      !(await isSpaceOwner(prisma, row)) ||
      (await accountDeactivated(prisma, row.userId))
    )
      return null;
    return (await prisma.bot.findFirst({
      where: { id: row.botId, ...identity(row), archivedAt: null },
      select: { id: true },
    }))
      ? row
      : null;
  }
  async read(row: Row) {
    const data = Credentials.parse(
      JSON.parse(await this.deps.secrets.load(row.ciphertext, row.id)),
    );
    if (data.way !== row.channelWay) throw unavailable();
    return data;
  }
  private async audience(row: Row) {
    const data = await this.read(row);
    if (data.way !== "personal") throw unavailable();
    return data.audience ?? ZALO_DEFAULT_AUDIENCE;
  }
  private async seal(row: Pick<Row, "spaceId" | "id" | "userId">, data: Credentials) {
    return (
      await this.deps.secrets.put(
        JSON.stringify(data),
        {
          ...identity(row),
          operationId: row.id,
          traceId: row.id,
          signal: AbortSignal.timeout(10000),
        },
        { recordId: row.id },
      )
    ).ciphertext;
  }
  async replace(row: Row, data: Credentials, state?: string, lease?: HeldLease) {
    if (data.way !== row.channelWay) throw unavailable();
    if (lease && data.way === "personal") data = { ...data, audience: await this.audience(row) };
    const ciphertext = await this.seal(row, data);
    const old = { kind: "messaging_installation" as const, recordId: row.id, ref: row.ciphertext };
    try {
      await this.deps.prisma.$transaction(async (tx) => {
        if (lease) await assertLeaseHeld(tx, lease);
        const saved = await tx.messagingInstallation.updateMany({
          where: {
            id: row.id,
            provider,
            ...identity(row),
            ciphertext: row.ciphertext,
            channelSession: row.channelSession,
          },
          data: {
            ciphertext,
            ...(state
              ? { channelState: state, channelError: null, channelSession: randomUUID() }
              : {}),
          },
        });
        if (saved.count !== 1) throw new ClientError("CONFLICT", "Connection changed");
        await savedSecretIn(this.deps, tx, ciphertext);
        if (old.ref !== ciphertext) await recordSecretCleanup(this.deps, tx, old);
      });
    } catch (error) {
      await cleanUpUnsavedSecret(this.deps, { ...old, ref: ciphertext });
      throw error;
    }
    if (old.ref !== ciphertext) await finishSecretCleanup(this.deps, old);
    await this.changed(row, Boolean(state));
  }
  private async owned(actor: Actor, id: string) {
    await requireSpaceOwner(this.deps.prisma, actor);
    const row = await this.deps.prisma.messagingInstallation.findFirst({
      where: { id, provider, ...identity(actor) },
    });
    if (!row) throw unavailable();
    return row;
  }
  private async bot(actor: Actor, botId: string) {
    const bot = await this.deps.prisma.bot.findFirst({
      where: {
        id: botId,
        ...identity(actor),
        archivedAt: null,
        space: { pausedAt: null, deletingAt: null },
      },
      select: { id: true },
    });
    if (!bot) throw new ClientError("NOT_FOUND", "Bot not found");
  }
  private async dto(row: Row): Promise<ZaloConnection> {
    const paused = await this.deps.prisma.externalConversation.findMany({
      where: { ...businessScope(row), channelPaused: true },
      select: { thread: { select: { id: true } } },
    });
    const webhookUrl =
      row.channelWay === "oa" && this.origin
        ? `${this.origin}/api/v1/messaging/webhook/${provider}/${row.id}`
        : undefined;
    const callbackUrl = webhookUrl;
    return ZaloConnectionSchema.parse({
      id: row.id,
      way: row.channelWay,
      botId: row.botId,
      status: row.channelState === "expired" ? "scan" : row.channelState,
      lastError: row.channelError,
      webhookUrl,
      callbackUrl,
      authorizationUrl:
        callbackUrl && row.channelState === "setup"
          ? authorization(await this.read(row), callbackUrl)
          : undefined,
      audience: row.channelWay === "personal" ? await this.audience(row) : undefined,
      pausedThreadIds: paused.flatMap((c) => (c.thread ? [c.thread.id] : [])),
    });
  }
  async list(actor: Actor, edition: PluginRuntime): Promise<ZaloStatus> {
    const { prisma } = this.deps;
    const canManage = await isSpaceOwner(prisma, actor);
    const ways = ZaloWaySchema.options.map((way) => ({
      way,
      unavailableReason: way === "oa" && !this.origin ? ("public_address_required" as const) : null,
    }));
    if (!canManage) return { canManage, ways, edition, bots: [], connections: [] };
    const bots = await prisma.bot.findMany({
      where: { ...identity(actor), archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    });
    const rows = await prisma.messagingInstallation.findMany({
      where: { ...identity(actor), provider },
      orderBy: { createdAt: "asc" },
    });
    return {
      canManage,
      ways,
      edition,
      bots,
      connections: await Promise.all(rows.map((row) => this.dto(row))),
    };
  }
  async begin(
    actor: Actor,
    {
      way,
      botId,
      audience = ZALO_DEFAULT_AUDIENCE,
    }: { way: ZaloWay; botId: string; audience?: ZaloAudience },
  ) {
    await requireSpaceOwner(this.deps.prisma, actor);
    await this.bot(actor, botId);
    if (way === "oa" && !this.origin)
      throw new ClientError("BAD_REQUEST", "Public address required", "public_address_required");
    const id = randomUUID();
    const scope = { id, ...identity(actor) };
    const ciphertext = await this.seal(scope, Credentials.parse({ way, audience }));
    let row: Row;
    try {
      row = await this.deps.prisma.$transaction(async (tx) => {
        const created = await tx.messagingInstallation.create({
          data: {
            ...scope,
            botId,
            provider,
            workspaceId: `pending:${id}`,
            workspaceName: "Zalo",
            channelWay: way,
            channelState: way === "personal" ? "scan" : "setup",
            channelSession: randomUUID(),
            ciphertext,
          },
        });
        await savedSecretIn(this.deps, tx, ciphertext);
        return created;
      });
    } catch (error) {
      await cleanUpUnsavedSecret(this.deps, {
        kind: "messaging_installation",
        recordId: id,
        ref: ciphertext,
      });
      throw error;
    }
    await this.changed(row, way === "personal");
    return this.dto(row);
  }
  async submit(actor: Actor, input: ZaloSubmit) {
    const row = await this.owned(actor, input.connectionId);
    if (row.channelWay !== input.way || row.channelState !== "setup") throw unavailable();
    if (input.way === "oa" && !this.origin) throw unavailable();
    await this.replace(
      row,
      input.way === "bot"
        ? { way: "bot", token: input.token }
        : {
            way: "oa",
            appId: input.appId,
            appSecret: input.appSecret,
            oaSecret: input.oaSecret,
            verifier: randomBytes(32).toString("base64url"),
            state: randomBytes(32).toString("base64url"),
            deadline: Date.now() + 600000,
          },
      input.way === "bot" ? "starting" : "setup",
    );
    return this.dto(await this.owned(actor, row.id));
  }
  async callback(row: Row, url: URL) {
    if (
      row.channelState !== "setup" ||
      row.channelWay !== "oa" ||
      !(await isSpaceOwner(this.deps.prisma, row))
    )
      return false;
    const c = await this.read(row),
      code = url.searchParams.get("code");
    if (
      c.way !== "oa" ||
      !this.origin ||
      !code ||
      code.length > 4096 ||
      !c.state ||
      c.state !== url.searchParams.get("state") ||
      (c.deadline ?? 0) < Date.now()
    )
      return false;
    await this.replace(row, { ...c, state: undefined, deadline: undefined, code }, "starting");
    return true;
  }
  async pollQr(actor: Actor, id: string): Promise<ZaloQr> {
    const row = await this.owned(actor, id);
    if (row.channelWay !== "personal") throw unavailable();
    if (row.channelState === "connected") return { state: "done" };
    if (row.channelState === "error" || row.channelState === "expired") return { state: "expired" };
    const c = await this.read(row);
    return c.way === "personal" && c.qr ? c.qr : { state: "waiting" };
  }
  async reconnect(actor: Actor, id: string) {
    const row = await this.owned(actor, id);
    await this.bot(actor, row.botId);
    const way = ZaloWaySchema.parse(row.channelWay);
    await this.replace(
      row,
      Credentials.parse({
        way,
        audience: way === "personal" ? await this.audience(row) : undefined,
      }),
      way === "personal" ? "scan" : "setup",
    );
    return this.dto(await this.owned(actor, id));
  }
  async changeBot(actor: Actor, id: string, botId: string) {
    const row = await this.owned(actor, id);
    await this.bot(actor, botId);
    await this.deps.prisma.$transaction(async (tx) => {
      await tx.messagingInstallation.update({
        where: { id, ...identity(actor), provider, botId: row.botId },
        data: { botId },
      });
      await tx.externalConversation.updateMany({ where: businessScope(row), data: { botId } });
    });
    await this.changed(row);
    return this.dto(await this.owned(actor, id));
  }
  async setAudience(actor: Actor, input: { connectionId: string; audience: ZaloAudience }) {
    const row = await this.owned(actor, input.connectionId);
    const data = await this.read(row);
    if (data.way !== "personal" || !row.channelState) throw unavailable();
    // Rotate the session so an old receiver cannot deliver under the previous policy.
    await this.replace(row, { ...data, audience: input.audience }, row.channelState);
    return this.dto(await this.owned(actor, row.id));
  }
  async setPaused(
    actor: Actor,
    input: { connectionId: string; threadId: string; paused: boolean },
  ) {
    const row = await this.owned(actor, input.connectionId);
    await this.deps.prisma.$transaction(async (tx) => {
      const where = { ...businessScope(row), thread: { id: input.threadId } };
      const updated = await tx.externalConversation.updateMany({
        where,
        data: { channelPaused: input.paused },
      });
      if (updated.count !== 1) throw unavailable();
      if (input.paused)
        await tx.externalMessage.updateMany({
          where: { externalConversation: where, status: { in: ["observed", "received"] } },
          data: { status: "ignored" },
        });
    });
    await this.changed(row);
    return this.dto(row);
  }
  async remove(row: Row) {
    const old = { kind: "messaging_installation" as const, recordId: row.id, ref: row.ciphertext };
    await this.deps.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const removed = await tx.messagingInstallation.deleteMany({
        where: { ...identity(row), provider, id: row.id, ciphertext: row.ciphertext },
      });
      if (!removed.count) throw unavailable();
      await recordSecretCleanup(this.deps, tx, old);
    });
    await this.changed(row, true);
    await finishSecretCleanup(this.deps, old);
  }
  async disconnect(actor: Actor, id: string) {
    await this.remove(await this.owned(actor, id));
    return { ok: true as const };
  }
}
