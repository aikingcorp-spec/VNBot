import { Trans } from "@lingui/react/macro";
import { skipsOnboarding } from "@rakazo/core/first-bot";
import { Button } from "@rakazo/ui-web";
import { Plus } from "lucide-react";
import { useMemberLimits } from "../../../lib/spaces/space-policy";

import type { useSpaceRoster } from "../sidebar/use-space-roster";

export function showNewBotPromptFor(roster: ReturnType<typeof useSpaceRoster>, groupChat: boolean) {
  const {
    initialBotsLoaded,
    bots,
    groups,
    archivedBots,
    archivedGroups,
    spaces,
    firstBotDue,
    bootstrapMe,
  } = roster;
  // While a first bot is on its way or a group is reopening, there is nothing to prompt for.
  return (
    initialBotsLoaded &&
    bots.length === 0 &&
    !groupChat &&
    (groups.length > 0 ||
      archivedBots.length > 0 ||
      archivedGroups.length > 0 ||
      spaces.some((space) => space.hasContent) ||
      !firstBotDue ||
      skipsOnboarding(bootstrapMe, spaces))
  );
}

/** The one action in a Space without bots. */
export function NewBotPrompt({ onCreate }: { onCreate: () => void }) {
  const { botsLocked } = useMemberLimits();
  return (
    <div className="grid flex-1 place-items-center">
      <Button disabled={botsLocked} onClick={onCreate}>
        <Plus size={16} aria-hidden="true" />
        <Trans>New bot</Trans>
      </Button>
    </div>
  );
}
