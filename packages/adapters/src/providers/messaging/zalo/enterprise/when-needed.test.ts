// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { expect, it, vi } from "vitest";
import { deferred } from "./deferred.js";
import type { Emit, Result } from "./protocol.js";
import { Room } from "./room.js";
import { whenNeeded } from "./when-needed.js";

function programs(answer: (count: number) => Result) {
  const opened: { stopped: boolean; emit: Emit; crash: () => void }[] = [];
  const open = (emit: Emit) => {
    const exited = deferred<void>();
    const program = {
      stopped: false,
      emit,
      crash: () => exited.resolve(),
    };
    const count = opened.push(program);
    return {
      exited: exited.promise,
      stop() {
        program.stopped = true;
        exited.resolve();
      },
      async call(command: { type: string }): Promise<Result> {
        if (command.type !== "start") return { handle: `sent-${count}` };
        await emit({ type: "ready", account: "shop" });
        return answer(count);
      },
    };
  };
  return { opened, open };
}
const start = {
  type: "start" as const,
  credentials: { way: "bot" as const, token: "1:sample" },
};
const send = { type: "send" as const, chat: "a", group: false, text: "Hello" };

it("stops a program with nothing to listen to, and starts it again for the next message", async () => {
  vi.useFakeTimers();
  try {
    const { opened, open } = programs(() => ({ resting: true }));
    const emit = vi.fn(async () => {});
    const stop = new AbortController();
    const channel = whenNeeded(open, emit, async () => start, stop.signal, new Room(() => 9), 1000);
    await channel.call(start);
    await vi.advanceTimersByTimeAsync(1000);
    expect(opened.map((program) => program.stopped)).toEqual([true]);
    expect(await channel.call({ type: "health" })).toEqual({});
    expect(opened).toHaveLength(1);

    const sent = await Promise.all([channel.call(send), channel.call(send)]);
    expect(sent).toEqual([{ handle: "sent-2" }, { handle: "sent-2" }]);
    // Connected once; waking up is nobody's news.
    expect(emit).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(opened.map((program) => program.stopped)).toEqual([true, true]);
    stop.abort();
    await channel.exited;
    await expect(channel.call(send)).rejects.toThrow();
  } finally {
    vi.useRealTimers();
  }
});

it("keeps one that listens running, and ends with it", async () => {
  vi.useFakeTimers();
  try {
    const { opened, open } = programs(() => ({}));
    const channel = whenNeeded(
      open,
      async () => {},
      async () => start,
      new AbortController().signal,
      new Room(() => 9),
      1000,
    );
    await channel.call(start);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(opened).toMatchObject([{ stopped: false }]);
    opened[0]!.crash();
    await channel.exited;
  } finally {
    vi.useRealTimers();
  }
});

it("says why it could not start again, and tries anew for the next message", async () => {
  vi.useFakeTimers();
  try {
    const { opened, open } = programs((count) =>
      count === 2 ? { error: "login_required" } : { resting: true },
    );
    const channel = whenNeeded(
      open,
      async () => {},
      async () => start,
      new AbortController().signal,
      new Room(() => 9),
      1000,
    );
    await channel.call(start);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await channel.call(send)).toEqual({ error: "login_required" });
    expect(opened[1]!.stopped).toBe(true);
    expect(await channel.call(send)).toEqual({ handle: "sent-3" });
  } finally {
    vi.useRealTimers();
  }
});

it("never runs more programs than there are places, and one at rest makes way", async () => {
  let live = 0;
  let peak = 0;
  const open = () => {
    const exited = deferred<void>();
    peak = Math.max(peak, ++live);
    let stopped = false;
    return {
      exited: exited.promise,
      stop() {
        if (stopped) return;
        stopped = true;
        live--;
        exited.resolve();
      },
      call: async (command: { type: string }): Promise<Result> =>
        command.type === "start" ? { resting: true } : { handle: "sent" },
    };
  };
  const room = new Room(() => 2);
  const stop = new AbortController();
  const accounts = Array.from({ length: 6 }, () =>
    whenNeeded(
      open,
      async () => {},
      async () => start,
      stop.signal,
      room,
    ),
  );
  await Promise.all(accounts.map((account) => account.call(start)));
  expect(await Promise.all(accounts.map((account) => account.call(send)))).toEqual(
    accounts.map(() => ({ handle: "sent" })),
  );
  expect(peak).toBe(2);
  stop.abort();
  for (const account of accounts) account.stop();
  await Promise.all(accounts.map((account) => account.exited));
  expect(live).toBe(0);
});

it("keeps one that has to listen after all once it was started again", async () => {
  vi.useFakeTimers();
  try {
    const { opened, open } = programs((count) => ({ resting: count === 1 }));
    const channel = whenNeeded(
      open,
      async () => {},
      async () => start,
      new AbortController().signal,
      new Room(() => 1),
      1000,
    );
    await channel.call(start);
    await vi.advanceTimersByTimeAsync(1000);
    await channel.call(send);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(opened.map((program) => program.stopped)).toEqual([true, false]);
    expect(channel.rests()).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it("retries startup after credentials cannot be read during a wake", async () => {
  vi.useFakeTimers();
  try {
    const { opened, open } = programs(() => ({ resting: true }));
    const credentials = vi.fn(async () => start).mockRejectedValueOnce(new Error("offline"));
    const channel = whenNeeded(
      open,
      async () => {},
      credentials,
      new AbortController().signal,
      new Room(() => 2),
      1000,
    );
    try {
      await channel.call(start);
      await vi.advanceTimersByTimeAsync(1000);
      await expect(channel.call(send)).rejects.toThrow("offline");
      const next = await channel.call(send);
      expect({
        attempts: credentials.mock.calls.length,
        stopped: opened[1]?.stopped,
        next,
      }).toEqual({ attempts: 2, stopped: true, next: { handle: "sent-3" } });
    } finally {
      channel.stop();
    }
  } finally {
    vi.useRealTimers();
  }
});

it("returns places after a failed spawn, a queued abort and an unexpected exit", async () => {
  const room = new Room(() => 1);
  const { opened, open } = programs(() => ({}));
  const account = (signal: AbortSignal, spawn = open) =>
    whenNeeded(
      spawn,
      async () => {},
      async () => start,
      signal,
      room,
    );
  const signal = new AbortController().signal;
  const failed = account(signal, () => {
    throw new Error("spawn failed");
  });
  await expect(failed.call(start)).rejects.toThrow("spawn failed");
  await failed.exited;
  const first = account(signal);
  await first.call(start);
  const stop = new AbortController();
  const queued = account(stop.signal);
  const last = account(signal);
  const abandoned = queued.call(start);
  stop.abort();
  await expect(abandoned).rejects.toThrow();
  await queued.exited;
  opened[0]!.crash();
  await first.exited;
  await last.call(start);
  expect(opened).toHaveLength(2);
  last.stop();
  await last.exited;
});

it("keeps the shared program base charged when the first listener leaves and frees a bot place", async () => {
  const room = new Room(() => 2);
  const controller = new AbortController();
  const group = {};
  const leaveFirst = await room.enter(controller.signal, group);
  const leaveSecond = await room.enter(controller.signal, group);
  const awake = vi.fn();
  const waking = room.enter(controller.signal).then((leave) => {
    awake();
    return leave;
  });
  await Promise.resolve();
  expect(awake).not.toHaveBeenCalled();
  leaveFirst();
  const rest = await waking;
  const another = room.enter(controller.signal);
  controller.abort();
  await expect(another).rejects.toThrow();
  rest();
  leaveSecond();
});
