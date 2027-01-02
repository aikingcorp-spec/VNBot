import type { MessageBlock } from "@rakazo/contracts";
import { isSecretAskBlock } from "../asks/ask-kind.js";
import { isToolQuestionOpen } from "../messages/interactive-card-state.js";
import { sliceWellFormed } from "../primitives/utf8.js";
import { isApprovalAskBlock } from "../runs/action-approval.js";
import { speechFromBlocks } from "./speech-text.js";

/** The fields grouping reads; web `ThreadMessage` and mobile `MobileMessage` both satisfy it. */
export type VoiceChatMessage = {
  id: string;
  role: string;
  runId?: string;
  callId?: string;
  createdAt?: string;
  blocks: MessageBlock[];
};

export type VoiceChatGroup<T extends VoiceChatMessage = VoiceChatMessage> = {
  kind: "voiceChat";
  /**
   * List key: `call:<callId>` for a call's first group, `call:<callId>:<n>` for the
   * later segments after typed messages or input cards. Keying off the first message would
   * change when an older page extends a segment, remounting the card.
   */
  key: string;
  callId: string;
  messages: T[];
  /** The `voice_call` message the bot left when it hung up; it closes the group. */
  marker?: T;
};
export type ThreadItem<T extends VoiceChatMessage = VoiceChatMessage> =
  | { kind: "message"; message: T }
  | VoiceChatGroup<T>;

const SUMMARY_MAX = 120;

/**
 * Collapses each run of consecutive call messages into one group: a user
 * message carrying the call's `callId`, or a bot reply to a run already in the
 * group. Anything else ends the run — a typed user message breaks the group
 * even when it reuses the run of a call turn. The bot's `voice_call` marker
 * closes the group, so the work it does after hanging up renders as chat.
 */
export function groupVoiceChats<T extends VoiceChatMessage>(messages: T[]): ThreadItem<T>[] {
  return groupMessages(messages, true);
}

/** `liftCards` pulls what the call card cannot show out of the group; the group stays open. */
function groupMessages<T extends VoiceChatMessage>(
  messages: T[],
  liftCards: boolean,
): ThreadItem<T>[] {
  const items: ThreadItem<T>[] = [];
  let open: VoiceChatGroup<T> | undefined;
  let activeCallId: string | undefined;
  const openRunIds = new Set<string>();
  const segments = new Map<string, number>();
  const ended = new Set(
    messages.flatMap((message) =>
      isCallMarker(message) ? [message.callId ?? markedCall(message)] : [],
    ),
  );
  for (const message of messages) {
    const joinsByRun = message.role === "bot" && message.runId && openRunIds.has(message.runId);
    const callId = message.callId ?? (joinsByRun ? activeCallId : undefined);
    if (activeCallId !== callId) {
      activeCallId = callId;
      open = undefined;
      openRunIds.clear();
    }
    if (callId && message.runId && message.blocks[0]?.kind !== "call_request") {
      openRunIds.add(message.runId);
    }
    if (!callId || (liftCards && needsOwnPlace(message, ended.has(callId)))) {
      items.push({ kind: "message", message });
      continue;
    }
    // Resume after an input card in transcript order. A hang-up alone belongs to
    // the preceding segment so it doesn't create an empty call card.
    if (!open || (items.at(-1) !== open && !isCallMarker(message))) {
      const segment = (segments.get(callId) ?? 0) + 1;
      segments.set(callId, segment);
      open = {
        kind: "voiceChat",
        key: segment === 1 ? `call:${callId}` : `call:${callId}:${segment}`,
        callId,
        messages: [],
      };
      items.push(open);
    }
    open.messages.push(message);
    if (isCallMarker(message)) {
      open.marker = message;
      activeCallId = undefined;
      open = undefined;
      openRunIds.clear();
    }
  }
  return items;
}

/**
 * Newest bot turn still inside this call's open card. Typed turns and wrap-up sit outside.
 * A pending approval counts: its question is spoken, so it is not lifted out here.
 */
export function latestSpokenCallReply<T extends VoiceChatMessage>(
  messages: T[],
  callId: string,
): T | undefined {
  const groups = groupMessages(messages, false).filter(
    (item): item is VoiceChatGroup<T> => item.kind === "voiceChat" && item.callId === callId,
  );
  const group = groups.at(-1);
  if (!group || group.marker) return undefined;
  for (let index = group.messages.length - 1; index >= 0; index -= 1) {
    const message = group.messages[index];
    if (message?.role === "bot") return message;
  }
  return undefined;
}

/** Things a bot made or found. A closed call shows only what was said, so they would vanish in it. */
const RESULT_KINDS: ReadonlySet<MessageBlock["kind"]> = new Set([
  "app",
  "chart",
  "file",
  "image",
  "page",
  "products",
  "skill_draft",
]);

/**
 * A bot message a closed call would hide: something to look at, or a card still waiting on the
 * person. A plain question stays in a running call, where it is spoken and answered by voice;
 * once the call has ended only its card can answer it.
 */
function needsOwnPlace(message: VoiceChatMessage, ended: boolean): boolean {
  if (message.role !== "bot") return false;
  return message.blocks.some((block) => {
    if (RESULT_KINDS.has(block.kind)) return true;
    if (block.kind === "ask")
      return (
        block.status !== "answered" &&
        !block.expired &&
        !block.dismissed &&
        (ended || isApprovalAskBlock(block) || isSecretAskBlock(block))
      );
    if (block.kind === "choice") return ended && block.answerId === undefined;
    if (block.kind === "app_connect") return block.status === "pending";
    if (block.kind === "mcp_approval") return (block.status ?? "pending") === "pending";
    return isToolQuestionOpen(block);
  });
}

function markedCall(message: VoiceChatMessage): string | undefined {
  const marker = message.blocks[0];
  return marker?.kind === "voice_call" ? marker.callId : undefined;
}

function isCallMarker(message: VoiceChatMessage): boolean {
  return message.role === "bot" && message.blocks[0]?.kind === "voice_call";
}

/** The title the bot hung up with, else the first sentence of its first spoken reply. */
export function voiceChatSummary(group: VoiceChatGroup): string {
  const marker = group.marker?.blocks[0];
  const title = marker?.kind === "voice_call" ? marker.title.trim() : "";
  if (title) return title;
  let spoken = "";
  for (const message of group.messages) {
    if (message.role !== "bot" || message === group.marker) continue;
    spoken = speechFromBlocks(message.blocks).trim();
    if (spoken) break;
  }
  if (!spoken) return "";
  const end = spoken.search(/[.!?](\s|$)/u);
  const sentence = end === -1 ? spoken : spoken.slice(0, end + 1);
  return sentence.length > SUMMARY_MAX
    ? `${sliceWellFormed(sentence, SUMMARY_MAX - 1).trimEnd()}…`
    : sentence;
}

/** The connected time the caller recorded, else whole seconds between the first and last message. */
export function voiceChatDuration(group: VoiceChatGroup): number {
  const marker = group.marker?.blocks[0];
  if (marker?.kind === "voice_call" && marker.durationSeconds !== undefined) {
    return marker.durationSeconds;
  }
  const request = group.messages[0]?.blocks[0];
  if (request?.kind === "call_request" && request.durationSeconds !== undefined) {
    return request.durationSeconds;
  }
  const first = group.messages[0];
  const last = group.messages[group.messages.length - 1];
  if (!first || !last) return 0;
  const seconds = (Date.parse(last.createdAt ?? "") - Date.parse(first.createdAt ?? "")) / 1000;
  return Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
}
