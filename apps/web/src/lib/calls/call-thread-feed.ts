import type { ProductEvent, ThreadMessage, ThreadSnapshot } from "@rakazo/contracts";
import {
  errorStatus,
  isRunTerminalEvent,
  isRunWorking,
  isThreadSnapshotEvent,
  reduceThreadSnapshot,
  runThreadSubscription,
} from "@rakazo/core";
import {
  newLogoAvatarActivitySource,
  openLogoAvatarActivityFeed,
  webLogoAvatarActivity,
} from "../bots/logo-avatar-activity.js";
import type { RpcClient } from "../query/rpc.js";
import { recheckSessionOnUnauthorized } from "../query/rpc.js";
export function watchCallThread(
  botId: string,
  options: {
    rpc: RpcClient;
    isCurrent: (controller: AbortController) => boolean;
    snapshot: () => ThreadSnapshot | null;
    commit: (snapshot: ThreadSnapshot | null) => ThreadSnapshot | null;
    endCallSignedOut: () => void;
    finishedRunIds: Set<string>;
    onEvent: (event: ProductEvent) => void;
  },
) {
  const { rpc, commit, endCallSignedOut, finishedRunIds } = options;

  const controller = new AbortController();
  const avatarSource = newLogoAvatarActivitySource();
  let requestEpoch = 0;
  let acceptedEpoch = 0;
  const isCurrent = () => !controller.signal.aborted && options.isCurrent(controller);
  const load = async () => {
    if (!isCurrent()) return null;
    const request = ++requestEpoch;
    const next = await rpc.threads.get({ botId }, { signal: controller.signal });
    if (!isCurrent()) return null;
    const thread = options.snapshot();
    if (request < acceptedEpoch) return thread;
    if (thread?.threadId === next.threadId && thread.cursor > next.cursor) return thread;
    acceptedEpoch = request;
    webLogoAvatarActivity.reconcile(next);
    return commit(next);
  };
  // The subscription stops retrying on a 401 and a stalled session lookup may never route to
  // sign-in, so the call ends on any refused request. A session that expires mid-stream arrives
  // as an error inside an HTTP 200, which the response hook never sees: recheck it here too.
  const endOnUnauthorized = (error: unknown): never => {
    if (errorStatus(error) === 401 && isCurrent()) {
      recheckSessionOnUnauthorized(401);
      endCallSignedOut();
    }
    throw error;
  };
  const loadOrEnd = () => load().catch(endOnUnauthorized);
  const feed = { controller, load: loadOrEnd };
  async function* endOnUnauthorizedEvents(events: AsyncIterable<ProductEvent>) {
    try {
      yield* events;
    } catch (error) {
      endOnUnauthorized(error);
    }
  }
  function start() {
    void runThreadSubscription({
      signal: controller.signal,
      loadInitial: loadOrEnd,
      loadHead: () =>
        rpc.threads.head({ botId }, { signal: controller.signal }).catch(endOnUnauthorized),
      refresh: loadOrEnd,
      currentSnapshot: options.snapshot,
      subscribe: async (cursor, signal) =>
        endOnUnauthorizedEvents(
          await openLogoAvatarActivityFeed(avatarSource, options.snapshot(), cursor, signal, () =>
            rpc.threads.subscribe({ botId, cursor }, { signal }),
          ).catch(endOnUnauthorized),
        ),
      beforeEvent: (event) => webLogoAvatarActivity.apply(avatarSource, event),
      applyEvent: (event) => {
        if (event.runId && isRunTerminalEvent(event)) finishedRunIds.add(event.runId);
        if (isThreadSnapshotEvent(event)) commit(reduceThreadSnapshot(options.snapshot(), event));
      },
      onEvent: options.onEvent,
    });
  }
  return { feed, start };
}
export function runActive(snapshot: ThreadSnapshot | null) {
  return isRunWorking(snapshot?.run?.status);
}

/** One sentence after another, with a full stop only where the first has no ending of its own. */
export function thenSay(first: string, next: string): string {
  return /[.!?…]["'”’)\]]*\s*$/.test(first) ? `${first.trimEnd()} ${next}` : `${first}. ${next}`;
}

/**
 * A reply is only whole once its own run stopped. Speaking a message the run is
 * still streaming clips it, and later updates of the same id never get a turn.
 */
export function replyFinished(thread: ThreadSnapshot | null, message: ThreadMessage) {
  const run = thread?.activeRuns?.find((run) => run.id === message.runId) ?? thread?.run;
  if (!run) return true;
  if (message.runId && message.runId !== run.id) return true;
  return !isRunWorking(run.status);
}
