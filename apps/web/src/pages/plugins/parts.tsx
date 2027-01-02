import { Trans, useLingui } from "@lingui/react/macro";
import type { ConnectionCatalogItem, McpServer, PluginMarketplaceEntry } from "@rakazo/contracts";
import { mcpServerConnection } from "@rakazo/contracts";
import { catalogItemAccounts, catalogItemKey } from "@rakazo/core";
import { mcpServerStatusLabel } from "@rakazo/i18n/plugin-catalog";
import { Button, SectionHeading } from "@rakazo/ui-web";
import { ArrowLeft, Check, CircleAlert, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import {
  ROW_BUTTON,
  ROW_HOVER,
  ROW_SHELL,
  serviceIconFor,
} from "../../components/integrations/plugin-marketplace";
import { useCatalogIconVisibility } from "../../components/integrations/use-catalog-icon-visibility";
import { catalogDescription } from "../../lib/catalog-text";
import { appPurpose } from "./app-purpose";
import type { PluginConnections } from "./use-plugin-connections";

export function ConnectorIcon({ name, logo }: { name: string; logo?: string | null }) {
  const { ready, placeholderRef } = useCatalogIconVisibility(Boolean(logo));
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const logoFailed = Boolean(logo) && failedLogo === logo;
  const ServiceIcon = serviceIconFor(name);
  return logo && ready && !logoFailed ? (
    <img
      src={logo}
      alt=""
      decoding="async"
      onError={() => setFailedLogo(logo)}
      className="size-10 shrink-0 rounded-xl bg-accent object-contain"
    />
  ) : (
    <div
      ref={placeholderRef}
      aria-hidden="true"
      className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-body font-semibold text-foreground"
    >
      {ServiceIcon ? <ServiceIcon aria-hidden="true" className="size-4" /> : Array.from(name)[0]}
    </div>
  );
}

export function ConnectionStatus({ server }: { server: McpServer }) {
  const state = mcpServerConnection(server);
  if (state === "connected" && server.codingReadOnly)
    return (
      <span className="text-body-sm text-muted-foreground">
        <Trans>This connection can read coding tasks but cannot start them.</Trans>
      </span>
    );
  const warning = state === "needs_sign_in" || state === "needs_client";
  const Icon =
    state === "connected"
      ? Check
      : warning
        ? TriangleAlert
        : state === "not_working"
          ? CircleAlert
          : null;
  const tone =
    state === "connected"
      ? "text-success"
      : warning
        ? "text-warning"
        : state === "not_working"
          ? "text-destructive"
          : "text-muted-foreground";
  return (
    <span className={`flex min-w-0 items-center gap-1 text-body-sm ${tone}`}>
      {Icon ? <Icon aria-hidden="true" className="size-3.5 shrink-0" /> : null}
      <span className="truncate">{mcpServerStatusLabel(state)}</span>
    </span>
  );
}

/** A sub-view's heading with its back button. */
export function ViewTitle({ title, onBack }: { title: ReactNode; onBack: () => void }) {
  const { t } = useLingui();
  return (
    <div className="flex items-center gap-2">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="-ms-2 text-muted-foreground"
        aria-label={t`Back`}
        onClick={onBack}
      >
        <ArrowLeft className="rtl:rotate-180" />
      </Button>
      <SectionHeading as="h2" variant="heading">
        {title}
      </SectionHeading>
    </div>
  );
}

/** What every catalog tile needs to read and act on its app. */
export type TileContext = {
  connections: PluginConnections;
  /** Managed apps whose brand also has a plugin, keyed by catalog item. */
  pluginForApp: Map<string, PluginMarketplaceEntry>;
  onOpenApp: (item: ConnectionCatalogItem) => void;
  /** Opens where a chat app is set up; absent where that cannot be reached. */
  onOpenChatApp?: () => void;
};

/** One app in a list. The whole row opens its page; a quiet mark says it is already added. */
export function AppRow({
  icon,
  name,
  description,
  label,
  added,
  busy,
  testId,
  onOpen,
}: {
  icon: ReactNode;
  name: string;
  description?: ReactNode;
  label: string;
  added?: boolean;
  busy?: boolean;
  testId?: string;
  onOpen: () => void;
}) {
  return (
    <div data-testid={testId} className={`${ROW_SHELL} ${ROW_HOVER}`}>
      <button type="button" className={ROW_BUTTON} aria-label={label} onClick={onOpen}>
        {icon}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body-lg font-medium text-foreground">{name}</span>
          {description ? (
            <span className="block truncate text-body-sm text-muted-foreground">{description}</span>
          ) : null}
        </span>
        {busy || added ? (
          <span className="flex shrink-0 items-center gap-1 text-body-sm text-muted-foreground">
            {busy ? (
              <Trans>Adding…</Trans>
            ) : (
              <>
                <Check aria-hidden="true" className="size-3.5 text-success" />
                <Trans>Added</Trans>
              </>
            )}
          </span>
        ) : null}
      </button>
    </div>
  );
}

/** An app of the managed catalog; its page connects it, or manages it once connected. */
export function CatalogTile({
  item,
  tileTestId = true,
  context,
}: {
  item: ConnectionCatalogItem;
  tileTestId?: boolean;
  context: TileContext;
}) {
  const { t, i18n } = useLingui();
  const { connections, onOpenApp } = context;
  const connected = connections.itemConnected(item);
  const purpose = appPurpose(item);
  const shared = catalogItemAccounts(connections.connections, item).some((row) => row.organization);
  const { name } = item;
  return (
    <AppRow
      icon={<ConnectorIcon name={name} logo={item.logo} />}
      name={name}
      description={
        shared ? (
          <Trans>Organization</Trans>
        ) : purpose ? (
          i18n._(purpose)
        ) : (
          catalogDescription(item.description ?? "")
        )
      }
      label={connected ? t`Added: ${name}` : t`Add ${name}`}
      added={connected}
      busy={connections.pending === catalogItemKey(item)}
      testId={tileTestId && connected ? `connection-tile-${item.slug.toLowerCase()}` : undefined}
      onOpen={() => onOpenApp(item)}
    />
  );
}

/** Leads from an app's tools to messaging the bot from that app. */
export function ChatAppLink({ name, onOpen }: { name: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      className="rounded-sm text-foreground underline underline-offset-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      onClick={onOpen}
    >
      <Trans>Chat from {name}</Trans>
    </button>
  );
}
