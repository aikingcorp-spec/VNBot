// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { deferred } from "./deferred.js";
import type { startChannel } from "./process.js";
import type { Command, Emit, Result } from "./protocol.js";
import { ChannelFailure } from "./protocol.js";
import type { Room } from "./room.js";

type Channel = ReturnType<typeof startChannel>;
type Start = Extract<Command, { type: "start" }>;

/** Long enough for the next line of the same chat to find it running. */
const REST_MS = 60_000;

/**
 * One account's program as a single one that never goes away. One that said it has nothing to
 * listen to is stopped a while after its last work, or as soon as another account needs its place,
 * and started again for the next.
 */
export function whenNeeded(
  open: (emit: Emit) => Channel,
  emit: Emit,
  start: () => Promise<Start>,
  signal: AbortSignal,
  room: Room,
  restMs = REST_MS,
  /** Whether one that has to listen after all, once woken, may keep its place for that. */
  mayListen: () => boolean = () => true,
  group?: object,
) {
  const done = deferred<void>();
  let ended = false;
  let resting = false;
  let unwanted = false;
  let working = 0;
  let timer: NodeJS.Timeout | undefined;
  let live: Channel | undefined;
  let waking: Promise<Result> | undefined;

  const busy = () => {
    clearTimeout(timer);
    room.works(rest);
  };
  const end = () => {
    ended = true;
    busy();
    signal.removeEventListener("abort", aborted);
    done.resolve();
  };
  // A running one ends with its process, so nothing takes the account over before that.
  const aborted = () => {
    if (!live) end();
  };
  const work = async <T>(run: () => Promise<T>) => {
    working++;
    busy();
    try {
      return await run();
    } finally {
      if (!--working && unwanted) live?.stop();
      else if (!working && resting && live && !ended) {
        timer = setTimeout(rest, restMs);
        timer.unref();
        room.idles(rest);
      }
    }
  };
  const rest = () => {
    busy();
    const child = live;
    live = undefined;
    child?.stop();
  };
  const launch = async (awake: boolean) => {
    const leave = await room.enter(signal, group);
    try {
      if (ended) throw new ChannelFailure("unavailable");
      const child = open((event) =>
        // The account is known to be connected already.
        awake && event.type === "ready" ? Promise.resolve() : work(() => emit(event)),
      );
      live = child;
      void child.exited.then(() => {
        leave();
        if (live === child) end();
      });
      return child;
    } catch (error) {
      leave();
      throw error;
    }
  };
  const wake = async () => {
    const child = await launch(true);
    try {
      const result = await child.call(await start());
      if (result.error) rest();
      else {
        resting = result.resting === true;
        unwanted = !resting && !mayListen();
      }
      return result;
    } catch (error) {
      // It knows no account yet, so the next message must not find it running.
      if (live === child) rest();
      throw error;
    }
  };
  /** Runs `task` with the program, started first if it rests; it is not run when that fails. */
  const use = (task: (program: Channel) => Promise<Result>) => {
    if (ended) return Promise.reject(new ChannelFailure("unavailable"));
    return work(async () => {
      await opened;
      if (ended) throw new ChannelFailure("unavailable");
      if (!live || waking) {
        waking ??= wake().finally(() => {
          waking = undefined;
        });
        const woken = await waking;
        if (woken.error || !live) return { error: woken.error ?? "unavailable" };
      }
      return task(live);
    });
  };

  signal.addEventListener("abort", aborted, { once: true });
  const opened = launch(false);
  opened.catch(() => {
    if (!live) end();
  });
  return {
    exited: done.promise,
    /** Whether it may be stopped between its work. */
    rests: () => resting,
    stop() {
      if (live) live.stop();
      else end();
    },
    use,
    async call(command: Command, timeout?: number): Promise<Result> {
      if (command.type === "health") {
        if (ended) throw new ChannelFailure("unavailable");
        const child = live;
        if (!child || waking) return {};
        const result = await child.call(command, timeout).catch((error: unknown) => {
          if (live === child) throw error;
          return {};
        });
        return live === child ? result : {};
      }
      return use(async (child) => {
        const result = await child.call(command, timeout);
        if (command.type === "start") resting = result.resting === true;
        return result;
      });
    },
  };
}
