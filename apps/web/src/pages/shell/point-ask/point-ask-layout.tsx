import { Trans, useLingui } from "@lingui/react/macro";
import type { RakazoDesktopPointSource } from "@rakazo/contracts";
import { pointAskFrameInset } from "@rakazo/contracts";
import {
  BotAvatar,
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@rakazo/ui-web";
import { AppWindow, AudioLines, Ellipsis, X } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  fixedInVoiceSettings,
  LiveVoiceBlockText,
} from "../../../components/call/LiveVoiceBlockText";
import { speaker } from "../../../lib/calls/tts";
import { pendingVoiceConsent, subscribeVoiceConsent } from "../../../lib/calls/voice-consent";
import { desktopBridge } from "../../../lib/platform/desktop";
import type { ChatTarget } from "../../../lib/query/query";
import { useEventListener } from "../../../lib/use-event-listener";
import { MessagePinsProvider } from "../chat/message-pins";
import { FileDropZoneContext } from "../composer/use-composer-file-drop";
import { isEditableTarget } from "../shell-shortcuts";
import { PointLive } from "./point-live";
import { PointPanelContext } from "./point-panel-context";
import { pointPanelParts } from "./point-panel-parts";
import { spokenAsk } from "./spoken-ask";
import type { PointAsk } from "./use-point-ask";
import "./point-ask.css";

export function PointAskColumn({
  pointAsk,
  pinTarget,
  onJump,
  children,
  composer,
}: {
  pointAsk: PointAsk;
  pinTarget?: ChatTarget;
  onJump?: (messageId: string) => void;
  children: ReactNode;
  composer: ReactNode;
}) {
  const [dropZone, setDropZone] = useState<HTMLElement | null>(null);
  return (
    <main ref={setDropZone} className="visible fixed inset-0 z-50 flex flex-col bg-transparent">
      <PointAskLayout
        pointAsk={pointAsk}
        transcript={
          <MessagePinsProvider target={pinTarget} onJump={onJump}>
            {children}
          </MessagePinsProvider>
        }
        composer={<FileDropZoneContext value={dropZone}>{composer}</FileDropZoneContext>}
      />
    </main>
  );
}

function liveSelection({ source, windowPercent }: RakazoDesktopPointSource) {
  if (!windowPercent) return source.label;
  const { x, y, width, height } = windowPercent;
  return `${source.label} (window bounds: left ${x}%, top ${y}%, width ${width}%, height ${height}%)`;
}

/** Tall enough for the audio sharing question. */
const CONSENT_HEIGHT = 400;

export function PointAskLayout({
  pointAsk,
  transcript,
  composer,
}: {
  pointAsk: PointAsk;
  transcript: ReactNode;
  composer: ReactNode;
}) {
  const { t, i18n } = useLingui();
  const [helpSession, setHelpSession] = useState<number | null>(null);
  const { bridge, state, bots, active, owner, choices, navigate } = pointAsk;
  const selected = bots.find((bot) => bot.id === state.botId);
  useEffect(() => {
    if (selected && selected.id !== active?.id && state.phase !== "panel")
      navigate(`/app/${selected.id}`);
  }, [selected, active?.id, navigate, state.phase]);

  const composing = state.phase !== "panel";
  const contentRef = useRef<HTMLDivElement>(null);
  // Kept here because a voice change replaces the live view within one launch.
  const autoStartedSession = useRef<number>(undefined);
  const [closing, setClosing] = useState(false);
  const askingConsent = useSyncExternalStore(
    subscribeVoiceConsent,
    () => pendingVoiceConsent() !== null,
  );
  const inset = pointAskFrameInset(desktopBridge()?.platform ?? "");
  const framed = inset > 0;
  const edge = framed ? "point-lift" : "point-edge";

  useEffect(() => {
    document.documentElement.classList.add("point-ask");
    return () => document.documentElement.classList.remove("point-ask");
  }, []);

  const picked = state.sources.map((pick) => pick.key).join();
  const inserted = useRef({ session: -1, text: "", shown: "" });
  useEffect(() => {
    if (state.phase === "picking") return;
    const input = document.querySelector<HTMLTextAreaElement>("textarea[name=chat-message]");
    if (!input || input.disabled) return;
    const before = inserted.current;
    const typed = state.typed ?? "";
    const kept = before.session === state.session && typed.startsWith(before.text);
    const next = typed.slice(kept ? before.text.length : 0);
    const shown = `${state.phase}:${state.session}:${picked}:${active?.id}`;
    if (!next && shown === before.shown) return;
    input.focus();
    if (next && !document.execCommand("insertText", false, next)) return;
    inserted.current = { session: state.session, text: typed, shown };
  });

  useEffect(() => {
    const content = contentRef.current;
    if (state.phase !== "composing" || !content) return;
    // The question about sharing audio opens over this small window, so make room for it.
    const report = () =>
      void bridge.layout(Math.max(content.offsetHeight, askingConsent ? CONSENT_HEIGHT : 0));
    const observer = new ResizeObserver(report);
    observer.observe(content);
    return () => observer.disconnect();
  }, [bridge, state.phase, active?.id, askingConsent]);

  // Closing the window also ends the reply it was reading.
  useEventListener(document, "visibilitychange", () => {
    if (document.visibilityState !== "hidden") return;
    spokenAsk.clear();
    speaker.stop();
  });

  function close() {
    setClosing(true);
    void bridge.close();
  }

  function openBot(id: string) {
    if (!owner || !bots.some((bot) => bot.id === id)) return;
    void bridge.setBots(choices, id, owner);
    if (state.phase === "panel") navigate(`/app/${id}`);
  }

  function cycle(step: 1 | -1) {
    if (bots.length < 2 || pointAsk.sending) return;
    const index = bots.findIndex((bot) => bot.id === active?.id);
    openBot(bots[(index + step + bots.length) % bots.length]!.id);
  }

  useEventListener(window, "keydown", (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (
      event.key === "Tab" &&
      !composing &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !isEditableTarget(event.target)
    ) {
      event.preventDefault();
      cycle(event.shiftKey ? -1 : 1);
    }
  });

  // The first render precedes the desktop session and can have an empty bot roster.
  if (state.phase === "picking") return null;

  if (composing) {
    const vi = i18n.locale === "vi";
    const { liveBlock } = pointAsk;
    const openSettings = bridge.openSettings;
    const blockText = !liveBlock ? null : liveBlock === "owner" ? (
      vi ? (
        "Chọn bot riêng của bạn để gọi Live."
      ) : (
        "Select a private bot you own to use Live."
      )
    ) : liveBlock === "busy" ? (
      vi ? (
        "Kết thúc cuộc gọi hiện tại trước khi gọi Live."
      ) : (
        "End the current call before starting Live."
      )
    ) : (
      <>
        <LiveVoiceBlockText block={liveBlock} />
        {pointAsk.liveSpaceVoice && fixedInVoiceSettings(liveBlock) ? (
          <>
            {" "}
            <Trans>This Space uses its own voice settings.</Trans>
          </>
        ) : null}
      </>
    );
    const needsDevice = !state.liveDeviceId;
    // Every reason leads to the place that fixes it; older desktop apps cannot open it from here.
    const fix = needsDevice ? (
      openSettings ? (
        <Button size="sm" variant="secondary" onClick={() => void openSettings("computer")}>
          <Trans>Computer settings</Trans>
        </Button>
      ) : null
    ) : liveBlock === "unreachable" ? (
      <Button size="sm" variant="secondary" onClick={pointAsk.recheckLive}>
        <Trans>Try again</Trans>
      </Button>
    ) : liveBlock &&
      liveBlock !== "owner" &&
      liveBlock !== "busy" &&
      fixedInVoiceSettings(liveBlock) &&
      openSettings ? (
      <Button size="sm" variant="secondary" onClick={() => void openSettings("voice")}>
        <Trans>Voice settings</Trans>
      </Button>
    ) : null;
    function liveHint(): { text: ReactNode; fix?: ReactNode } | null {
      if (state.startLive) return !liveBlock && state.liveDeviceId && owner ? null : { text: null };
      if (!active || state.botId !== active.id)
        return { text: vi ? "Chọn bot để gọi Live." : "Select a bot for Live." };
      if (liveBlock === "callsOff" || liveBlock === "owner" || liveBlock === "busy")
        return { text: blockText };
      if (
        state.sources.length !== 1 ||
        (state.sources[0]?.source.role === "region" && !state.liveApp)
      )
        return {
          text: vi
            ? "Chọn một mục hoặc khoanh vùng trong một cửa sổ mà VNBot nhận diện được."
            : "Select one item or region within a single recognized app window.",
        };
      if (needsDevice)
        return {
          text: vi
            ? "Kiểm tra quyền dùng máy này trong Cài đặt → Máy tính, rồi chọn lại cửa sổ."
            : "Check access to this device in Settings → Computer, then select the window again.",
          fix,
        };
      return liveBlock ? { text: blockText, fix } : null;
    }
    const hint = state.phase === "composing" ? liveHint() : null;
    const showHint = Boolean(hint && helpSession === state.session);
    return (
      <div style={{ padding: inset }}>
        <div
          ref={contentRef}
          className={cn(
            "w-full overflow-hidden rounded-[24px] bg-popover text-popover-foreground",
            edge,
            "point-muted",
          )}
        >
          {state.startLive || bots.length ? (
            <div className="flex items-center">
              {!state.startLive && <div className="point-composer min-w-0 flex-1">{composer}</div>}
              {state.phase === "composing" &&
              !hint &&
              (state.startLive || active) &&
              state.liveDeviceId ? (
                <PointLive
                  key={JSON.stringify([
                    state.session,
                    state.botId,
                    state.liveDeviceId,
                    picked,
                    pointAsk.pointCredentialId,
                    pointAsk.owner,
                  ])}
                  pointCredentialId={pointAsk.pointCredentialId}
                  autoStart={state.startLive}
                  autoStarted={autoStartedSession.current === state.session}
                  onAutoStart={() => {
                    autoStartedSession.current = state.session;
                  }}
                  confirming={pointAsk.liveConfirming}
                  localSpeech={state.localSpeech}
                  alternateApp={state.liveAlternate}
                  shareWindow={(enabled, consent) =>
                    consent
                      ? bridge.shareWindow?.(state.session, enabled, consent)
                      : bridge.shareWindow?.(state.session, enabled)
                  }
                  onHighlight={(label, window) =>
                    void bridge.highlight?.(state.session, label, window)
                  }
                  selection={state.sources[0] ? liveSelection(state.sources[0]) : undefined}
                  targetApp={state.liveApp ?? state.sources[0]?.source.app ?? ""}
                  app={state.sources[0]?.source.app ?? ""}
                  deviceId={state.liveDeviceId}
                  botId={state.startLive ? undefined : active?.id}
                  close={close}
                />
              ) : state.startLive ? (
                <div className="flex w-full items-start gap-2 py-2 ps-4 pe-2 text-body-sm">
                  <div className="flex min-w-0 flex-1 flex-col items-start gap-2 py-1.5">
                    <span role="status">
                      {needsDevice
                        ? t`Enable computer access in Computer settings.`
                        : (blockText ?? t`Connecting…`)}
                    </span>
                    {fix}
                  </div>
                  <Button variant="ghost" size="icon" aria-label={t`Close`} onClick={close}>
                    <X />
                  </Button>
                </div>
              ) : state.phase === "composing" ? (
                <Button
                  className="me-2 rounded-full"
                  variant="secondary"
                  size="sm"
                  aria-expanded={showHint}
                  onClick={() => setHelpSession(showHint ? null : state.session)}
                >
                  <AudioLines />
                  {t`Live`}
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="flex items-center gap-2 py-2 ps-4 pe-2 text-body-sm">
              <span className="flex-1">{t`Screen selections need a private chat. Click a bot’s name in VNBot, then choose Settings → Conversations → Private per member.`}</span>
              <Button variant="ghost" size="icon" aria-label={t`Close`} onClick={close}>
                <X />
              </Button>
            </div>
          )}
          {showHint && (
            <div className="flex flex-col items-start gap-2 px-4 pb-3 text-body-sm">
              <p role="status">{hint?.text}</p>
              {hint?.fix}
            </div>
          )}
        </div>
      </div>
    );
  }

  const openInApp = active ? () => void bridge.openInApp(active.id) : null;

  return (
    <PointPanelContext value={{ icons: pointAsk.icons, since: pointAsk.since, ...pointPanelParts }}>
      <div className="h-full" style={{ padding: inset }}>
        <div
          className={cn(
            "point-panel-open flex h-full flex-col overflow-hidden bg-background text-foreground transition-opacity duration-300 motion-reduce:transition-none",
            edge,
            closing && "opacity-0",
          )}
        >
          <header className="point-header app-drag grid shrink-0 items-center px-3 pt-3 pb-1">
            <Button
              variant="secondary"
              size="icon-lg"
              className="app-no-drag rounded-full"
              aria-label={t`Close`}
              onClick={close}
            >
              <X />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={pointAsk.sending}
                render={
                  <Button
                    variant="secondary"
                    size="lg"
                    className="app-no-drag max-w-56 gap-2 rounded-full ps-1.5 pe-3.5"
                    aria-label={t`Bot to ask`}
                  />
                }
              >
                {active ? (
                  <BotAvatar
                    avatarSet={active.avatarSet}
                    color={active.color}
                    identity={active.id}
                    size={24}
                  />
                ) : null}
                <span className="truncate">{active?.name}</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center" className="max-h-[75vh] overflow-y-auto">
                <DropdownMenuRadioGroup
                  value={active?.id}
                  onValueChange={(id) => openBot(String(id))}
                >
                  {bots.map((bot) => (
                    <DropdownMenuRadioItem key={bot.id} value={bot.id}>
                      <BotAvatar
                        avatarSet={bot.avatarSet}
                        color={bot.color}
                        identity={bot.id}
                        size={18}
                      />
                      <span className="truncate">{bot.name}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="secondary"
                    size="icon-lg"
                    className="app-no-drag justify-self-end rounded-full"
                    aria-label={t`More`}
                  />
                }
              >
                <Ellipsis />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={!openInApp} onClick={() => openInApp?.()}>
                  <AppWindow />
                  {t`Open in VNBot`}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </header>
          <div className="relative flex min-h-0 flex-1 flex-col">{transcript}</div>
          <div className="point-muted">{composer}</div>
        </div>
      </div>
    </PointPanelContext>
  );
}
