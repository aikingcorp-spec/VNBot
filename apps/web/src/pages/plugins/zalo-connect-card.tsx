import { Trans, useLingui } from "@lingui/react/macro";
import { Badge, buttonVariants } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ChatCard } from "../../components/messages/ChatCard";
import { useSpaceQueries } from "../../lib/query/query";
import { ZaloIcon } from "./zalo-view";

/** Opens VNBot's own Zalo page, where the three ways to connect are. */
export function ZaloConnectCard() {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const zalo = useQuery(queries.messaging.zalo.list.queryOptions()).data;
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
      {zalo && !zalo.canManage ? null : (
        <Link
          to={{ search: "?integrations=zalo" }}
          className={buttonVariants({ variant: connected ? "secondary" : "default" })}
        >
          {connected ? <Trans>Open</Trans> : <Trans>Connect</Trans>}
        </Link>
      )}
    </ChatCard>
  );
}
