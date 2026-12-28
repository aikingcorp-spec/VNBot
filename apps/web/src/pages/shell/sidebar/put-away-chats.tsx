import { Trans } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";
import type { ComponentProps } from "react";
import { ArchivedChats } from "./archived-chats";
import { SnoozedChats } from "./snoozed-chats";

/** The bottom of the sidebar: the bot store for a new account, then snoozed and archived chats. */
export function PutAwayChats({
  offerTemplates,
  openTemplates,
  snoozed,
  archived,
  showSpaceSearch,
}: {
  offerTemplates: boolean;
  openTemplates: () => void;
  snoozed: Omit<ComponentProps<typeof SnoozedChats>, "showSpaceSearch">;
  archived: Omit<ComponentProps<typeof ArchivedChats>, "showSpaceSearch">;
  showSpaceSearch: boolean;
}) {
  return (
    <>
      {offerTemplates ? (
        <Button variant="ghost" size="sm" onClick={openTemplates}>
          <Trans>Thêm nhân viên từ Kho bot</Trans>
        </Button>
      ) : null}
      <SnoozedChats {...snoozed} showSpaceSearch={showSpaceSearch} />
      <ArchivedChats
        archivedBots={archived.archivedBots}
        archivedGroups={archived.archivedGroups}
        rpc={archived.rpc}
        refreshBots={archived.refreshBots}
        setDeleteTarget={archived.setDeleteTarget}
        setDeleteGroupTarget={archived.setDeleteGroupTarget}
        showSpaceSearch={showSpaceSearch}
      />
    </>
  );
}
