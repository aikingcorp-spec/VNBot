import { t } from "@lingui/core/macro";
import type { BackupInUse, ModelRoleChoice } from "@rakazo/contracts";
import { memberLimits } from "@rakazo/contracts";
import type { ModelMark } from "@rakazo/core";
import { botModelKey, botModelState, fallbackModelOffer, modelMark } from "@rakazo/core";
import { backupModelName, botModelNote } from "@rakazo/i18n/backup-in-use";
import { localizeModelEntry } from "@rakazo/i18n/model-provider";
import { thinkingLevelLabel } from "@rakazo/i18n/thinking-level";
import { useRouter } from "expo-router";
import { useSyncExternalStore } from "react";
import type { MobileMe, MobileModel, MobileModelCredential } from "../api/mobile-types";
import { rpcQuery } from "../query/query";
import { useScreenQuery } from "../query/screen-query";
import {
  getCachedComposerModelPicker,
  subscribeComposerModelPicker,
} from "./composer-model-picker-preference";

export type ComposerModel = {
  label: string;
  /** The maker's mark; a generic chip shows without one. */
  mark?: ModelMark;
  thinking?: string;
  /** Why the chosen model is not what answers, or cannot. */
  note?: string;
  onPress: () => void;
  backup?: NonNullable<ReturnType<typeof fallbackModelOffer>> & {
    /** Whether the saved list, read just before the switch, still offers this backup. */
    stillOffered: (read: () => Promise<ModelRoleChoice[]>) => Promise<boolean>;
  };
};

type BotModel = {
  modelProvider?: string | null;
  modelId?: string | null;
  modelCredentialId?: string | null;
  modelConnectionUnavailable?: boolean;
  thinkingLevel?: string | null;
};

/** The chip a bot chat's composer shows unless the person turned the model picker off. */
export function useComposerModel(
  botId: string | undefined,
  me: MobileMe | undefined,
  offerBackup = false,
  lastReplyAt?: string | null,
): ComposerModel | undefined {
  const router = useRouter();
  const deviceModelPicker = useSyncExternalStore(
    subscribeComposerModelPicker,
    getCachedComposerModelPicker,
    () => true,
  );
  const on = me?.chatPreferences?.composerModelPicker ?? deviceModelPicker;
  const enabled = on && Boolean(botId);
  const read = { enabled };
  // Space-wide catalogs are invalidated by SSE signals, so avoid refetching them on every chat focus.
  const catalogRead = { enabled, onFocus: false };
  const bot = useScreenQuery(rpcQuery("bots/get", { botId: botId ?? "" }), read).data;
  const catalogQuery = useScreenQuery(rpcQuery("models/list"), catalogRead);
  const credentialsQuery = useScreenQuery(rpcQuery("models/credentials"), catalogRead);
  const { data: catalog } = catalogQuery;
  const { data: credentials } = credentialsQuery;
  // A model the Space locks is not the chat's to change.
  const policy = useScreenQuery(rpcQuery("spacePolicy/get"), catalogRead).data;
  const backupsQuery = useScreenQuery(rpcQuery("models/backups"), {
    enabled:
      enabled && offerBackup && bot?.canEdit !== false && !!policy && !memberLimits(policy).model,
  });
  // Only a bot with its own model on no fixed connection can be answered by another in its place.
  const inUse = useScreenQuery(rpcQuery("bots/backupInUse", { botId: botId ?? "" }), {
    enabled:
      enabled &&
      Boolean(bot?.modelProvider && !bot.modelCredentialId && !bot.modelConnectionUnavailable),
  }).data;
  if (
    !policy ||
    memberLimits(policy).model ||
    !enabled ||
    !botId ||
    !bot ||
    !me ||
    !catalog ||
    !credentials
  )
    return undefined;
  const chip = composerModelChip(bot, me, catalog, credentials, inUse);
  if (!chip) return undefined;
  const offerFrom = (backups: readonly ModelRoleChoice[]) =>
    fallbackModelOffer({
      backups,
      credentials,
      catalog: catalog.map(localizeModelEntry),
      me,
      modelKey: botModelKey(bot),
    });
  // While any of them is read again, the offer may name a backup that is already gone.
  const refreshing = [catalogQuery, credentialsQuery, backupsQuery].some((read) => read.isFetching);
  const offer =
    offerBackup && bot.canEdit !== false && backupsQuery.data && !refreshing
      ? offerFrom(backupsQuery.data)
      : null;
  return {
    ...chip,
    backup: offer
      ? { ...offer, stillOffered: async (read) => offerFrom(await read())?.key === offer.key }
      : undefined,
    onPress: () =>
      router.push({
        pathname: "/chat-model",
        params: lastReplyAt ? { botId, lastReplyAt } : { botId },
      }),
  };
}

/** What the chip says: the name of the model that will answer, and its thinking. */
export function composerModelChip(
  bot: BotModel,
  me: MobileMe,
  catalog: MobileModel[],
  credentials: MobileModelCredential[],
  inUse?: BackupInUse | null,
): Omit<ComposerModel, "onPress"> | null {
  const modelKey = botModelKey(bot);
  const localizedCatalog = catalog.map(localizeModelEntry);
  const state = botModelState({ credentials, catalog: localizedCatalog, me, modelKey });
  const standIn = inUse?.reason === "disconnected" ? inUse : undefined;
  const note = botModelNote({
    unavailable: state.unavailable,
    backup: standIn,
    catalog: localizedCatalog,
  });
  if (standIn) {
    const label = backupModelName(standIn, localizedCatalog);
    return { label, mark: modelMark({ ...standIn, modelLabel: label }), note };
  }
  const level = (bot.thinkingLevel as typeof state.defaultThinkingLevel | null | undefined) ?? null;
  return {
    label: state.selectedName ?? t`Choose a model`,
    mark: state.selectedMark,
    thinking: state.thinkingLevels.length
      ? thinkingLevelLabel(level ?? state.defaultThinkingLevel)
      : undefined,
    ...(note ? { note } : {}),
  };
}
