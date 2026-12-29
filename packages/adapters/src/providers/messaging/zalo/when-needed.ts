import { deferred } from "./deferred.js";
import type { startChannel } from "./process.js";
import type { Command, Emit, Result } from "./protocol.js";
import { ChannelFailure } from "./protocol.js";

type Channel = ReturnType<typeof startChannel>;
type Start = Extract<Command, { type: "start" }>;

/** Long enough for the next line of the same chat to find it running. */
const REST_MS = 60_000;

/**
 * One account's program as a single one that never goes away. One that said it has nothing to
 * listen to is stopped a while after its last work, and started again for the next.
 */
export function whenNeeded(
  open: (emit: Emit) => Channel,
  emit: Emit,
  start: () => Promise<Start>,
  signal: AbortSignal,
  restMs = REST_MS,
): Channel {
  const done = deferred<void>();
  let ended = false;
  let resting = false;
  let working = 0;
  let timer: NodeJS.Timeout | undefined;
  let live: Channel | undefined;
  let waking: Promise<Result> | undefined;

  const end = () => {
    ended = true;
    clearTimeout(timer);
    signal.removeEventListener("abort", aborted);
    done.resolve();
  };
  // A running one ends with its process, so nothing takes the account over before that.
  const aborted = () => {
    if (!live) end();
  };
  const work = async <T>(run: () => Promise<T>) => {
    working++;
    clearTimeout(timer);
    try {
      return await run();
    } finally {
      if (!--working && resting && !ended) {
        timer = setTimeout(rest, restMs);
        timer.unref();
      }
    }
  };
  const rest = () => {
    const child = live;
    live = undefined;
    child?.stop();
  };
  const launch = (awake: boolean) => {
    const child = open((event) =>
      // The account is known to be connected already.
      awake && event.type === "ready" ? Promise.resolve() : work(() => emit(event)),
    );
    live = child;
    void child.exited.then(() => {
      if (live === child) end();
    });
    return child;
  };
  const wake = async () => {
    const command = await start();
    if (ended) throw new ChannelFailure("unavailable");
    const result = await launch(true).call(command);
    if (result.error) rest();
    return result;
  };

  signal.addEventListener("abort", aborted, { once: true });
  launch(false);
  return {
    exited: done.promise,
    stop() {
      if (live) live.stop();
      else end();
    },
    async call(command, timeout) {
      if (ended) throw new ChannelFailure("unavailable");
      if (command.type === "health") {
        const child = live;
        if (!child || waking) return {};
        const result = await child.call(command, timeout).catch((error: unknown) => {
          if (live === child) throw error;
          return {};
        });
        return live === child ? result : {};
      }
      return work(async () => {
        if (!live || waking) {
          waking ??= wake().finally(() => {
            waking = undefined;
          });
          const woken = await waking;
          if (woken.error || !live) return { error: woken.error ?? "unavailable" };
        }
        const result = await live.call(command, timeout);
        if (command.type === "start") resting = result.resting === true;
        return result;
      });
    },
  };
}
