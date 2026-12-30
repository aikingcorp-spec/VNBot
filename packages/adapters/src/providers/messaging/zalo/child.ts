import { randomUUID } from "node:crypto";
import { withAbort } from "@rakazo/core";
import { Bot } from "./bot.js";
import { deferred } from "./deferred.js";
import { OfficialAccount } from "./oa.js";
import { Personal } from "./personal.js";
import type { Command, Emit, Result } from "./protocol.js";
import { failure, failureDetail, ToChild } from "./protocol.js";

const pending = new Map<string, (ok: boolean) => void>();
let readyAt: number | undefined;
const emit: Emit = async (event) => {
  if (event.type === "ready") readyAt = Date.now();
  if (event.type === "inbound") event.message.readyAt = readyAt;
  const id = randomUUID();
  const ack = deferred<boolean>();
  pending.set(id, ack.resolve);
  try {
    process.send!({ v: 1, id, event });
    // Longer than the worker keeps trying to hand a message in.
    if (!(await withAbort(ack.promise, AbortSignal.timeout(240_000))))
      throw new Error("Event refused");
  } finally {
    pending.delete(id);
  }
};
let provider: Bot | Personal | OfficialAccount | undefined;

async function receive(command: Command): Promise<Result> {
  switch (command.type) {
    case "describe":
      return { ways: ["bot", "oa", "personal"] };
    case "setup":
      return { step: command.way === "personal" ? "qr" : command.way === "oa" ? "oauth" : "token" };
    case "health":
      return {};
    case "stop":
      if (provider instanceof Personal) provider.stop();
      process.disconnect?.();
      return {};
    case "start": {
      if (provider) return { error: "unavailable" };
      const c = command.credentials;
      if (c.way === "bot") {
        const bot = new Bot(c, emit);
        provider = bot;
        if (await bot.start(command.webhook)) return { resting: true };
        void (async () => {
          while (process.connected) await bot.poll();
        })().catch((error) =>
          emit({ type: "status", error: failure(error), detail: failureDetail(error) }),
        );
      } else if (c.way === "oa") {
        provider = new OfficialAccount(c, emit);
        await provider.start();
        return { resting: true };
      } else {
        provider = new Personal(emit, undefined, c.audience);
        void provider
          .start(c.session, undefined, command.since)
          .catch((error) => emit({ type: "status", error: failure(error) }));
      }
      return {};
    }
    case "send":
      return provider ? { handle: await provider.send(command) } : { error: "unavailable" };
    case "webhook":
      return {
        rejected: !(
          provider instanceof OfficialAccount &&
          (await provider.webhook(command.raw, command.signature))
        ),
      };
  }
}
process.on("disconnect", () => process.exit(0));
process.on("message", async (raw) => {
  const parsed = ToChild.safeParse(raw);
  if (!parsed.success) process.exit(1);
  const frame = parsed.data;
  if ("saved" in frame) {
    pending.get(frame.id)?.(frame.saved);
    return;
  }
  const result = await receive(frame.command).catch((error) => ({
    error: failure(error),
    detail: failureDetail(error),
  }));
  if (process.connected) process.send!({ v: 1, id: frame.id, result });
});
