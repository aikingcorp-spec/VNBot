import type { MessageBlock } from "@rakazo/contracts";
import { ACTIVE_RUN_STATUSES } from "../runs/run-state.js";
import type { LiveThreadSnapshot } from "./thread-snapshot-events.js";

const requiresResponse = new Set<MessageBlock["kind"]>([
  "ask",
  "choice",
  "call_request",
  "catalog_requirement",
  "import_setup",
  "skill_draft",
]);
const otherConversation = new Set<MessageBlock["kind"]>([
  "bot_message_received",
  "bot_message_sent",
  "channel_message",
  "phone_call",
  "routine_event",
  "voice_call",
]);

function asksAtTheEnd(text: string) {
  const reply = text.trimEnd();
  const lastLine = reply.slice(reply.lastIndexOf("\n") + 1);
  return lastLine.includes("?") || lastLine.includes("？");
}

export function botReservesReplySlot(blocks: readonly MessageBlock[]): boolean {
  return blocks.some((block) => {
    if (requiresResponse.has(block.kind)) return true;
    switch (block.kind) {
      case "app_connect":
      case "connect":
      case "mcp_approval":
      case "tool_question":
        return block.status === "pending";
      case "computer":
        return true;
      case "text":
        return asksAtTheEnd(block.text);
      default:
        return false;
    }
  });
}

type ExchangeMessage = { role: string; blocks: readonly MessageBlock[] };

/** The short, plain-text part of an ordinary exchange that can support another question. */
export function chatSuggestionExchange(
  request: ExchangeMessage,
  reply: ExchangeMessage,
  replyBlocks: readonly MessageBlock[],
): { request: string; reply: string } | undefined {
  if (request.role !== "user" || reply.role !== "bot") return undefined;
  if ([...request.blocks, ...replyBlocks].some((block) => otherConversation.has(block.kind))) {
    return undefined;
  }
  if (botReservesReplySlot(replyBlocks)) return undefined;
  const text = (blocks: readonly MessageBlock[]) =>
    blocks
      .flatMap((block) => (block.kind === "text" && !block.peerInline ? [block.text] : []))
      .join("\n")
      .trim();
  const lastRequest = text(request.blocks);
  const lastReply = text(reply.blocks);
  if (!lastRequest || lastReply.length < 60) return undefined;
  return { request: lastRequest, reply: lastReply };
}

export function replySlotReserved(snapshot: LiveThreadSnapshot | null): boolean {
  const last = snapshot?.messages.at(-1);
  return (
    last?.role === "bot" &&
    botReservesReplySlot(
      snapshot?.messages
        .filter(
          (item) =>
            item.id === last.id || (last.runId && item.role === "bot" && item.runId === last.runId),
        )
        .flatMap((item) => item.blocks)
        .filter((block) =>
          ["text", "ask", "choice", "tool_question", "mcp_approval"].includes(block.kind),
        ) ?? [],
    )
  );
}

export function suggestionTarget(
  snapshot: LiveThreadSnapshot | null,
  meId: string | undefined,
): { threadId: string; messageId: string; botId?: string; groupId?: string } | undefined {
  if (!snapshot || !meId) return;
  const { botId, groupId, messages, run, activeRuns, threadId } = snapshot;
  const last = messages.at(-1);
  const request = messages.findLast((message) => message.role === "user");
  if (
    !last?.runId ||
    last.seq === undefined ||
    !last.createdAt ||
    !request ||
    request.author?.id !== meId ||
    request.seq === undefined ||
    request.seq >= last.seq ||
    last.callId ||
    request.callId ||
    (run?.id === last.runId && run.status !== "completed") ||
    [run, ...(activeRuns ?? [])].some(
      (item) => item && ACTIVE_RUN_STATUSES.some((status) => status === item.status),
    ) ||
    Date.now() - Date.parse(last.createdAt) > 10 * 60_000 ||
    replySlotReserved(snapshot)
  )
    return;
  if (groupId) {
    const addressed = messages.find((message) => message.id === request.replyToMessageId);
    if (addressed?.role !== "bot" || addressed.botId !== last.botId) return;
  }
  if (!groupId && !botId) return;
  const runBlocks = messages
    .filter((message) => message.role === "bot" && message.runId === last.runId)
    .flatMap((message) => message.blocks);
  if (!chatSuggestionExchange(request, last, runBlocks)) return;
  return { threadId, messageId: last.id, ...(groupId ? { groupId } : { botId }) };
}
