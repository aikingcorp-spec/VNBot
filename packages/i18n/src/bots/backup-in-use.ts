import { ph, t } from "@lingui/core/macro";
import type { BackupInUse } from "@rakazo/contracts";
import type { BotModelIssue } from "@rakazo/core";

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
  issue,
  backup,
  catalog,
}: {
  /** What keeps the chosen model from answering now; it comes before what happened last. */
  issue: BotModelIssue | undefined;
  backup?: BackupInUse | null;
  catalog: readonly { provider: string; id: string; label: string }[];
}) {
  if (issue?.kind === "unavailable")
    return t`This bot can’t answer: the connection chosen for its AI isn’t available to you. Its AI needs to be chosen again.`;
  if (issue?.kind === "signIn") return t`This bot’s AI needs a new sign-in before it can answer.`;
  if (issue?.kind === "nothing")
    return t`This bot can’t answer: its AI isn’t connected, and no main AI can take its place. Connect it again or choose another AI.`;
  if (issue?.kind === "main")
    return t`This bot uses ${ph({ model: backupModelName(issue, catalog) })} for now because its own AI isn’t connected. Connect it again or choose another AI.`;
  if (!backup) return;
  const model = backupModelName(backup, catalog);
  return backup.reason === "limit"
    ? t`${ph({ model })} did this bot’s latest work because the main AI had reached its limit.`
    : t`${ph({ model })} did this bot’s latest work because the main AI was unavailable.`;
}
