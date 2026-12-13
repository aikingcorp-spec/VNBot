import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";
import type { IdentityLabels } from "@rakazo/core";

export function identityLabels(): IdentityLabels {
  // Bootstrap and subscription events can arrive before the first catalog is active.
  if (!i18n.locale) {
    return {
      bot: "Bot",
      group: "Group",
      space: "Space",
      chats: "Chats",
      routine: "Routine",
      member: "Member",
      subagent: "subagent",
      owner: "Owner",
    };
  }
  return {
    bot: i18n._({ id: "Bot", message: "Bot" }),
    group: t`Group`,
    space: t`Space`,
    chats: t`Chats`,
    routine: t`Routine`,
    member: t`Member`,
    subagent: t`subagent`,
    owner: t`Owner`,
  };
}
