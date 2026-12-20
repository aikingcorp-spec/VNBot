import { t } from "@lingui/core/macro";
import { Alert } from "react-native";
import { openInboxChat } from "./organizations";
export const AVATAR_VIEWABILITY = { itemVisiblePercentThreshold: 1 };
// A list narrower than this, beside an open chat, uses tighter rows.
export const COMPACT_LIST_WIDTH = 360;

export function openMobileSpace(spaceId: string | undefined, open: () => void) {
  return openInboxChat(spaceId, open, () => Alert.alert(t`Could not switch spaces`, t`Try again.`));
}
