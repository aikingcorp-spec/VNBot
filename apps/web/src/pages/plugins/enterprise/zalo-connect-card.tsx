// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { Trans, useLingui } from "@lingui/react/macro";
import { Badge, buttonVariants } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ChatCard } from "../../../components/messages/ChatCard";
import { useSpaceQueries } from "../../../lib/query/query";
import { ZaloIcon } from "./zalo-view";

/** Opens VNBot's own Zalo page, where the three ways to connect are. */
export function ZaloConnectCard() {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const { data: zalo, isError } = useQuery(queries.messaging.zalo.list.queryOptions());
  const connected = zalo?.connections.some(({ status }) => status === "connected");
  return (
    <ChatCard data-testid="zalo-connect-card" className="flex items-center gap-3">
      <ZaloIcon className="size-10 shrink-0 rounded-xl" />
      <div className="min-w-0 flex-1">
        <p className="text-body font-medium">Zalo</p>
        <p className="text-body-sm text-muted-foreground">
          {zalo && !zalo.canManage ? (
            <Trans>The owner of this Space connects it.</Trans>
          ) : (
            t`Answer customers right in Zalo`
          )}
        </p>
      </div>
      {connected ? (
        <Badge variant="secondary">
          <Trans>Connected</Trans>
        </Badge>
      ) : null}
      {/* Until it is known who may connect it, no button promises that. */}
      {isError || zalo?.canManage ? (
        <Link
          to={{ search: "?integrations=zalo" }}
          className={buttonVariants({ variant: connected ? "secondary" : "default" })}
        >
          {connected || isError ? <Trans>Open</Trans> : <Trans>Connect</Trans>}
        </Link>
      ) : null}
    </ChatCard>
  );
}
