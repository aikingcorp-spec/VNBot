import { totalmem } from "node:os";
import { join } from "node:path";
import type { ZaloError } from "@rakazo/contracts";
import { abortableDelay, deadlineSignal, retry } from "@rakazo/core";
import type { HeldLease } from "@rakazo/db";
import {
  assertLeaseHeld,
  inheritCustomerCare,
  isUniqueViolation,
  LeaseHeldError,
  runAsSystem,
  withLease,
} from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { startChannel } from "./process.js";
import type { Event } from "./protocol.js";
import { ChannelFailure, failure } from "./protocol.js";
import { hasChannelUpdate, packaged, releases } from "./registry.js";
import { ChannelRelay } from "./relay.js";
import type { Row, ZaloConnections } from "./store.js";
import { businessScope, changedTopic, provider } from "./store.js";
import { whenNeeded } from "./when-needed.js";

const terminal = (code: ZaloError) =>
  [
    "invalid_credentials",
    "login_required",
    "account_in_use",
    "webhook_in_use",
    "quota_exceeded",
  ].includes(code);

const INTAKE_DELAYS_MS = [1_000, 5_000, 15_000, 30_000];
/** Trying starts no later than this; with one last hand-over it ends before the child gives up. */
const INTAKE_MS = 150_000;
/**
 * An account that has to listen runs a process of its own, about 40 MB measured before it signs
 * in. Half of what this worker may use goes to them; an account past that waits for another
 * worker process to take it.
 */
const ACCOUNT_BYTES = 60 * 1024 * 1024;
function accountsPerWorker() {
  const total = totalmem();
  // Without a limit this is 0 or more than the machine has.
  const allowed = process.constrainedMemory();
  const memory = allowed > 0 ? Math.min(allowed, total) : total;
  return Math.max(1, Math.floor(memory / 2 / ACCOUNT_BYTES));
}
/** Spreads a restart, so a worker with many accounts does not start them all in one moment. */
const START_SPACING_MS = 200;
const RELEASE_UNUSED_MS = 60 * 60_000;

export class ChannelWorker {
  private running = new Map<
    string,
    { session: string | null; stop: AbortController; done: Promise<void>; resting?: boolean }
  >();
  private relay: ChannelRelay;
  constructor(
    private connections: ZaloConnections,
    private dataDir: string,
    private launch = startChannel,
    private candidates: (
      dir: string,
    ) => AsyncIterable<{ source: string; version: string }> = releases,
  ) {
    this.relay = new ChannelRelay(connections.deps);
  }
  async start() {
    const { prisma, realtime } = this.connections.deps;
    const reload = (id: string) =>
      bestEffort(
        "reload channel",
        runAsSystem("refresh channel receiver", () => this.refresh(id)),
      );
    const unsubscribe = await realtime.subscribe(changedTopic, (id) => void reload(id));
    let nextRelease = 0;
    const reconcile = () =>
      runAsSystem("resume channel receivers", async () => {
        if (Date.now() >= nextRelease) {
          nextRelease = Date.now() + RELEASE_UNUSED_MS;
          await bestEffort("release unused channels", this.connections.releaseUnused());
        }
        const rows = await prisma.messagingInstallation.findMany({
          where: { provider, channelState: { in: ["scan", "starting", "connected"] } },
          select: { id: true },
          // Where there is room for some only, those that answer customers come first.
          orderBy: { channelState: "asc" },
        });
        await Promise.all([...this.running.keys()].map(reload));
        for (const { id } of rows) {
          if (this.running.has(id)) continue;
          await reload(id);
          if (this.running.has(id)) await abortableDelay(START_SPACING_MS);
        }
        await prisma.messagingInstallSession.deleteMany({
          where: { provider, expiresAt: { lt: new Date() } },
        });
      });
    await reconcile();
    const timer = setInterval(() => void bestEffort("resume channels", reconcile()), 30000);
    timer.unref();
    return async () => {
      clearInterval(timer);
      await unsubscribe();
      const tasks = [...this.running.values()];
      for (const task of tasks) task.stop.abort();
      await Promise.allSettled(tasks.map((t) => t.done));
    };
  }
  private async refresh(id: string) {
    const row = await this.connections.active(id);
    const previous = this.running.get(id);
    if (previous) {
      if (row && row.channelSession === previous.session) return;
      previous.stop.abort();
      await previous.done;
      if (this.running.has(id)) return;
    }
    if (!row) return;
    const listening = [...this.running.values()].filter((entry) => !entry.resting).length;
    if (listening >= accountsPerWorker()) {
      getLogger().warn("channel worker is full; another one has to take this account", {
        accounts: listening,
      });
      return;
    }
    const stop = new AbortController();
    const { prisma } = this.connections.deps;
    const unhealthy = new Set<string>();
    const done = withLease(
      prisma,
      `channel:${id}`,
      {
        signal: stop.signal,
        ttlMs: 30000,
        // The next holder, here or in the server that replaces this one, starts right after it.
        awaitWork: true,
        onRenew: async () => {
          const active = await this.connections.active(id);
          return !!active && active.channelSession === row.channelSession;
        },
      },
      (lease) =>
        retry(
          async () => {
            const active = await this.connections.active(id);
            if (!active || active.channelSession !== row.channelSession) return;
            await this.run(active, lease, unhealthy);
          },
          {
            attempts: Infinity,
            delayMs: [1000, 2000, 5000, 15000, 30000],
            signal: lease.signal,
            retryable: () => true,
          },
        ),
    )
      .catch((error) => {
        if (!stop.signal.aborted && !(error instanceof LeaseHeldError))
          throw new ChannelFailure("unavailable");
      })
      .finally(() => this.running.delete(id));
    this.running.set(id, { stop, session: row.channelSession, done });
    void bestEffort("channel receiver stopped", done);
  }
  private async run(row: Row, lease: HeldLease, unhealthy: Set<string>) {
    const { prisma } = this.connections.deps;
    const where = { id: row.id, provider, channelSession: row.channelSession };
    const status = async (error: ZaloError | null, state?: string) => {
      await prisma.$transaction(async (tx) => {
        await assertLeaseHeld(tx, lease);
        await tx.messagingInstallation.updateMany({
          where,
          data: { channelError: error, channelState: state },
        });
      });
      await this.connections.changed(row);
    };
    const dir = join(this.dataDir, "channels", provider);
    let newest: string | undefined;
    let scanning = row.channelState === "scan";
    for await (const release of this.candidates(dir)) {
      newest ??= release.version;
      if (unhealthy.has(release.version)) continue;
      let updating = false;
      lease.signal.throwIfAborted();
      let ready = false;
      /** Whether it got as far as answering customers before it stopped. */
      let answered = false;
      let stopped: ZaloError | undefined;
      let detail: string | undefined;
      const echoes = new Set<string>();
      let sending: Promise<unknown> = Promise.resolve();
      const current = async () => {
        lease.signal.throwIfAborted();
        const active = await this.connections.active(row.id);
        if (!active || active.channelSession !== row.channelSession)
          throw new ChannelFailure("unavailable");
        return active;
      };
      // Zalo tells a personal account of a message once, so a server restarting or a database out
      // of reach for a moment must not lose it. Intake keeps one per event, in the chat's order.
      const intake = new Map<string, Promise<void>>();
      const takeIn = async (event: Extract<Event, { type: "inbound" }>) => {
        if (!ready) throw new ChannelFailure("unavailable");
        const { chat, self, event: id } = event.message;
        if (self) {
          await sending;
          if (echoes.has(id)) return;
        }
        const before = intake.get(chat);
        const taken = Promise.allSettled([before]).then(() => {
          // From its own turn: waiting behind another message must not use up its time.
          const deadline = deadlineSignal(INTAKE_MS, lease.signal);
          return retry(
            async () => {
              deadline.throwIfAborted();
              const result = await this.relay.send(await current(), event);
              if (result.error) throw new ChannelFailure(result.error);
            },
            {
              // An official account's webhook is sent again by Zalo itself.
              attempts: row.channelWay === "oa" ? 1 : Infinity,
              delayMs: INTAKE_DELAYS_MS,
              signal: deadline,
              retryable: () => true,
            },
          );
        });
        intake.set(chat, taken);
        try {
          await taken;
        } finally {
          if (intake.get(chat) === taken) intake.delete(chat);
        }
      };
      const emit = async (event: Event) => {
        if (event.type === "inbound") return takeIn(event);
        const active = await current();
        switch (event.type) {
          case "credentials-changed":
            await this.connections.replace(active, event.credentials, undefined, lease);
            if (event.credentials.way === "personal" && event.credentials.qr?.state === "expired") {
              stopped = "login_required";
              child.stop();
            }
            break;
          case "ready": {
            const key = `${active.channelWay}:${event.account}`;
            try {
              await prisma.$transaction(async (tx) => {
                await assertLeaseHeld(tx, lease);
                const updated = await tx.messagingInstallation.updateMany({
                  where: { ...where, workspaceId: { in: [key, `pending:${row.id}`] } },
                  data: { workspaceId: key, channelState: "connected", channelError: null },
                });
                if (!updated.count) throw new ChannelFailure("account_in_use");
                await inheritCustomerCare(tx, businessScope(row));
              });
              scanning = false;
              ready = true;
              await this.connections.changed(row);
            } catch (error) {
              stopped = isUniqueViolation(error) ? "account_in_use" : failure(error);
              child.stop();
              throw new ChannelFailure(stopped);
            }
            break;
          }
          case "status":
            stopped = event.error;
            detail = event.detail;
            child.stop();
        }
      };
      const start = async () => {
        const active = await current();
        return {
          type: "start" as const,
          credentials: await this.connections.read(active),
          webhook: this.connections.botAddress(active),
        };
      };
      const child = whenNeeded(
        (emit) => this.launch(release.source, emit, lease.signal),
        emit,
        start,
        lease.signal,
      );
      let unsubscribe: (() => Promise<void>) | undefined;
      try {
        const description = await child.call({ type: "describe" }, 5000);
        const command = await start();
        const { credentials } = command;
        if (!description.ways?.includes(credentials.way)) continue;
        scanning = credentials.way === "personal" && !credentials.session;
        if (scanning && row.channelState !== "scan") await status(null, "scan");
        unsubscribe = await this.relay.listen(row.id, async (active, payload) => {
          if (payload.type === "inbound" || !ready || active.channelSession !== row.channelSession)
            return { error: "unavailable" };
          await current();
          if (payload.type === "webhook") return child.call(payload, 55000);
          const deliver = async () => {
            const { outboundId, claimedAt, byPerson: _, ...command } = payload;
            const claim = new Date(claimedAt);
            const outbox = {
              id: outboundId,
              threadId: `${provider}~${row.id}:biz:${payload.group ? "group" : "user"}:${payload.chat}`,
              kind: "team",
              status: "sent",
              providerHandle: null,
              claimedAt: claim,
            };
            // Zalo has no idempotency key. A crash after this write must never replay the send.
            // Holding the chat's row orders it with a takeover: one of the two sees the other.
            const chat = await prisma.$transaction(async (tx) => {
              const [open] = await tx.externalConversation.updateManyAndReturn({
                where: {
                  ...businessScope(active),
                  botId: active.botId,
                  externalKey: `${payload.group ? "group" : "user"}:${payload.chat}`,
                  channelPaused: payload.byPerson ? { not: null } : false,
                },
                data: { botId: active.botId },
                select: { channelInboundAt: true },
              });
              if (!open) return undefined;
              const reserved = await tx.messagingOutbound.updateMany({
                where: { ...outbox, deliveryStatus: null },
                data: { deliveryStatus: "unknown", updatedAt: claim },
              });
              return reserved.count ? open : undefined;
            });
            if (!chat) return { rejected: true };
            const result = await child
              .call({ ...command, lastInbound: chat.channelInboundAt?.getTime() }, 45000)
              .catch(() => ({ error: "unavailable" as const, handle: undefined }));
            if (result.handle) {
              await prisma.messagingOutbound.updateMany({
                where: { id: outboundId, deliveryStatus: "unknown", providerHandle: null },
                data: {
                  provider,
                  providerHandle: `${row.id}:${result.handle}`,
                  deliveryStatus: "accepted",
                  status: "sent",
                  claimedAt: null,
                },
              });
              echoes.add(result.handle);
              if (echoes.size > 512) echoes.delete(echoes.values().next().value!);
            } else if (result.error && result.error !== "unavailable") {
              await prisma.messagingOutbound.updateMany({
                where: { ...outbox, deliveryStatus: "unknown" },
                data: { deliveryStatus: null, updatedAt: claim },
              });
            }
            if (result.error === "login_required" || result.error === "invalid_credentials") {
              // Only signing in again helps, so the owner has to see it on the connection.
              stopped = result.error;
              child.stop();
            } else await status(result.error ?? null);
            return result.error === "unavailable" ? { ...result, rejected: true } : result;
          };
          // A personal account sends one message at a time, slowly. One that waits its turn here
          // is not marked as handed over, and is not cut off with the time of those before it.
          const sent = row.channelWay === "personal" ? sending.then(deliver) : deliver();
          sending = Promise.allSettled([sending, sent]).then(() => undefined);
          return sent;
        });
        const started = await child.call(command);
        const entry = this.running.get(row.id);
        if (entry) entry.resting = started.resting;
        if (started.error) {
          stopped ??= started.error;
          detail ??= started.detail;
        } else {
          const monitor = new AbortController();
          void child.exited.then(() => monitor.abort());
          let checkedAt = Date.now();
          while (!monitor.signal.aborted) {
            await abortableDelay(30000, monitor.signal);
            if (!monitor.signal.aborted && (await child.call({ type: "health" }, 5000)).error)
              break;
            if (ready && Date.now() - checkedAt >= 6 * 3600000) {
              checkedAt = Date.now();
              if (await hasChannelUpdate(dir, newest)) {
                updating = true;
                break;
              }
            }
          }
        }
      } catch (error) {
        stopped ??= failure(error);
      } finally {
        // What arrives from here on waits for the next connection instead of failing in this one.
        answered = ready;
        ready = false;
        await unsubscribe?.();
        child.stop();
        await child.exited;
      }
      lease.signal.throwIfAborted();
      // A downloaded release that never got going may be the one at fault; the packaged one decides.
      const conclusive = answered || scanning || release.version === packaged;
      if (stopped)
        getLogger().warn("channel stopped", {
          provider,
          way: row.channelWay,
          reason: stopped,
          answer: detail,
        });
      if (stopped && terminal(stopped) && conclusive) {
        await status(stopped, scanning && stopped === "login_required" ? "expired" : "error");
        return;
      }
      if (updating) {
        // Nothing is wrong: the next start takes the newer release.
        await status(null, "starting");
        throw new ChannelFailure("unavailable");
      }
      if (answered && release.version !== packaged) unhealthy.add(release.version);
    }
    await status("unavailable", scanning ? "scan" : "starting");
    throw new ChannelFailure("unavailable");
  }
}
