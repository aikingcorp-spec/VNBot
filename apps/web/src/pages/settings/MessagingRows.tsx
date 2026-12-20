import { Trans, useLingui } from "@lingui/react/macro";
import type { MessagingAgentConnection, MessagingChannelMembership } from "@rakazo/contracts";
import { isTelegramProvider, messagingLinkUrl } from "@rakazo/core";
import { Button, buttonVariants } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { useId } from "react";
import { QrCode } from "../../components/QrCode";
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

export function MessagingLinkCode({
  linkRequest,
  address,
}: {
  linkRequest: { code: string; provider: string; shared?: boolean };
  address?: string;
}) {
  const { t } = useLingui();
  const code = linkRequest.code;
  const app = providerLabel(linkRequest.provider);
  const url = address ? messagingLinkUrl(linkRequest.provider, address, code) : null;
  const isTelegram = isTelegramProvider(linkRequest.provider);
  const openInNewTab = url ? url.startsWith("http://") || url.startsWith("https://") : false;
  return (
    <>
      {url ? (
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <QrCode value={url} label={t`QR code to open ${app}`} />
          <div className="min-w-0 flex-1">
            <a
              className={buttonVariants({ variant: "secondary" })}
              href={url}
              target={openInNewTab ? "_blank" : undefined}
              rel={openInNewTab ? "noreferrer" : undefined}
            >
              <Trans>Open {app}</Trans>
            </a>
            <p className="mt-2 text-body text-foreground/75" data-testid="messaging-link-code">
              {isTelegram ? (
                <Trans>
                  Tap Start within 10 minutes, or send{" "}
                  <span className="font-mono text-foreground">{code}</span> to{" "}
                  <span className="text-foreground">{address}</span>.
                </Trans>
              ) : (
                <Trans>
                  Scan or open {app} to send{" "}
                  <span className="font-mono text-foreground">{code}</span> to{" "}
                  <span className="text-foreground">{address}</span> within 10 minutes.
                </Trans>
              )}
            </p>
          </div>
        </div>
      ) : (
        <p className="mt-2 text-body text-foreground/75" data-testid="messaging-link-code">
          {address ? (
            <Trans>
              Send <span className="font-mono text-foreground">{code}</span> to{" "}
              <span className="text-foreground">{address}</span> from {app} within 10 minutes.
            </Trans>
          ) : (
            <Trans>
              Send <span className="font-mono text-foreground">{code}</span> from {app} within 10
              minutes.
            </Trans>
          )}
        </p>
      )}
      {linkRequest.shared ? (
        <p className="mt-1 text-body-sm text-muted-foreground">
          <Trans>Everyone in this bot's space can read the chats it gets from {app}.</Trans>
        </p>
      ) : null}
    </>
  );
}
