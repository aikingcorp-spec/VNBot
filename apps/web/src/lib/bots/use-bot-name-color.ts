import { botNameColor, resolvePersonaColorDef } from "@rakazo/core";
import { webTokensForAppearance } from "@rakazo/ui-tokens";
import { useAppTheme } from "../pages/pages";

/** The color a bot's name is written in: its own, deepened or lightened until the text reads. */
export function useBotNameColor() {
  const tokens = webTokensForAppearance(useAppTheme());
  return (botId: string, color: string | undefined) =>
    botNameColor(resolvePersonaColorDef(botId, color).hex, tokens);
}
