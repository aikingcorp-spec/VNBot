import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { JobPublisher, RealtimeFanout, SecretStore } from "@rakazo/adapter-kit";
import type {
  Actor,
  PluginRuntime,
  ZaloAudience,
  ZaloConnection,
  ZaloError,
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
  runAsSystem,
  spaceChannelPlan,
} from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import {
  cleanUpUnsavedSecret,
  finishSecretCleanup,
  recordSecretCleanup,
  savedSecretIn,
} from "../../../secrets/secret-cleanup.js";
import { Bot, pastedToken } from "./bot.js";
import { Credentials } from "./protocol.js";

export const provider = "zalo";
export const changedTopic = "channel:zalo:reload";
export type ChannelDeps = {
  prisma: PrismaClient;
  secrets: SecretStore;
  jobs: JobPublisher;
  realtime: RealtimeFanout;
  encryptionKey: string;
  /** Where the internet reaches this server. Every process has to say, or Zalo Bot stays polled. */
  origin: string | undefined;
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
/** Every personal account the plan of one organization carries. */
function personalOf(organizationId: string) {
  return { provider, channelWay: "personal", space: { organizationId } };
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
  /** Where Zalo hands messages in for one connection. */
  private address(id: string, origin = this.origin) {
    return origin ? `${origin}/api/v1/messaging/webhook/${provider}/${id}` : undefined;
  }
  /** The same for a Zalo Bot, which can be asked for messages where the address may come and go. */
  botAddress(row: Pick<Row, "id" | "channelWay">) {
    return row.channelWay === "bot"
      ? this.address(row.id, publicAddress(this.deps.origin))
      : undefined;
  }
  /** Why the plan does not carry this connection now, if it does not. */
  private async held(row: Row): Promise<ZaloError | null> {
    return runAsSystem("check the plan of a channel", async () => {
      const { prisma } = this.deps;
      const plan = await spaceChannelPlan(prisma, row.spaceId);
      if (plan.ended) return "plan_ended";
      if (row.channelWay !== "personal" || plan.personalZalo === undefined) return null;
      const first = await prisma.messagingInstallation.findMany({
        where: personalOf(plan.organizationId),
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: plan.personalZalo,
        select: { id: true },
      });
      return first.some(({ id }) => id === row.id) ? null : "plan_limit";
    });
  }
  /** What stops this Space from connecting one more. */
  private async refusal(spaceId: string, way: ZaloWay): Promise<ZaloError | null> {
    if (way === "oa" && !this.origin) return "public_address_required";
    return runAsSystem("check the plan for a channel", async () => {
      const { prisma } = this.deps;
      const plan = await spaceChannelPlan(prisma, spaceId);
      if (plan.ended) return "plan_ended";
      if (way !== "personal" || plan.personalZalo === undefined) return null;
      const used = await prisma.messagingInstallation.count({
        where: personalOf(plan.organizationId),
      });
      return used >= plan.personalZalo ? "plan_limit" : null;
    });
  }
  /** Signs out personal accounts a trial does not use, and those of plans that ended long ago. */
  async releaseUnused(now = new Date()) {
    const rows = await this.deps.prisma.messagingInstallation.findMany({
      where: { provider, channelWay: "personal", channelState: "connected" },
    });
    for (const row of rows) {
      const plan = await spaceChannelPlan(this.deps.prisma, row.spaceId, now);
      const expired = plan.ended && plan.dataKeptUntil && plan.dataKeptUntil <= now;
      if (!expired && !(await this.idle(row, plan.idleZaloDays, now))) continue;
      await bestEffort(
        "sign out unused channel",
        this.replace(
          row,
          { way: "personal", audience: await this.audience(row) },
          "error",
          undefined,
          expired ? "login_required" : "idle",
        ),
      );
    }
  }
  private async idle(row: Row, days: number | undefined, now: Date) {
    if (days === undefined) return false;
    const since = new Date(+now - days * 86_400_000);
    // When its owner last connected or changed it; the worker's own writes leave this alone.
    if (row.updatedAt > since) return false;
    const recent = await this.deps.prisma.externalConversation.findFirst({
      where: { ...businessScope(row), channelInboundAt: { gt: since } },
      select: { id: true },
    });
    return !recent;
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
      (await accountDeactivated(prisma, row.userId)) ||
      (await this.held(row))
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
  async replace(
    row: Row,
    data: Credentials,
    state?: string,
    lease?: HeldLease,
    error: ZaloError | null = null,
  ) {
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
            // What the account's program saves of its own is no use of it by anybody.
            ...(lease && !state ? { updatedAt: row.updatedAt } : {}),
            ...(state
              ? { channelState: state, channelError: error, channelSession: randomUUID() }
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
    const webhookUrl = row.channelWay === "oa" ? this.address(row.id) : undefined;
    const callbackUrl = webhookUrl;
    const held = await this.held(row);
    return ZaloConnectionSchema.parse({
      id: row.id,
      way: row.channelWay,
      botId: row.botId,
      status: held ? "paused" : row.channelState === "expired" ? "scan" : row.channelState,
      lastError: held ?? row.channelError,
      webhookUrl,
      callbackUrl,
      authorizationUrl:
        callbackUrl && row.channelState === "setup"
          ? authorization(await this.read(row), callbackUrl)
          : undefined,
      audience: row.channelWay === "personal" ? await this.audience(row) : undefined,
    });
  }
  async list(actor: Actor, edition: PluginRuntime): Promise<ZaloStatus> {
    const { prisma } = this.deps;
    const canManage = await isSpaceOwner(prisma, actor);
    const ways = await Promise.all(
      ZaloWaySchema.options.map(async (way) => ({
        way,
        unavailableReason: await this.refusal(actor.spaceId, way),
      })),
    );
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
    const refusal = await this.refusal(actor.spaceId, way);
    if (refusal) throw new ClientError("BAD_REQUEST", "Zalo cannot be connected now", refusal);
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
        ? { way: "bot", token: pastedToken(input.token) }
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
    await this.release(row);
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
      // What waits for the owner goes out under the bot that answers there now.
      await tx.customerAction.updateMany({
        where: {
          status: { in: ["pending", "scheduled"] },
          externalConversation: { provider, workspaceId: businessScope(row).workspaceId },
        },
        data: { botId },
      });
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
  /** Tells Zalo to stop writing to our address, so its bot can be connected somewhere else. */
  private async release(row: Row) {
    if (row.channelWay !== "bot") return;
    await bestEffort(
      "release Zalo Bot",
      (async () => {
        const data = await this.read(row);
        if (data.way === "bot" && data.token && data.address)
          await new Bot(data, async () => {}).release();
      })(),
    );
  }
  async remove(row: Row) {
    await this.release(row);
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
