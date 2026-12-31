// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type Ionicons from "@react-native-vector-icons/ionicons";
import type { ComponentProps } from "react";

type TemplateSymbol = { ios: string; android: ComponentProps<typeof Ionicons>["name"] };

/** The mark for bot templates as a whole. */
export const BOT_TEMPLATES_SYMBOL: TemplateSymbol = {
  ios: "square.grid.2x2",
  android: "grid-outline",
};
