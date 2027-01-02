import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import type { Bot, ComputerStatus, Me } from "@rakazo/contracts";
import { backupNotice, computerPreviewPlaceholder } from "@rakazo/i18n/computer-preview";
import { BotAvatar, Button, Disclosure } from "@rakazo/ui-web";
import { HardDrive, Maximize2, X } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { BackupWarning } from "../../../components/computers/BackupWarning";
import { useThisComputer } from "../../../components/computers/ComputerDeviceSettings";
import { ComputerRestartButton } from "../../../components/computers/ComputerRestartButton";
import { ComputersUnavailableHint } from "../../../components/computers/ComputersUnavailableHint";
import {
  computersAreUnavailable,
  runsOnUserMachine,
} from "../../../lib/computers/computer-sandbox";
import { screenFrames, screenIframeSandbox } from "../../../lib/computers/computer-screen";
import { desktopBridge } from "../../../lib/platform/desktop";
import { HostComputerDialog } from "../host-computer-prompt";
import { DesktopKindEmptyState } from "./computer-view";

type ComputerPanelProps = {
  bot: Bot;
  computer: ComputerStatus | null;
  computerOpen: boolean;
  embeddedScreenUrl?: string | null;
  /** Changes to load the screen again in a new frame. */
  screenFrameKey?: string;
  heldScreen?: { url: string; key: string } | null;
  screenFrameRef?: (frame: HTMLIFrameElement | null) => void;
  computerScreenError: ReactNode;
  computerBooting: ReactNode;
  booting: boolean;
  showingRecoveryHint: boolean;
  showComputerRecoveryHint: boolean;
  me?: Me;
  onMeUpdated: (me: Me) => void;
  onRecovered: (sandboxProvider: string) => void;
  onRecoveryDismissed: () => void;
  onOpenComputerSettings: () => void;
  onOpen: () => void;
  onComputerRestarted?: () => Promise<void>;
  cleaningUpBackup?: boolean;
  onCleanUpBackup?: (prompt: string) => void;
  cleaningUpDisk?: boolean;
  onCleanUpDisk?: () => void;
  onDismissDiskWarning?: () => void;
};

export function ComputerPanel({
  cleaningUpBackup,
  onCleanUpBackup,
  cleaningUpDisk,
  onCleanUpDisk,
  onDismissDiskWarning,
  ...props
}: ComputerPanelProps) {
  const backup = backupNotice(props.computer);
  const percent = props.computer?.diskFullPercent;
  const warn = percent !== undefined && onCleanUpDisk && onDismissDiskWarning;
  // The preview keeps its place either way, so the warning never remounts the live screen.
  return (
    <>
      <ComputerPreview {...props} />
      {backup && (
        <div
          role="status"
          data-testid="computer-backup-warning"
          className="mt-2 flex items-start gap-2 rounded-[14px] border border-warning/40 px-3 py-2 text-body"
        >
          <HardDrive
            aria-hidden
            size={15}
            strokeWidth={1.9}
            className="mt-0.5 shrink-0 text-warning"
          />
          <Disclosure
            summary={backup.summary}
            className="min-w-0 flex-1"
            summaryClassName="w-full justify-between"
            contentClassName="space-y-2 pt-1.5 text-muted-foreground"
          >
            <p>{backup.start}</p>
            {onCleanUpBackup && (
              <Button
                variant="secondary"
                size="sm"
                disabled={cleaningUpBackup}
                onClick={() => onCleanUpBackup(backup.prompt)}
              >
                {props.computer?.backupUnreadable ? (
                  <Trans>Ask bot to check permissions</Trans>
                ) : (
                  <Trans>Ask bot to clean up</Trans>
                )}
              </Button>
            )}
          </Disclosure>
        </div>
      )}
      {!backup && props.computer?.backupWarning && (
        <BackupWarning backup={props.computer.backupWarning} />
      )}
      {warn && (
        <div
          data-testid="computer-disk-warning"
          className="mt-2 flex items-center gap-2 rounded-[14px] border border-warning/40 py-1.5 ps-3 pe-1.5 text-body"
        >
          <HardDrive aria-hidden size={15} strokeWidth={1.9} className="shrink-0 text-warning" />
          <span className="min-w-0 flex-1">
            <Trans>Computer is {percent}% full</Trans>
          </span>
          <Button variant="secondary" size="sm" disabled={cleaningUpDisk} onClick={onCleanUpDisk}>
            <Trans>Clean up</Trans>
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t`Dismiss`}
            onClick={onDismissDiskWarning}
          >
            <X size={15} aria-hidden />
          </Button>
        </div>
      )}
    </>
  );
}

function ComputerPreview({
  bot,
  computer,
  computerOpen,
  embeddedScreenUrl = null,
  screenFrameKey,
  heldScreen,
  screenFrameRef,
  computerScreenError,
  computerBooting,
  booting,
  showingRecoveryHint,
  showComputerRecoveryHint,
  me,
  onMeUpdated,
  onRecovered,
  onRecoveryDismissed,
  onOpenComputerSettings,
  onOpen,
  onComputerRestarted,
}: Omit<
  ComputerPanelProps,
  | "cleaningUpBackup"
  | "onCleanUpBackup"
  | "cleaningUpDisk"
  | "onCleanUpDisk"
  | "onDismissDiskWarning"
>) {
  // A clickable preview invites a boot that costs money, so an idle computer only wakes from its button.
  const idle =
    !computerOpen &&
    !booting &&
    !computerBooting &&
    !computerScreenError &&
    !showComputerRecoveryHint &&
    !runsOnUserMachine(computer) &&
    (!computer || computer.state === "stopped" || computer.state === "suspended");
  if (idle) {
    return (
      <div
        data-testid="computer-preview"
        data-state="idle"
        className="relative flex aspect-[16/10] flex-col items-center justify-center gap-3 rounded-xl bg-muted/50 px-6"
      >
        <span aria-hidden className="relative">
          <BotAvatar
            avatarSet={bot.avatarSet}
            color={bot.color}
            identity={bot.id}
            size={44}
            className="opacity-50 grayscale"
          />
          <span className="absolute -end-3 -top-2 text-caption font-medium leading-none text-muted-foreground/70">
            z<sup>z</sup>
          </span>
        </span>
        <span className="text-body text-muted-foreground">
          <Trans>Asleep</Trans>
        </span>
        <Button variant="secondary" size="sm" data-testid="computer-preview-open" onClick={onOpen}>
          <Trans>Wake</Trans>
        </Button>
        {onComputerRestarted && computer?.canErase ? (
          <div className="absolute end-2 top-2 z-10">
            <ComputerRestartButton
              botId={bot.id}
              computer={computer}
              onChanged={onComputerRestarted}
              variant="menu"
              allowRestart={false}
              className="bg-background/90 text-muted-foreground shadow-md ring-1 ring-foreground/10 hover:bg-background"
            />
          </div>
        ) : null}
      </div>
    );
  }
  const hasLiveScreen =
    computer?.state === "running" && Boolean(embeddedScreenUrl) && !computerScreenError;
  const canOpen = !computerScreenError && !showingRecoveryHint;
  // The Open pill replaces the status text on hover; fade it so they never overlap.
  const hideOnHover =
    canOpen && !computerBooting
      ? "transition-opacity group-hover:opacity-0 group-has-[:focus-visible]:opacity-0"
      : "";
  return (
    <div>
      <div
        data-testid="computer-preview"
        data-state={
          computer?.state === "running" && (hasLiveScreen || !runsOnUserMachine(computer))
            ? "running"
            : undefined
        }
        className={`group relative rounded-xl bg-muted/50 ${
          showingRecoveryHint ? "" : "aspect-[16/10] overflow-hidden"
        }`}
      >
        {computerOpen ? (
          <div
            className={`grid h-full place-items-center text-body text-muted-foreground/80 ${hideOnHover}`}
          >
            <Trans>Open in full window</Trans>
          </div>
        ) : hasLiveScreen && embeddedScreenUrl ? (
          screenFrames(screenFrameKey, embeddedScreenUrl, heldScreen).map((frame) => (
            <iframe
              key={frame.key}
              title={frame.held ? undefined : t`Bot screen preview`}
              aria-hidden={frame.held || undefined}
              tabIndex={-1}
              ref={frame.held ? undefined : screenFrameRef}
              src={frame.url}
              sandbox={screenIframeSandbox(frame.url)}
              className={`h-full w-full border-0 bg-black${frame.held ? " absolute inset-0" : ""}`}
              allow="clipboard-read; clipboard-write"
              style={{ pointerEvents: "none" }}
            />
          ))
        ) : runsOnUserMachine(computer) && !computerScreenError && !computerBooting ? (
          <DesktopKindEmptyState
            className={`grid h-full place-items-center px-6 text-center text-body text-muted-foreground/80 ${hideOnHover}`}
          />
        ) : (
          <div
            className={`grid h-full place-items-center px-6 text-center text-body text-muted-foreground/80 ${hideOnHover}`}
          >
            {computerScreenError ??
              (showComputerRecoveryHint ? (
                <ComputerSetupHint
                  me={me}
                  onMeUpdated={onMeUpdated}
                  onRecovered={onRecovered}
                  onRecoveryDismissed={onRecoveryDismissed}
                  onOpenComputerSettings={onOpenComputerSettings}
                />
              ) : (
                (computerBooting ?? computerPreviewPlaceholder(computer?.state, booting))
              ))}
          </div>
        )}
        {canOpen ? (
          <button
            type="button"
            data-testid="computer-preview-open"
            className={
              computerBooting
                ? "absolute end-2 top-2 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
                : "absolute inset-0 flex cursor-pointer items-center justify-center bg-overlay/40 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
            }
            aria-label={t`Open`}
            onClick={onOpen}
          >
            <span className="inline-flex items-center gap-2 rounded-full bg-background px-3.5 py-2 text-body text-foreground shadow-md">
              <Maximize2 size={15} strokeWidth={1.9} aria-hidden />
              <Trans>Open</Trans>
            </span>
          </button>
        ) : null}
        {onComputerRestarted &&
        !computerScreenError &&
        !computerOpen &&
        !computerBooting &&
        computer?.state === "running" ? (
          <div className="absolute end-2 top-2 z-10">
            <ComputerRestartButton
              botId={bot.id}
              computer={computer}
              onChanged={onComputerRestarted}
              variant="menu"
              allowKeepAwake={bot.canEdit !== false}
              className="bg-background/90 text-muted-foreground shadow-md ring-1 ring-foreground/10 hover:bg-background"
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ComputerSetupHint({
  me,
  onMeUpdated,
  onOpenComputerSettings,
  onRecovered,
  onRecoveryDismissed,
}: Pick<
  ComputerPanelProps,
  "me" | "onMeUpdated" | "onOpenComputerSettings" | "onRecovered" | "onRecoveryDismissed"
>) {
  const [choosing, setChoosing] = useState(false);
  const { thisComputer, thisComputerPending } = useThisComputer();
  const canChoose = me?.canChooseHostComputer && desktopBridge()?.computer?.managesHostChoice;
  if (computersAreUnavailable(me?.sandboxProvider)) {
    if (canChoose || thisComputer) {
      return (
        <div className="space-y-3 py-3 text-body-sm">
          <p>
            {canChoose ? (
              me.computerHost === "docker" ? (
                <Trans>Chọn chế độ Tiện lợi để bot dùng máy của bạn.</Trans>
              ) : (
                <Trans>Khi cần dùng máy của bạn, bot sẽ hỏi ý bạn.</Trans>
              )
            ) : thisComputer?.allowed ? (
              <Trans>Bạn đã cho phép bot dùng máy của bạn.</Trans>
            ) : (
              <Trans>Bạn có thể cho phép bot dùng máy của bạn trong cài đặt.</Trans>
            )}
          </p>
          <Button
            size="sm"
            variant="secondary"
            onClick={canChoose ? () => setChoosing(true) : onOpenComputerSettings}
          >
            {!canChoose && thisComputer?.allowed ? (
              t`Computers & phones`
            ) : (
              <Trans>Use my computer</Trans>
            )}
          </Button>
          {canChoose && choosing && (
            <HostComputerDialog
              configuring
              activeMe={me}
              onActiveMeChange={onMeUpdated}
              onClose={() => setChoosing(false)}
            />
          )}
        </div>
      );
    }
    if (thisComputerPending) return <Trans>Checking computer setup…</Trans>;
  }
  return (
    <ComputersUnavailableHint
      sandboxProvider={me?.sandboxProvider}
      onRecovered={onRecovered}
      onRecoveryDismissed={onRecoveryDismissed}
      onOpenComputerSettings={me?.computerSettingsEnabled ? onOpenComputerSettings : undefined}
    />
  );
}
