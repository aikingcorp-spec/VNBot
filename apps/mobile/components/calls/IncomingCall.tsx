import { useLingui } from "@lingui/react/macro";
import { bestEffort } from "@rakazo/logging/best-effort";
import { createAudioPlayer } from "expo-audio";
import { useRouter } from "expo-router";
import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState, Modal, StyleSheet, Text, Vibration, View } from "react-native";
import { captureApiRequestContext, rpc } from "../../lib/api/api";
import { errorText } from "../../lib/api/user-error";
import { useCallSession } from "../../lib/calls/call-session";
import {
  getIncomingCall,
  IncomingCallVoiceSetupError,
  respondInApp,
  subscribeIncomingCalls,
  usesNativeIncomingCallRingtone,
} from "../../lib/calls/incoming-calls";
import { useMobileTokens } from "../../lib/native/native";
import { activateVoiceAudio } from "../../lib/voice/voice";
import { BotAvatar } from "../bots/bot-avatar";
import { NativeActionButton } from "../native/native-action-button";

export function IncomingCall() {
  const incoming = useSyncExternalStore(subscribeIncomingCalls, getIncomingCall, getIncomingCall);
  const active = useCallSession();
  const router = useRouter();
  const tokens = useMobileTokens();
  const { t } = useLingui();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; needsVoiceSettings: boolean } | null>(null);
  const [settingsOpenedFor, setSettingsOpenedFor] = useState<string>();
  const id = incoming?.incomingCall.callId;
  const visible = Boolean(id && id !== settingsOpenedFor && !active);
  useEffect(() => {
    setError(null);
    if (!visible || usesNativeIncomingCallRingtone()) return;
    const player = createAudioPlayer(require("../../assets/sounds/warm-start.m4a"));
    player.loop = true;
    let disposed = false;
    let playSeq = 0;
    const play = () => {
      const seq = ++playSeq;
      if (AppState.currentState === "active") {
        void activateVoiceAudio()
          .then(() => {
            if (!disposed && seq === playSeq) player.play();
          })
          .catch(() => undefined);
        Vibration.vibrate([0, 400, 300, 400, 1500], true);
      } else {
        player.pause();
        Vibration.cancel();
      }
    };
    play();
    const subscription = AppState.addEventListener("change", play);
    return () => {
      disposed = true;
      subscription.remove();
      // Not remove(): on Android that leaves the looping player running until garbage collection.
      player.release();
      Vibration.cancel();
    };
  }, [id, visible]);
  if (!incoming || !visible) return null;
  const respond = async (action: "answer" | "decline") => {
    setBusy(true);
    setError(null);
    try {
      await respondInApp(incoming, action);
    } catch (error) {
      setError({
        message: errorText(error, t`Something went wrong. Try again.`),
        needsVoiceSettings: error instanceof IncomingCallVoiceSetupError,
      });
    } finally {
      setBusy(false);
    }
  };
  async function openVoiceSettings(spaceId: string | undefined) {
    if (busy) return;
    setBusy(true);
    try {
      const overrides = spaceId
        ? await bestEffort(
            "read call Space settings",
            captureApiRequestContext(spaceId).then((requestContext) =>
              rpc("spaceSettings/overrides", undefined, { requestContext }),
            ),
          )
        : undefined;
      if (getIncomingCall()?.incomingCall.callId !== id) return;
      setSettingsOpenedFor(id);
      router.push(
        spaceId && overrides?.includes("voice")
          ? { pathname: "/voice", params: { spaceId } }
          : "/voice",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      visible
      presentationStyle="fullScreen"
      // Back must not reject the call; only Decline does.
      onRequestClose={() => {}}
    >
      <View
        style={[styles.screen, { backgroundColor: tokens.background }]}
        accessibilityViewIsModal
      >
        <BotAvatar
          identity={incoming.id}
          color={incoming.color}
          avatarSet={incoming.avatarSet}
          size={120}
        />
        <Text style={[styles.name, { color: tokens.foreground }]}>{incoming.name}</Text>
        {error ? (
          <Text accessibilityRole="alert" style={{ color: tokens.destructive }}>
            {error.message}
          </Text>
        ) : null}
        {error?.needsVoiceSettings ? (
          <NativeActionButton
            label={t`Voice settings`}
            prominence="secondary"
            fill={false}
            disabled={busy}
            onPress={() => void openVoiceSettings(incoming.spaceId)}
          />
        ) : null}
        <View style={{ flexDirection: "row", gap: 32 }}>
          <NativeActionButton
            label={t`Decline`}
            fill={false}
            prominence="destructive"
            disabled={busy}
            onPress={() => void respond("decline")}
          />
          <NativeActionButton
            label={t({ message: "Answer", context: "incoming call" })}
            fill={false}
            disabled={busy}
            onPress={() => void respond("answer")}
          />
        </View>
      </View>
    </Modal>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: "center", justifyContent: "center", gap: 32, padding: 32 },
  name: { fontSize: 28, fontWeight: "600" },
});
