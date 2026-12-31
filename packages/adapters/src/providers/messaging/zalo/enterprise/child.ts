// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { withAbort } from "@rakazo/core";
import { Bot } from "./bot.js";
import { deferred } from "./deferred.js";
import { OfficialAccount } from "./oa.js";
import { Personal } from "./personal.js";
import type { Command, Emit, Result } from "./protocol.js";
import { failure, failureDetail, MAX_WAITING, PERSONAL_LIMIT, ToChild } from "./protocol.js";

class Account {
  private pending = new Map<string, (ok: boolean) => void>();
  private readyAt?: number;
  private provider?: Bot | Personal | OfficialAccount;
  private stopping = false;

  constructor(private account?: number) {}

  failed() {
    if (this.provider instanceof Personal) this.provider.failed("unavailable");
  }

  saved(id: string, saved: boolean) {
    this.pending.get(id)?.(saved);
  }
  private emit: Emit = async (event) => {
    if (this.stopping || (this.pending.size >= MAX_WAITING && event.type !== "status"))
      throw new Error("Event refused");
    if (event.type === "ready") this.readyAt = Date.now();
    if (event.type === "inbound") event.message.readyAt = this.readyAt;
    const id = randomUUID();
    const ack = deferred<boolean>();
    this.pending.set(id, ack.resolve);
    try {
      process.send!({ v: 1, account: this.account, id, event });
      // Longer than the worker keeps trying to hand a message in.
      if (!(await withAbort(ack.promise, AbortSignal.timeout(240_000))))
        throw new Error("Event refused");
    } finally {
      this.pending.delete(id);
    }
  };

  async receive(command: Command): Promise<Result> {
    if (this.stopping) return { error: "unavailable" };
    switch (command.type) {
      case "describe":
        return { ways: ["bot", "oa", "personal"] };
      case "setup":
        return {
          step: command.way === "personal" ? "qr" : command.way === "oa" ? "oauth" : "token",
        };
      case "health":
        return {};
      case "stop":
        this.stopping = true;
        for (const resolve of this.pending.values()) resolve(false);
        if (this.provider instanceof Personal) await this.provider.stop();
        accounts.delete(this.account);
        if (!this.account) process.disconnect?.();
        return {};
      case "start": {
        const c = command.credentials;
        if (this.provider || (this.account && c.way !== "personal"))
          return { error: "unavailable" };
        if (c.way === "bot") {
          const bot = new Bot(c, this.emit);
          this.provider = bot;
          if (await bot.start(command.webhook)) return { resting: true };
          void (async () => {
            while (process.connected) await bot.poll();
          })().catch((error) =>
            this.emit({ type: "status", error: failure(error), detail: failureDetail(error) }),
          );
        } else if (c.way === "oa") {
          this.provider = new OfficialAccount(c, this.emit);
          await this.provider.start();
          return { resting: true };
        } else {
          const personal = new Personal(this.emit, undefined, c.audience);
          this.provider = personal;
          void personal
            .start(c.session, undefined, command.since)
            .catch((error) => personal.failed(failure(error)));
        }
        return {};
      }
      case "send":
        return this.provider
          ? { handle: await this.provider.send(command) }
          : { error: "unavailable" };
      case "webhook":
        return {
          rejected: !(
            this.provider instanceof OfficialAccount &&
            (await this.provider.webhook(command.raw, command.signature))
          ),
        };
    }
  }
}

const accounts = new Map<number | undefined, Account>();
let latest = 0;
// The SDK's async WebSocket callback can reject before it emits an error. Keep only the
// handle in async context so callbacks cannot retain a stopped account's credentials.
const listening = new AsyncLocalStorage<number>();
process.on("unhandledRejection", () => {
  const handle = listening.getStore();
  if (!handle) process.exit(1);
  accounts.get(handle)?.failed();
});
process.on("disconnect", () => process.exit(0));
process.on("message", async (raw) => {
  const parsed = ToChild.safeParse(raw);
  if (!parsed.success) return;
  const frame = parsed.data;
  const { account, id } = frame;
  let owner = accounts.get(account);
  if ("saved" in frame) {
    owner?.saved(id, frame.saved);
    return;
  }
  // Only the initial handshake allocates a handle. A delayed start cannot resurrect a lease.
  if (
    !owner &&
    (account === undefined
      ? !latest
      : frame.command.type === "describe" &&
        account === latest + 1 &&
        !accounts.has(undefined) &&
        accounts.size < PERSONAL_LIMIT)
  ) {
    latest = account ?? 0;
    owner = new Account(account);
    accounts.set(account, owner);
  }
  const result: Result = owner
    ? await (account
        ? listening.run(account, () => owner.receive(frame.command))
        : owner.receive(frame.command)
      ).catch((error) => ({
        error: failure(error),
        detail: failureDetail(error),
      }))
    : { error: "unavailable" };
  if (process.connected) process.send!({ v: 1, account, id, result });
});
