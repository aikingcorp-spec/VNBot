import type { Bot, VoiceStatus } from "@rakazo/contracts";
import { useCallback, useLayoutEffect, useRef } from "react";
import { setCallMinimized, startCall, useCallSession } from "../../lib/calls/call-session";
import { useCallVoice } from "../../lib/calls/device-voice";

/** The call in progress, and calling a bot from the chat. */
export function useBotCall({
  bot,
  realtimeVoice,
  phoneCallsEnabled,
  voiceStatus,
  retryAccountVoice,
  openVoiceSettings,
  spaceId,
}: {
  bot: Bot | undefined;
  phoneCallsEnabled: boolean;
  realtimeVoice?: { enabled: boolean; credentialId: string | null } | null;
  /** Undefined while it loads, null when it could not. */
  voiceStatus: VoiceStatus | null | undefined;
  retryAccountVoice?: { run: () => void; busy: boolean };
  openVoiceSettings: () => void;
  /** The shell's Space, where its calls run. */
  spaceId: string | null;
}) {
  const call = useCallSession();
  const voice = useCallVoice(phoneCallsEnabled ? voiceStatus : null, realtimeVoice);
  const retry = !call && retryAccountVoice;
  const credentialId = realtimeVoice?.enabled ? realtimeVoice.credentialId : null;
  const outgoingCallsEnabled = Boolean(phoneCallsEnabled || credentialId);
  const voiceReady = voice.ready;
  const settings = useRef(openVoiceSettings);
  useLayoutEffect(() => {
    settings.current = openVoiceSettings;
  }, [openVoiceSettings]);
  const callBot = useCallback(() => {
    if (!outgoingCallsEnabled || !bot) return;
    if (!voiceReady) {
      settings.current();
      return;
    }
    startCall({
      botId: bot.id,
      botName: bot.name,
      botColor: bot.color,
      botAvatarSet: bot.avatarSet,
      deviceVoice: voice.deviceVoice,
      transcribe: Boolean(voice.transcribe),
      realtime: voice.realtime,
      realtimeOnly: voice.realtimeOnly,
      liveFallbacks: voice.liveFallbacks,
      threadId: bot.threadId,
      spaceId,
    });
  }, [
    bot,
    outgoingCallsEnabled,
    voiceReady,
    voice.deviceVoice,
    voice.transcribe,
    voice.realtime,
    voice.realtimeOnly,
    voice.liveFallbacks,
    spaceId,
  ]);
  const active = call?.botId === bot?.id;
  // Until the status loads, calling cannot tell a voice that is set up from one that is not.
  const loading =
    (!retry && realtimeVoice === null) || (!retry && !credentialId && voiceStatus === undefined);
  const canCall = Boolean(outgoingCallsEnabled && bot);
  const onCallBack = canCall && !loading && !retry ? callBot : undefined;
  const voiceCall = canCall
    ? {
        ready: voiceReady,
        loading: loading && !active,
        retry: retry || undefined,
        active,
        open: active ? () => setCallMinimized(false) : callBot,
      }
    : undefined;
  return {
    call,
    onCallBack,
    voiceCall,
    /** What an incoming call says about the voice, and how to put it right. */
    voice: {
      ...voice,
      voiceLoading: realtimeVoice === null || voiceStatus === undefined,
      retryVoice: retryAccountVoice,
      onVoiceSettings: openVoiceSettings,
    },
  };
}
