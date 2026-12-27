import { useLingui } from "@lingui/react/macro";
import type { ActionAutoReviewSettings, ApprovalMode } from "@rakazo/contracts";
import { effectiveAwayMode } from "@rakazo/core";
import { useIsFocused } from "expo-router";
import { Alert } from "react-native";
import { useLiveStream } from "../api/roster-signals";
import { errorText } from "../api/user-error";
import { targetRpcQuery, useSave } from "../query/query";
import { useScreenQuery } from "../query/screen-query";
import type { SettingsTarget } from "../query/settings-target";

export type ApprovalSettings = {
  settings: ActionAutoReviewSettings | null;
  ruleCount: number | null;
  loadError: string | null;
  pending: boolean;
  setMode: (mode: ApprovalMode) => void;
  setAwayMode: (awayMode: ApprovalMode) => void;
  retry: () => void;
};

type ApprovalEdit = { mode: ApprovalMode } | { awayMode: ApprovalMode };

/** The approval mode and saved rule count follow the preference signal and screen focus. */
export function useApprovalSettings(target: SettingsTarget, enabled = true): ApprovalSettings {
  const { t } = useLingui();
  const focused = useIsFocused();
  useLiveStream(enabled && focused);
  const { scope } = target;
  const preferenceRead = targetRpcQuery(target, "autoReview/get", { scope });
  const preference = useScreenQuery(preferenceRead, { enabled });
  const rules = useScreenQuery(targetRpcQuery(target, "approvalRules/list", { scope }), {
    enabled,
  });
  const settings = enabled ? (preference.data ?? null) : null;
  const failure = enabled ? (preference.error ?? rules.error) : null;
  function retry() {
    void preference.refetch({ cancelRefetch: false });
    void rules.refetch({ cancelRefetch: false });
  }
  const change = useSave({
    target,
    save: (patch: ApprovalEdit, send) => send("autoReview/set", { scope, ...patch }),
    stale: [preferenceRead.queryKey],
    onFailed: (error) => {
      Alert.alert(t`Could not save that preference`, errorText(error, t`Try again.`));
      // The write may have reached the server even if its response was lost.
      retry();
    },
  });
  return {
    settings,
    ruleCount: enabled && !rules.error ? (rules.data?.length ?? null) : null,
    loadError:
      failure && !change.pending ? errorText(failure, t`Something went wrong. Try again.`) : null,
    pending: change.pending,
    setMode: (mode) => {
      if (settings && mode !== settings.mode) change.run({ mode });
    },
    setAwayMode: (awayMode) => {
      if (settings && awayMode !== effectiveAwayMode(settings.mode, settings.awayMode))
        change.run({ awayMode });
    },
    retry,
  };
}
