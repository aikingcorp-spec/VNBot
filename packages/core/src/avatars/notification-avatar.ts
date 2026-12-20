import { botAvatarPhoto } from "@rakazo/contracts";
import { paintVnbotAvatarSvg, resolveVnbotPortrait } from "./vnbot-portrait.js";

export function notificationAvatarSource(
  bot: { id: string; color: string; avatarSet?: string | null },
  _page: "light" | "dark" = "light",
): string {
  const photo = botAvatarPhoto(bot.color);
  if (photo) return photo;
  const mascot = resolveVnbotPortrait({
    identity: bot.id,
    color: bot.color,
    avatarSet: bot.avatarSet,
  });
  if (!mascot) return "";
  return `data:image/svg+xml,${encodeURIComponent(paintVnbotAvatarSvg(mascot.shape, mascot.body))}`;
}
