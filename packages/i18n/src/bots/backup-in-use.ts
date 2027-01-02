import { ph, t } from "@lingui/core/macro";
import type { BackupInUse } from "@rakazo/contracts";

/** The model that answers in place of the bot's own, as the catalog names it. */
export function backupModelName(
  backup: Pick<BackupInUse, "provider" | "modelId">,
  catalog: readonly { provider: string; id: string; label: string }[],
) {
  return (
    catalog.find((entry) => entry.provider === backup.provider && entry.id === backup.modelId)
      ?.label ?? backup.modelId
  );
}

/** The one line under a bot's chosen model when that model is not what answers, or cannot. */
export function botModelNote({
  unavailable,
  backup,
  catalog,
}: {
  /** The bot is pinned to a connection this person cannot use. */
  unavailable: boolean;
  backup: BackupInUse | null | undefined;
  catalog: readonly { provider: string; id: string; label: string }[];
}) {
  if (unavailable)
    return t`This bot can’t answer: the connection chosen for its AI isn’t available to you. Its AI needs to be chosen again.`;
  if (!backup) return;
  const model = backupModelName(backup, catalog);
  if (backup.reason === "disconnected")
    return t`${ph({ model })} answers for this bot because its own AI isn’t connected. Connect it again or choose another AI.`;
  return backup.reason === "limit"
    ? t`${ph({ model })} did this bot’s latest work because the main AI had reached its limit.`
    : t`${ph({ model })} did this bot’s latest work because the main AI was unavailable.`;
}
