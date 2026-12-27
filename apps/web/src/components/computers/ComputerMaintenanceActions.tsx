import { Trans, useLingui } from "@lingui/react/macro";
import type { ComputerStatus } from "@rakazo/contracts";
import { computerRepairAction, computerRepairBlocked } from "@rakazo/contracts";
import { useState } from "react";
import { computerUpdates } from "../../lib/computers/computer-updates";
import { useSave } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { ConfirmDialog } from "../ConfirmDialog";
import { ComputerRestartButton } from "./ComputerRestartButton";

type Repair = { botId: string; expectedComputerId: string; action: "recover" | "reset" };

/**
 * A broken computer can restart or restore its last saved workspace.
 */
export function ComputerMaintenanceActions({
  botId,
  computer,
  onChanged,
  onRestarted = onChanged,
}: {
  botId: string;
  computer: ComputerStatus | null;
  onChanged: () => Promise<void>;
  onRestarted?: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState<Repair | null>(null);
  const { t } = useLingui();
  const repair = useSave({
    save: async ({ action, ...target }: Repair, rpc) => {
      if (action === "recover")
        await computerUpdates.start(target.botId, "recover", () => rpc.computer.recover(target));
      else await rpc.computer.reset(target);
      setConfirming(null);
      await onChanged();
    },
  });
  const pending = repair.pending;

  if (
    confirming &&
    (confirming.botId !== botId ||
      computer?.botId !== botId ||
      computer.computerId !== confirming.expectedComputerId ||
      computer.canControl === false ||
      computerRepairAction(computer) !== confirming.action)
  )
    setConfirming(null);

  // The shared status can belong to another bot's open computer; acting on this bot needs its own.
  if (computer?.botId !== botId) return null;
  if (
    computer.state !== "error" &&
    computer.state !== "running" &&
    computer.state !== "suspended" &&
    computer.state !== "stopped"
  )
    return null;

  const busy = computerRepairBlocked(computer);
  const expectedComputerId = computer.computerId;
  const action = computerRepairAction(computer);

  return (
    <>
      <ComputerRestartButton
        botId={botId}
        computer={computer}
        onChanged={onRestarted}
        variant="menu"
        disabled={pending}
        restore={
          !expectedComputerId || computer.canControl === false
            ? undefined
            : {
                disabled: busy || pending,
                onClick: () => {
                  repair.reset();
                  setConfirming({ botId, expectedComputerId, action });
                },
              }
        }
      />
      <ConfirmDialog
        open={Boolean(confirming)}
        onCancel={() => setConfirming(null)}
        title={<Trans>Restore last save?</Trans>}
        description={
          <Trans>The computer goes back to its last saved workspace. Unsaved work is lost.</Trans>
        }
        error={repair.error ? errorText(repair.error, t`Could not update computer`) : null}
        confirmDisabled={busy || pending}
        onConfirm={() => confirming && repair.run(confirming)}
        confirmLabel={pending ? <Trans>Restoring…</Trans> : <Trans>Restore</Trans>}
      />
    </>
  );
}
