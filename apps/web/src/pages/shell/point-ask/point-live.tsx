import { useLingui } from "@lingui/react/macro";
import type { LiveConsent } from "@rakazo/contracts";
import type { ScreenApproval } from "@rakazo/contracts/voice-live";
import { newClientId } from "@rakazo/core";
import { Button, Input } from "@rakazo/ui-web";
import { AudioLines, Keyboard, Mic, MicOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { LiveVoiceClient } from "../../../lib/calls/live-voice-client";
import { accountLiveConsent, approveLiveControl } from "../../../lib/calls/voice-consent";
import { desktopBridge } from "../../../lib/platform/desktop";
import { useQueryUserId } from "../../../lib/query/query";
import { createSpaceRpc, selectedSpaceId } from "../../../lib/query/rpc";
import { approvalText } from "./approval-text";

/** "gpt-6.1-terra" as people know it: "GPT-6.1 Terra". */
function modelName(id: string) {
  return id
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
    .replace(/^Gpt /, "GPT-");
}

export function PointLive({
  autoStart,
  autoStarted: startedBefore = false,
  onAutoStart,
  confirming = false,
  localSpeech,
  app,
  pointCredentialId: credentialId,
  targetApp,
  alternateApp,
  shareWindow,
  selection,
  onHighlight,
  deviceId,
  botId,
  close,
}: {
  autoStart?: boolean;
  /** This launch already started by itself once; a new start is the person's to ask for. */
  autoStarted?: boolean;
  onAutoStart?: () => void;
  /** The voice choice is being read again; starting by itself waits for it. */
  confirming?: boolean;
  localSpeech?: boolean;
  app: string;
  pointCredentialId?: string;
  targetApp: string;
  alternateApp?: string;
  shareWindow: (enabled: boolean, consent?: LiveConsent) => Promise<string | undefined> | undefined;
  selection?: string;
  onHighlight: (label: string, window?: string) => void;
  deviceId: string;
  botId?: string;
  close: () => void;
}) {
  const { t, i18n } = useLingui();
  const vi = i18n.locale === "vi";
  const userId = useQueryUserId();
  const [phase, setPhase] = useState<"idle" | "connecting" | "live" | "error">("idle");
  const [activeApp, setActiveApp] = useState(app);
  const [activity, setActivity] = useState<"listening" | "thinking" | "speaking">("listening");
  const [micReady, setMicReady] = useState(false);
  const [typing, setTyping] = useState(false);
  const [error, setError] = useState("");
  const [approval, setApproval] = useState<ScreenApproval>();
  const [microphoneError, setMicrophoneError] = useState("");
  const [caption, setCaption] = useState("");
  const [control, setControl] = useState<{ model?: string; ms?: number }>({});
  const [muted, setMuted] = useState(false);
  const client = useRef<LiveVoiceClient | null>(null);
  const active = useRef(false);
  const [draft, setDraft] = useState("");

  function stop() {
    if (active.current) void shareWindow(false);
    active.current = false;
    client.current?.close();
    client.current = null;
  }
  useEffect(() => stop, []);
  // Starts by itself once, and only on a voice choice that has just been read.
  const [waits] = useState(!autoStart || startedBefore);
  const autoStarted = useRef(waits);
  useEffect(() => {
    if (confirming || autoStarted.current) return;
    let mounted = true;
    queueMicrotask(() => {
      if (!mounted) return;
      autoStarted.current = true;
      onAutoStart?.();
      void start();
    });
    return () => {
      mounted = false;
    };
  }, [confirming]);

  async function start() {
    if (active.current) return;
    active.current = true;
    setPhase("connecting");
    setActiveApp(app);
    setActivity("listening");
    setApproval(undefined);
    setMicrophoneError("");
    setCaption("");
    setControl({});
    setMuted(false);
    setMicReady(false);
    const spaceId = selectedSpaceId();
    function fail(message?: string) {
      if (!active.current) return;
      stop();
      setError(
        vi && message === "Allow this app in a bot chat before using live control."
          ? "Hãy mở cuộc trò chuyện riêng với bot và cho phép bot thao tác trong ứng dụng này trước."
          : message || t`Couldn’t start live control. Check Voice settings and try again.`,
      );
      setPhase("error");
    }
    try {
      const rpc = createSpaceRpc(spaceId, userId ?? undefined);
      const [{ startLiveVoiceSession }, status, account] = await Promise.all([
        import("../../../lib/calls/live-voice-client"),
        autoStart && !credentialId
          ? rpc.aiConsent.status({ uses: ["voice"], liveVoice: true })
          : undefined,
        autoStart && credentialId ? rpc.voice.realtime.status() : undefined,
      ]);
      if (!active.current) return;
      const liveGrant = status
        ? await approveLiveControl(
            status,
            (consent) => shareWindow(true, consent),
            async (input) => {
              if (active.current) await rpc.aiConsent.allow(input);
            },
          )
        : account && credentialId
          ? await shareWindow(
              true,
              await accountLiveConsent(credentialId, account.recipient ?? t`Account voice`),
            )
          : await shareWindow(true);
      if (!active.current) return;
      if (!liveGrant) {
        active.current = false;
        if (autoStart) close();
        else setPhase("idle");
        return;
      }
      client.current = startLiveVoiceSession({
        botId,
        spaceId,
        vietnamese: vi,
        account: credentialId
          ? {
              credentialId,
              connect: async (offer, signal) =>
                (
                  await rpc.voice.realtime.connect(
                    { botId, offer, pointCredentialId: credentialId },
                    { signal },
                  )
                ).answer,
            }
          : undefined,
        callId: newClientId(),
        transcribe:
          localSpeech && !credentialId
            ? async (pcm) =>
                desktopBridge()?.pointAsk?.transcribe?.(navigator.language, pcm) ?? null
            : undefined,
        screen: { app: targetApp, selection, deviceId, liveGrant, alternateApp },
        onTextAccepted: (text) => {
          setDraft((current) => (current.trim() === text ? "" : current));
        },
        onApproval: setApproval,
        onApp: (name) => {
          setActiveApp(name);
          setCaption("");
        },
        onControl: (patch) => setControl((current) => ({ ...current, ...patch })),
        onHighlight,
        isActive: () => active.current,
        isMuted: () => false,
        onUpdate: (patch) => {
          if (patch.microphoneError) setMicrophoneError(patch.microphoneError);
          if (patch.microphoneReady) setMicReady(true);
          if (patch.phase) setActivity(patch.phase);
          if (patch.caption !== undefined) setCaption(patch.caption);
          // What was heard shows at once, so a wrong word is seen before the wrong thing is done.
          if (patch.heard) setCaption(`“${patch.heard}”`);
          if (patch.connectedAt) setPhase("live");
        },
        onFallback: fail,
        onEnd: (message) => (message ? fail(message) : close()),
      });
    } catch {
      fail();
    }
  }

  const seconds = (ms: number) =>
    (ms / 1000).toLocaleString(i18n.locale, { maximumFractionDigits: 1, minimumFractionDigits: 1 });

  if (phase === "idle" && waits)
    return (
      <Button
        className="me-2 rounded-full"
        variant="secondary"
        size="sm"
        onClick={() => void start()}
      >
        <AudioLines />
        {t`Live`}
      </Button>
    );
  return (
    <div className="point-live-session min-w-0 flex-1">
      {phase === "error" ? (
        <div className="flex flex-col gap-2 p-3 text-body-sm">
          <p className="break-words px-1">{error}</p>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => (autoStart ? close() : setPhase("idle"))}
            >
              {autoStart ? t`Close` : t`Back`}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2 p-2">
          <div className="flex items-center gap-2 ps-2">
            <AudioLines className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate text-body-sm">
              {phase !== "live"
                ? app
                  ? t`Connecting to ${app}…`
                  : t`Connecting…`
                : activity === "speaking"
                  ? t`Speaking`
                  : activity === "thinking"
                    ? t`Thinking…`
                    : muted || microphoneError
                      ? t`Mic off`
                      : micReady
                        ? t`Listening`
                        : t`Starting microphone…`}
              {phase === "live" && <span className="ms-2 text-muted-foreground">{activeApp}</span>}
            </span>
            {phase === "live" && !microphoneError && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t`Type a request`}
                aria-expanded={typing}
                onClick={() => setTyping(!typing)}
              >
                <Keyboard />
              </Button>
            )}
            {!microphoneError && (
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={phase !== "live"}
                aria-label={muted ? t`Unmute` : t`Mute`}
                onClick={() => {
                  client.current?.setMuted(!muted);
                  setMuted(!muted);
                }}
              >
                {muted ? <MicOff /> : <Mic />}
              </Button>
            )}
            <Button
              variant="destructive"
              size="sm"
              className="rounded-full"
              onClick={() => {
                stop();
                close();
              }}
            >{t`Stop`}</Button>
          </div>
          {microphoneError && (
            <p role="status" className="px-2 text-body-sm">
              {microphoneError}
            </p>
          )}
          {phase === "live" && control.model && (
            <p className="truncate px-2 text-label text-muted-foreground">
              {control.ms === undefined
                ? t`Using ${modelName(control.model)}`
                : t`Using ${modelName(control.model)}, acted in ${seconds(control.ms)} s`}
            </p>
          )}
          {caption && !approval && (
            <p
              role="status"
              className="max-h-40 overflow-auto whitespace-pre-wrap break-words px-2 pb-1 text-body-sm"
            >
              {caption}
            </p>
          )}
          {approval && (
            <div className="flex flex-col gap-2 px-2 text-body-sm">
              <p className="max-h-24 overflow-auto whitespace-pre-wrap break-words">
                {approval.switchApp
                  ? t`Switch to ${approvalText(approval.control)}?`
                  : approval.value === undefined
                    ? t`Click ${approvalText(approval.control)}?`
                    : t`Replace the contents of ${approvalText(approval.control)} with “${approvalText(approval.value)}”?`}
              </p>
              <div className="flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => client.current?.decide?.(approval.id, false)}
                >{t`Cancel`}</Button>
                <Button
                  size="sm"
                  onClick={() => client.current?.decide?.(approval.id, true)}
                >{t`Allow once`}</Button>
              </div>
            </div>
          )}
          {phase === "live" && (typing || microphoneError) && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const text = draft.trim();
                if (text) client.current?.sendText(text);
              }}
            >
              <Input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                maxLength={2000}
                placeholder={t`Type a request`}
                aria-label={t`Type a request`}
              />
            </form>
          )}
        </div>
      )}
    </div>
  );
}
