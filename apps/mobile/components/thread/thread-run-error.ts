import { useLingui } from "@lingui/react/macro";
import { computerHoursOut } from "@rakazo/contracts";
import {
  botModelPick,
  canRetryRun,
  runErrorOffersModelFallback,
  runErrorOffersRetry,
} from "@rakazo/core";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MobileSnapshot } from "../../lib/api/mobile-types";
import { errorText } from "../../lib/api/user-error";
import { usePurchasesAllowed } from "../../lib/billing/store-billing";
import { computerHoursOutCopy, runErrorActionLabel } from "../../lib/cards/run-error-presentation";
import type { ComposerModel } from "../../lib/composer/composer-model";
import { openModelSettings } from "../../lib/models/model-settings";
import { useModelSignIn } from "../../lib/models/model-sign-in";
import { showAlert } from "../../lib/native/system";
import { queryClient, refreshRpcQueries, rpcQuery, useSave } from "../../lib/query/query";
import { useRunError } from "../cards/run-error-sheet";

type RetryInput = {
  botId?: string;
  sideThreadId?: string;
  groupId?: string;
  runId: string;
  backup?: ComposerModel["backup"];
};

/** The chat's failed run: its error, the recovery action, retry, and whether its details are open. */
export function useThreadRunError(
  run: MobileSnapshot["run"] | undefined,
  thread: {
    botId?: string;
    sideThreadId?: string;
    groupId?: string;
    userId: string;
    isCurrentTarget: (botId?: string, groupId?: string) => boolean;
    allowBackup: boolean;
    backup?: ComposerModel["backup"];
  },
) {
  const { botId, sideThreadId, groupId } = thread;
  const { t } = useLingui();
  const router = useRouter();
  const purchasesAllowed = usePurchasesAllowed();
  const [detailsOpen, setDetailsOpen] = useState(false);
  // Hide the old failure while the live retry signal refreshes the thread.
  const [retriedRunId, setRetriedRunId] = useState<string | null>(null);
  const runError = run?.status === "failed" && retriedRunId !== run.id ? (run.error ?? null) : null;
  const classified = useRunError(runError, false, run?.completedAt);
  const failedRunId = runError ? run?.id : null;
  const currentFailure = useRef<((input: RetryInput) => boolean) | null>(null);
  useLayoutEffect(() => {
    currentFailure.current = (input) =>
      thread.isCurrentTarget(input.botId, input.groupId) &&
      input.sideThreadId === sideThreadId &&
      failedRunId === input.runId &&
      (!input.backup || thread.allowBackup);
    return () => {
      currentFailure.current = null;
    };
  }, [thread, sideThreadId, failedRunId]);
  useEffect(() => setDetailsOpen(false), [failedRunId]);
  const needsPlan = classified?.recovery === "plan";
  const asksBilling = needsPlan && Boolean(failedRunId);
  const billingQuery = useQuery(
    { ...rpcQuery("billing/status"), enabled: asksBilling },
    queryClient,
  );
  const { refetch } = billingQuery;
  // Each failed run reads the plan again, since it may have changed since the last one.
  useEffect(() => {
    if (asksBilling) void refetch({ cancelRefetch: false });
  }, [asksBilling, failedRunId, refetch]);
  const billing = billingQuery.data ?? null;
  const hoursOut = needsPlan && billing ? computerHoursOutCopy(computerHoursOut(billing)) : null;
  const signIn = useModelSignIn(
    // Only the run's owner can renew the sign-in it used.
    classified?.recovery === "signIn" && run?.userId === thread.userId ? run.id : null,
  );
  const summary = signIn.summary ?? hoursOut?.summary;
  const normalizedRunError = classified && summary ? { ...classified, summary } : classified;
  const label = needsPlan
    ? billing?.canManage && purchasesAllowed
      ? (hoursOut?.action ?? null)
      : null
    : normalizedRunError && !signIn.renewed
      ? runErrorActionLabel(normalizedRunError)
      : null;
  const runBotId = run?.botId ?? botId;
  const runErrorAction = label
    ? {
        label,
        onPress: () => {
          setDetailsOpen(false);
          if (needsPlan) router.push("/billing");
          else if (signIn.open) signIn.open();
          else if (normalizedRunError?.recovery === "model" && runBotId)
            router.push({ pathname: "/bot-settings", params: { botId: runBotId, focus: "model" } });
          // Without a bot to change, the model settings pick the default model instead.
          else openModelSettings();
        },
      }
    : null;
  const retrySave = useSave({
    save: async (input: RetryInput, send) => {
      if (!currentFailure.current?.(input)) return false;
      const target = input.groupId
        ? { groupId: input.groupId }
        : { botId: input.botId!, sideThreadId: input.sideThreadId };
      const botRead =
        input.botId && input.backup ? rpcQuery("bots/get", { botId: input.botId }) : null;
      try {
        if (input.botId && input.backup) {
          try {
            // A backup removed since the button was drawn must not receive this chat.
            if (!(await input.backup.stillOffered(() => send("models/backups", undefined)))) {
              void refreshRpcQueries("models/backups");
              showAlert(t`Your backup AIs changed. Check the button, then try again.`);
              return false;
            }
            if (!currentFailure.current?.(input)) return false;
            await send("bots/update", { botId: input.botId, ...botModelPick(input.backup.key) });
          } catch (error) {
            if (currentFailure.current?.(input))
              showAlert(errorText(error, t`Could not switch model`));
            return false;
          }
        }
        if (!currentFailure.current?.(input)) return false;
        await send("threads/retry", { ...target, runId: input.runId });
        return true;
      } finally {
        // Refresh even if the model saved but this failure stopped being current.
        if (botRead) await queryClient.invalidateQueries({ queryKey: botRead.queryKey });
      }
    },
    onSaved: (retried, input) => {
      if (retried) setRetriedRunId(input.runId);
    },
    onFailed: (error, input) => {
      if (currentFailure.current?.(input)) showAlert(errorText(error));
    },
  });
  const retryingOther = retrySave.pending && retrySave.input?.runId !== run?.id;
  const backup =
    retrySave.pending && retrySave.input?.runId === run?.id
      ? retrySave.input?.backup
      : thread.allowBackup &&
          botId &&
          run?.botId === botId &&
          !run.modelPinned &&
          !groupId &&
          normalizedRunError &&
          runErrorOffersModelFallback(normalizedRunError)
        ? thread.backup
        : undefined;
  const model = backup?.label;
  const retry =
    runError &&
    run &&
    !retryingOther &&
    normalizedRunError &&
    (backup || signIn.renewed || runErrorOffersRetry(normalizedRunError)) &&
    canRetryRun(run, thread.userId) &&
    (botId || groupId)
      ? {
          label: backup ? t`Switch to ${model} and retry` : undefined,
          busy: retrySave.pending && retrySave.input?.runId === run.id,
          onPress: () => retrySave.run({ botId, sideThreadId, groupId, runId: run.id, backup }),
        }
      : null;
  const expiringSignIn = !normalizedRunError ? signIn.expiring : null;
  return {
    runError,
    normalizedRunError,
    runErrorAction,
    expiringSignIn,
    retry,
    detailsOpen,
    setDetailsOpen,
  };
}
