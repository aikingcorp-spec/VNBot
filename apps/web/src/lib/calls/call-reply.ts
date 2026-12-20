import type { ThreadMessage, ThreadSnapshot } from "@rakazo/contracts";
import { isRunWorking } from "@rakazo/core";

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

export function thenSay(first: string, next: string): string {
  return /[.!?…]["'”’)\]]*\s*$/.test(first) ? `${first.trimEnd()} ${next}` : `${first}. ${next}`;
}
