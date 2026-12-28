import type { UserMentionTarget } from "@rakazo/core";
import { BotAvatar, cn } from "@rakazo/ui-web";
import { Users } from "lucide-react";

export function UserMention({
  target,
  text,
  onOpenBot,
}: {
  target: UserMentionTarget;
  text: string;
  onOpenBot: (botId: string) => void;
}) {
  // Chromium inserts newlines around block and flex children when copying or quoting a selection.
  const chip =
    "inline-block max-w-full truncate rounded-full bg-current/15 px-1.5 align-middle font-medium select-text";
  const icon =
    "me-1 inline-block align-middle leading-none [&_div]:inline-block [&_img]:inline-block [&_svg]:inline-block";
  const label = <span dir="auto">{text}</span>;
  return target.kind === "bot" ? (
    <button
      type="button"
      className={cn(chip, "hover:bg-current/25")}
      onClick={() => onOpenBot(target.id)}
    >
      <BotAvatar
        className={icon}
        identity={target.id}
        color={target.color}
        avatarSet={target.avatarSet}
        size={15}
      />
      {label}
    </button>
  ) : (
    <span className={chip}>
      <Users aria-hidden="true" className={cn(icon, "size-4")} />
      {label}
    </span>
  );
}
