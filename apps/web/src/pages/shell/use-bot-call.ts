import type { Bot, VoiceStatus } from "@rakazo/contracts";
import { setCallMinimized, startCall, useCallSession } from "../../lib/calls/call-session";
import { useCallVoice } from "../../lib/calls/device-voice";

/** The call in progress, and calling a bot from the chat. */
export function useBotCall({
  phoneCallsEnabled,
  voiceStatus,
  realtimeVoice,
  openVoiceSettings,
}: {
  phoneCallsEnabled: boolean;
  voiceStatus: VoiceStatus | null;
  realtimeVoice?: { enabled: boolean; credentialId: string | null } | null;
  openVoiceSettings: () => void;
}) {
  const call = useCallSession();
  const voice = useCallVoice(phoneCallsEnabled ? voiceStatus : null);
  const realtime =
    realtimeVoice?.enabled && realtimeVoice.credentialId
      ? { credentialId: realtimeVoice.credentialId }
      : undefined;
  const outgoingCallsEnabled = Boolean(phoneCallsEnabled || realtime);
  const voiceReady = Boolean(voice.ready || realtime);
  function callBot(bot: Bot) {
    if (!outgoingCallsEnabled) return;
    if (!voiceReady) {
      openVoiceSettings();
      return;
    }
    startCall({
      botId: bot.id,
      botName: bot.name,
      botColor: bot.color,
      botAvatarSet: bot.avatarSet,
      deviceVoice: voice.deviceVoice,
      transcribe: Boolean(voiceStatus?.transcribe),
      realtime: realtime ?? Boolean(voiceStatus?.realtime && !voice.deviceVoice),
      threadId: bot.threadId,
    });
  }
  function voiceCallFor(bot: Bot | undefined) {
    if (!outgoingCallsEnabled || !bot) return undefined;
    const active = call?.botId === bot.id;
    return {
      ready: voiceReady,
      active,
      open: () => (active ? setCallMinimized(false) : callBot(bot)),
    };
  }
  return { call, callBot, voiceCallFor, voice, voiceReady, outgoingCallsEnabled };
}
