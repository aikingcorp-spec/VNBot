import type { BotAvatarSet, MessageBlock } from "@rakazo/contracts";
import type { CallExchange } from "@rakazo/core";
import { useSyncExternalStore } from "react";
import { setActiveCall } from "./call-runtime-hooks";

/** `ringing` until the call picks up; the rest describe the conversation. */
type CallPhase = "ringing" | "listening" | "thinking" | "speaking";

export interface CallApproval {
  messageId: string;
  runId: string;
  block: Extract<MessageBlock, { kind: "ask" }>;
}

export interface CallState {
  botId: string;
  botName: string;
  botColor: string;
  botAvatarSet?: BotAvatarSet;
  /** When the call picked up; null while it is still ringing. */
  connectedAt: number | null;
  phase: CallPhase;
  /** The connection is lost and the call is being taken back. */
  reconnecting?: boolean;
  muted: boolean;
  microphoneError?: string;
  /** The call window is tucked away; the call keeps running. */
  minimized: boolean;
  transcriptOpen: boolean;
  approval?: CallApproval;
  caption: string;
  heard: string;
  exchanges: CallExchange[];
}

export interface StartCallOptions {
  botId: string;
  botName: string;
  botColor?: string;
  botAvatarSet?: BotAvatarSet;
  transcribe?: boolean;
  /** True when the configured voice provider supports bidirectional realtime speech-to-speech. */
  realtime?: boolean | { credentialId: string };
  liveFallbacks?: boolean;
  /** A live call that cannot start ends: going on turn by turn would use another account's credit. */
  realtimeOnly?: boolean;
  deviceVoice?: SpeechSynthesisVoice;
  autoLanguage?: boolean;
  /** The bot called and the user picked up: no ringing, and the bot speaks first. */
  answered?: {
    callId: string;
    opening: string;
    /** Told once whether the call went on from there, or never started. */
    settle?: (started: boolean) => void;
  };
  /** The chat the call was placed from; a turn after the bot moves this person elsewhere ends it. */
  threadId?: string;
  /** The Space of that chat; unset takes the one selected now. Another tab's switch never moves it. */
  spaceId?: string | null;
}

export let state: CallState | null = null;

// Start and hang-up publish after the associated audio and thread state is ready.
export function replaceCallState(next: CallState | null) {
  state = next;
}
const watchers = new Set<() => void>();

export function subscribe(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
}

export function getSnapshot(): CallState | null {
  return state;
}

export function useCallSession(): CallState | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function emit() {
  setActiveCall(state !== null);
  for (const watcher of [...watchers]) watcher();
}

export function set(patch: Partial<CallState>) {
  if (!state) return;
  state = { ...state, ...patch };
  emit();
}

export function ring(
  call: Pick<CallState, "botId" | "botName" | "botAvatarSet"> & { botColor?: string | null },
) {
  replaceCallState({
    botId: call.botId,
    botName: call.botName,
    botColor: call.botColor ?? "",
    botAvatarSet: call.botAvatarSet,
    connectedAt: null,
    phase: "ringing",
    muted: false,
    minimized: false,
    transcriptOpen: false,
    caption: "",
    heard: "",
    exchanges: [],
  });
}

export function toggleTranscript(): void {
  if (!state) return;
  set({ transcriptOpen: !state.transcriptOpen });
}

export function setCallMinimized(minimized: boolean): void {
  if (!state) return;
  set({ minimized });
}
