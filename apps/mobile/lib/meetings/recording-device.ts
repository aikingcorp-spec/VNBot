import { t } from "@lingui/core/macro";
import type { MeetingBot, MeetingDevice } from "@rakazo/chat-ui/in-person-meeting";
import { VOICE_LIVE_SAMPLE_RATE } from "@rakazo/contracts/voice-live";
import { bytesToBase64, ClientError } from "@rakazo/core";
import { Directory, FileMode, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { captureApiRequestContext, currentApiBase } from "../api/api";
import {
  currentReadySessionGeneration,
  currentSessionAccountGeneration,
  loadVerifiedScope,
  subscribeSessionGeneration,
} from "../api/session";
import { captureSessionScope, verifiedScope } from "../api/verified-scope";
import { startCallBackground, stopCallBackground } from "../calls/call-background";
import { getSnapshot } from "../calls/call-session";
import { currentForeground } from "../platform/app-foreground";
import { microphonePermission, transcribeClip } from "../voice/voice-clip";
import { recordingStore } from "./recording-store";

type MeetingAudio = {
  prepareMeetingStorage(): Promise<void>;
  startMeeting(uri: string, sampleRate: number): Promise<void>;
  stopMeeting(uri: string): Promise<void>;
  addListener(
    event: "onMeetingBlock",
    listener: (block: { uri: string; index: number }) => void,
  ): { remove(): void };
  addListener(
    event: "onMeetingLevel",
    listener: (sample: { uri: string; level: number }) => void,
  ): { remove(): void };
  addListener(
    event: "onMeetingError",
    listener: (error: { uri: string }) => void,
  ): { remove(): void };
};

function recordingAccount() {
  const account = currentSessionAccountGeneration();
  return currentReadySessionGeneration() < account ? null : account;
}

// Clear the library and cached bot immediately on account changes, including split-view server switches.
export function useRecordingAccount() {
  return useSyncExternalStore(subscribeSessionGeneration, recordingAccount, recordingAccount);
}

export function mobileMeetingDevice(
  spaceId?: MeetingBot["spaceId"],
  onLevel?: (level: number) => void,
): MeetingDevice {
  const current = captureSessionScope();
  let root: Directory;
  return {
    async open() {
      const saved = await loadVerifiedScope();
      const user = saved?.apiBase === currentApiBase() ? saved : await verifiedScope();
      if (!current()) throw new Error("Session changed");
      root = new Directory(
        Paths.document,
        "meetings",
        ...[user.apiBase, user.userId].map((part) => `id-${encodeURIComponent(part)}`),
      );
      if (Platform.OS === "ios") {
        const { requireNativeModule } = await import("expo-modules-core");
        await requireNativeModule<MeetingAudio>("RakazoLiveAudio").prepareMeetingStorage();
      }
      return recordingStore(root);
    },
    async capture(signal, recording, interrupted) {
      const { requireOptionalNativeModule } = await import("expo-modules-core");
      const audio = requireOptionalNativeModule<MeetingAudio>("RakazoLiveAudio");
      if (!audio?.startMeeting || !(await microphonePermission(signal)).granted)
        throw new Error("Microphone unavailable");
      if (signal.aborted) return;
      if (getSnapshot()) throw new ClientError("CONFLICT", "Microphone in use", "MICROPHONE_BUSY");
      const uri = new Directory(root, recording.record.id).uri;
      const owner = Symbol("meeting");
      if (Platform.OS === "android") {
        const active = await startCallBackground(t`Recording meeting`, owner);
        if (!active || signal.aborted) {
          await stopCallBackground(owner);
          if (signal.aborted) return;
          throw new Error("Microphone service unavailable");
        }
      }
      const blocks = audio.addListener("onMeetingBlock", (event) => {
        // The next full block catches up after unlock without reading protected files while asleep.
        if (event.uri === uri && !signal.aborted && currentForeground())
          recording.nativeBlock(event.index);
      });
      const levels = onLevel
        ? audio.addListener("onMeetingLevel", (event) => {
            if (event.uri === uri && !signal.aborted && currentForeground()) onLevel(event.level);
          })
        : undefined;
      const errors = audio.addListener("onMeetingError", (event) => {
        if (event.uri === uri && !signal.aborted) interrupted();
      });
      const started = audio.startMeeting(uri, VOICE_LIVE_SAMPLE_RATE);
      recording.attachNative(async () => {
        blocks.remove();
        levels?.remove();
        errors.remove();
        try {
          // Startup failures propagate through capture as microphone errors.
          await started.then(
            () => audio.stopMeeting(uri),
            () => undefined,
          );
        } finally {
          await stopCallBackground(owner);
        }
      });
      await started;
    },
    async transcribe(wav, signal) {
      if (!spaceId) throw new Error("Missing meeting destination");
      const context = await captureApiRequestContext(spaceId);
      if (!current()) throw new Error("Session changed");
      return transcribeClip(
        { base64: bytesToBase64(wav), mimeType: "audio/wav" },
        signal,
        context,
        { prompt: false },
      );
    },
    async download(recording) {
      let folder: Directory;
      try {
        folder = await Directory.pickDirectoryAsync();
      } catch (error) {
        if (
          error instanceof Error &&
          "code" in error &&
          (error.code === "ERR_PICKER_CANCELLED" || error.code === "ERR_FILE_PICKING_CANCELLED")
        )
          return;
        throw error;
      }
      if (!current()) throw new Error("Session changed");
      const file = folder.createFile(
        `meeting-${recording.record.started}-${Date.now()}.wav`,
        "audio/wav",
      );
      try {
        const handle = file.open(FileMode.WriteOnly);
        try {
          for await (const block of recording.audio()) await handle.writeBytes(block);
        } finally {
          handle.close();
        }
      } catch (error) {
        if (file.exists) file.delete();
        throw error;
      }
    },
  };
}
