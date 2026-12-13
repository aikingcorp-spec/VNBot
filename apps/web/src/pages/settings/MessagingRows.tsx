import { Trans } from "@lingui/react/macro";
import type { MessagingAgentConnection, MessagingChannelMembership } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { useId } from "react";
import { providerLabel } from "../../lib/integrations/messaging";

export function Row({ children, actions }: { children: ReactNode; actions: ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-3 text-body text-foreground/75">
      <span className="min-w-0 truncate">{children}</span>
      <span className="flex shrink-0 gap-2">{actions}</span>
    </li>
  );
}

/** A request is a sentence: it wraps instead of losing its end, and describes its buttons. */
export function RequestRow({
  children,
  onRespond,
}: {
  children: ReactNode;
  onRespond: (accept: boolean) => void;
}) {
  const id = useId();
  return (
    <li className="flex items-center justify-between gap-3 text-body text-foreground/75">
      <span id={id} className="min-w-0 break-words">
        {children}
      </span>
      <span className="flex shrink-0 gap-2">
        <Button size="sm" aria-describedby={id} onClick={() => onRespond(true)}>
          <Trans>Allow</Trans>
        </Button>
        <Button
          size="sm"
          variant="secondary"
          aria-describedby={id}
          onClick={() => onRespond(false)}
        >
          <Trans>Decline</Trans>
        </Button>
      </span>
    </li>
  );
}

export function Meta({ children }: { children: ReactNode }) {
  return <span className="ml-2 text-label text-muted-foreground/70">{children}</span>;
}

export function ConnectionStatus({
  state,
}: {
  state: "unconfigured" | "starting" | "ready" | "error";
}) {
  if (state === "ready") return <Trans>Connected</Trans>;
  if (state === "starting") return <Trans>Starting</Trans>;
  if (state === "error") return <Trans>Could not connect</Trans>;
  return <Trans>Not connected</Trans>;
}

export function InviteText({
  channel,
  agent,
}: {
  channel: MessagingChannelMembership;
  agent: string;
}) {
  const group = channel.name ?? "";
  const app = providerLabel(channel.provider);
  return (
    <>
      {group ? (
        <Trans>
          {agent} was invited to {group}
        </Trans>
      ) : (
        <Trans>{agent} was invited to a group</Trans>
      )}
      <Meta>
        <Trans>{app} group</Trans>
      </Meta>
    </>
  );
}

export function ConnectionRequestText({
  connection,
  agent,
}: {
  connection: MessagingAgentConnection;
  agent: string | undefined;
}) {
  const owner = connection.peerOwnerLabel;
  const peer = connection.peerBotName;
  return agent ? (
    <Trans>
      {owner}'s {peer} wants to connect to {agent}
    </Trans>
  ) : (
    <Trans>
      {owner}'s {peer} wants to connect to your bot
    </Trans>
  );
}

export function AppLabel({ provider, detail }: { provider: string; detail?: string }) {
  return (
    <>
      <p>{providerLabel(provider)}</p>
      {detail ? <p className="mt-0.5 text-body-sm text-muted-foreground">{detail}</p> : null}
    </>
  );
}
