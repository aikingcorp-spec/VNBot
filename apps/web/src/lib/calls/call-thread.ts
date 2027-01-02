import { t } from "@lingui/core/macro";
import type { ThreadSnapshot } from "@rakazo/contracts";
import { answerableAskMessageIds, isApprovalAskBlock } from "@rakazo/core";
import { replyFinished } from "./call-reply.js";
import type { CallApproval } from "./call-state.js";

export function secretAskPrompt(): string {
  return t`Hang up, then enter the code on screen.`;
}

export function pendingApproval(
  snapshot: ThreadSnapshot,
  identity: string | null | undefined,
): CallApproval | undefined {
  if (!identity) return;
  const ids = answerableAskMessageIds(snapshot, identity);
  for (let i = snapshot.messages.length - 1; i >= 0; i--) {
    const message = snapshot.messages[i];
    if (!message?.runId || !ids.has(message.id)) continue;
    // The server answers the first open question in a message.
    const block = message.blocks.find((part) => part.kind === "ask" && part.status !== "answered");
    if (block?.kind === "ask" && isApprovalAskBlock(block))
      return { messageId: message.id, runId: message.runId, block };
  }
}

export function approvalUpdate(
  current: CallApproval | undefined,
  next: ThreadSnapshot,
  identity: string | null | undefined,
): { approval: CallApproval | undefined } | undefined {
  const approval = pendingApproval(next, identity);
  if (current?.block === approval?.block && current?.messageId === approval?.messageId)
    return undefined;
  return { approval };
}

export function latestCallReply(thread: ThreadSnapshot | null, replyRunId: string | null) {
  const messages = thread?.messages ?? [];
  // Only what the bot wrote after the caller's latest turn answers it. A run that stopped on a
  // card keeps its live progress message after the card; that is not a reply.
  const turnIndex = messages.findLastIndex((message) => message.role === "user");
  return messages
    .slice(turnIndex + 1)
    .findLast(
      (message) =>
        message.role === "bot" &&
        !(message.id.startsWith("progress:") && replyFinished(thread, message)) &&
        (!replyRunId || message.runId === replyRunId),
    );
}
