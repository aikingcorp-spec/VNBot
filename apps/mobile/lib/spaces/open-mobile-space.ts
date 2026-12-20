import { t } from "@lingui/core/macro";
import { Alert } from "react-native";
import { selectSpace } from "../api/api-server";

export async function openMobileSpace(spaceId: string | undefined, open: () => void) {
  if (spaceId && !(await selectSpace(spaceId))) {
    Alert.alert(t`Could not switch spaces`, t`Try again.`);
    return;
  }
  open();
}
