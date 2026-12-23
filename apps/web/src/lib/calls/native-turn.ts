import type { ThreadMessage, ThreadSnapshot } from "@rakazo/contracts";
import type { createCallSendTracker } from "@rakazo/core";
import {
  callClientNonce,
  callTurn,
  isApprovalAskBlock,
  isSecretAskBlock,
  speechFromBlocks,
} from "@rakazo/core";
import type { NativeVoice } from "../native-voice.js";
import type { RpcClient } from "../query/rpc.js";
import { set } from "./call-state";

export const nativePending = new Map<string, { runId: string | null; seen: Set<string> }>();

export async function delegateNativeTurn(
  id: string,
  text: string,
  {
    isCurrent,
    load,
    voice,
    botId,
    activeCallId,
    callSends,
    client,
  }: {
    isCurrent: () => boolean;
    load: () => Promise<ThreadSnapshot | null>;
    voice: NativeVoice;
    botId: string;
    activeCallId: string;
    client: RpcClient;
    callSends: ReturnType<typeof createCallSendTracker>;
  },
) {
  if (!isCurrent()) return;
  const thread = await load();
  if (!isCurrent()) return;
  const turn = callTurn(thread, text);
  if (turn.kind === "enter_code" || turn.kind === "approve_on_screen") {
    voice.reply(
      id,
      turn.kind === "enter_code"
        ? "Protected input is pending. Ask the user to enter it on screen, never by voice."
        : "Approval is pending. Ask the user to approve or deny it on screen.",
    );
    return;
  }
  const pending = {
    runId:
      turn.kind === "answer"
        ? turn.runId
        : turn.kind === "follow_up"
          ? (thread?.run?.id ?? null)
          : null,
    seen: new Set(thread?.messages.map((message) => message.id)),
  };
  nativePending.set(id, pending);
  set({ phase: "thinking", heard: text });
  const clientNonce = callClientNonce(activeCallId);
  const send =
    turn.kind === "answer"
      ? client.threads.answer({
          botId,
          runId: turn.runId,
          messageId: turn.messageId,
          answer: turn.answer,
          clientNonce,
        })
      : turn.kind === "follow_up"
        ? client.threads.followUp({ botId, text, clientNonce })
        : client.threads.send({ botId, text, clientNonce });
  const release = callSends.track(activeCallId, send);
  try {
    const receipt = await send;
    if (!isCurrent()) return;
    if ("runId" in receipt) pending.runId = receipt.runId ?? null;
    await load();
  } catch (error) {
    if (isCurrent()) {
      nativePending.delete(id);
      set({ phase: nativePending.size ? "thinking" : "listening" });
      throw error;
    }
  } finally {
    release();
  }
}

export function replyToNativeTurns(
  native: NativeVoice,
  thread: ThreadSnapshot | null,
  finishedRunIds: ReadonlySet<string>,
  replyFinished: (message: ThreadMessage) => boolean,
) {
  for (const [id, pending] of nativePending) {
    if (!pending.runId) continue;
    const reply = thread?.messages.findLast(
      (message) =>
        message.role === "bot" &&
        message.runId === pending.runId &&
        !message.id.startsWith("progress:") &&
        !pending.seen.has(message.id) &&
        replyFinished(message),
    );
    if (reply) {
      const text = speechFromBlocks(reply.blocks);
      const ask = reply.blocks.find((block) => block.kind === "ask" && block.status !== "answered");
      const secret = ask && isSecretAskBlock(ask);
      const approval = ask && isApprovalAskBlock(ask);
      const answer = secret
        ? "Protected input is required. Ask the user to enter it on screen, never by voice."
        : approval
          ? `${text} Approve or deny it on screen.`
          : text;
      if (answer) native.reply(id, answer);
      pending.seen.add(reply.id);
      if (approval) continue;
      nativePending.delete(id);
    } else if (finishedRunIds.has(pending.runId)) {
      native.reply(id, "Pi finished without a new reply. Do not claim the task succeeded.");
      nativePending.delete(id);
    }
  }
  set({ phase: nativePending.size ? "thinking" : "listening" });
}
