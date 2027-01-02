import { ph, t } from "@lingui/core/macro";
import type { BackupInUse } from "@rakazo/contracts";

/** Said beside the bot's chosen model when a backup answered last. */
export function backupInUseText(
  backup: BackupInUse | null | undefined,
  catalog: readonly { provider: string; id: string; label: string }[],
) {
  if (!backup) return;
  const model =
    catalog.find((entry) => entry.provider === backup.provider && entry.id === backup.modelId)
      ?.label ?? backup.modelId;
  return backup.reason === "limit"
    ? t`${ph({ model })} answered last time because the main AI reached its limit. The next message tries the main AI first.`
    : t`${ph({ model })} answered last time because the main AI was unavailable. The next message tries the main AI first.`;
}
