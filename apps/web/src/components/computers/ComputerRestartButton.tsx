import { Trans, useLingui } from "@lingui/react/macro";
import type { ComputerStatus } from "@rakazo/contracts";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  toast,
} from "@rakazo/ui-web";
import { Ellipsis } from "lucide-react";
import { useEffect, useState } from "react";
import { useSave } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { ConfirmDialog } from "../ConfirmDialog";

type RestartRequest = { botId: string; expectedComputerId: string };

/** Restart without a checkpoint. The provider may retain the latest disk, but unsaved work can be lost. */
export function ComputerRestartButton({
  botId,
  computer,
  onChanged,
  variant = "button",
  className,
  disabled = false,
  restore,
}: {
  botId: string;
  computer: ComputerStatus | null;
  onChanged: () => Promise<void>;
  variant?: "button" | "menu";
  className?: string;
  disabled?: boolean;
  restore?: { disabled: boolean; onClick: () => void };
}) {
  // The computer the user agreed to restart, captured when the dialog opens: a background
  // status refresh must not retarget the confirmation at a replacement computer.
  const [target, setTarget] = useState<RestartRequest | null>(null);
  const { t } = useLingui();
  // The shared status may be a first-use placeholder or belong to another bot.
  const restartTarget =
    computer?.computerId &&
    computer.botId === botId &&
    !computer.controlledByOther &&
    !computer.forceRestartUnavailable
      ? { botId, expectedComputerId: computer.computerId }
      : null;
  const activeTarget =
    target !== null &&
    restartTarget !== null &&
    target.botId === restartTarget.botId &&
    target.expectedComputerId === restartTarget.expectedComputerId
      ? target
      : null;
  useEffect(() => {
    if (target !== null && activeTarget === null) setTarget(null);
  }, [target, activeTarget]);
  // Keep the pending request locked even if the control temporarily disappears.
  const restart = useSave<RestartRequest>({
    save: async (request, rpc) => {
      await rpc.computer.restart(request);
      setTarget((current) => (current === request ? null : current));
      try {
        await onChanged();
      } catch {
        toast.error(
          t`Computer restarted, but the screen could not refresh. Reconnect to try again.`,
        );
      }
    },
  });
  const pending = restart.pending;

  if (!restartTarget) {
    return restore ? (
      <Button
        variant="secondary"
        size="sm"
        disabled={pending || restore.disabled}
        onClick={restore.onClick}
      >
        <Trans>Restore last save</Trans>
      </Button>
    ) : null;
  }

  const openConfirmation = () => {
    setTarget(restartTarget);
    restart.reset();
  };
  const confirmation = activeTarget ? (
    <ConfirmDialog
      onCancel={() => setTarget(null)}
      title={<Trans>Force restart computer?</Trans>}
      description={<Trans>Restarting interrupts work. Unsaved work may be lost.</Trans>}
      error={restart.error ? errorText(restart.error, t`Could not restart computer`) : null}
      busy={pending}
      onConfirm={() => restart.run(activeTarget)}
      confirmLabel={pending ? <Trans>Restarting…</Trans> : <Trans>Force restart</Trans>}
    />
  ) : null;

  if (variant === "menu") {
    return (
      <>
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={t`Computer actions`}
            disabled={pending || disabled}
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className={className ?? "text-muted-foreground"}
                onClick={(event) => event.stopPropagation()}
              />
            }
          >
            <Ellipsis aria-hidden className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-max"
            onKeyDown={(event) => {
              if (event.key === "Escape") event.stopPropagation();
            }}
          >
            <DropdownMenuItem
              disabled={disabled}
              onClick={(event) => {
                event.stopPropagation();
                openConfirmation();
              }}
            >
              <Trans>Force restart computer</Trans>
            </DropdownMenuItem>
            {restore ? (
              <DropdownMenuItem disabled={restore.disabled} onClick={restore.onClick}>
                <Trans>Restore last save</Trans>
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        {confirmation}
      </>
    );
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={pending || disabled}
        onClick={(event) => {
          event.stopPropagation();
          openConfirmation();
        }}
      >
        <Trans>Force restart computer</Trans>
      </Button>
      {confirmation}
    </>
  );
}
