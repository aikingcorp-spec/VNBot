import { Trans, useLingui } from "@lingui/react/macro";
import type { ConnectionCatalogItem } from "@rakazo/contracts";
import { CONNECTION_LABEL_MAX_LENGTH } from "@rakazo/contracts";
import type { ConnectionOwnerChoice } from "@rakazo/core";
import { catalogAccountsForManagement, catalogItemKey } from "@rakazo/core";
import { Button, Input, Spinner } from "@rakazo/ui-web";
import { ArrowLeft, Plus } from "lucide-react";
import { useState } from "react";
import { ConnectionOwnerPicker } from "../../components/integrations/connection-owner-picker";
import { serviceIconFor } from "../../components/integrations/plugin-marketplace";
import { SettingsGroup } from "../../components/settings/SettingsRows";
import { catalogDescription } from "../../lib/catalog-text";
import { AppBots } from "./app-bots";
import { appPurpose } from "./app-purpose";
import { ChatAppLink } from "./parts";
import { ToolPermissions } from "./tool-permissions";
import type { PluginConnections } from "./use-plugin-connections";

/** A connected app's page: its accounts, adding another, its tools, and uninstalling it. */
export function ConnectorDetail({
  item,
  organizationName,
  state,
  onBack,
  onOpenChatApp,
}: {
  item: ConnectionCatalogItem;
  organizationName?: string | null;
  state: PluginConnections;
  onBack: () => void;
  onOpenChatApp?: () => void;
}) {
  const { t, i18n } = useLingui();
  const { name } = item;
  const purpose = appPurpose(item);
  const about = purpose ? i18n._(purpose) : catalogDescription(item.description ?? "");
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const ServiceIcon = serviceIconFor(item.name);
  const logoFailed = Boolean(item.logo) && failedLogo === item.logo;
  const {
    connections,
    pending,
    labelDrafts,
    setLabelDrafts,
    tools,
    toolsLoading,
    toolsFailed,
    connect,
    revokeAccount,
    uninstall,
    renameAccount,
    setAccess,
  } = state;
  const [owner, setOwner] = useState<ConnectionOwnerChoice>("me");
  const accounts = catalogAccountsForManagement(connections, item);
  const shared = accounts.some((row) => row.organization);
  const managed = accounts.filter((row) => row.manageable !== false && row.status === "connected");
  const adding =
    !item.connected && accounts.every((row) => !row.organization && row.status === "error");
  const key = catalogItemKey(item);
  const connecting = pending === key;
  const uninstalling = pending === `uninstall:${key}`;

  const connectButton = (
    <Button
      type="button"
      variant={adding ? "default" : "secondary"}
      size={adding ? "xl" : undefined}
      className={adding ? "w-full" : undefined}
      disabled={connecting || uninstalling}
      onClick={() => connect(item, organizationName ? owner : "me")}
    >
      {adding ? null : <Plus data-icon="inline-start" />}
      {connecting ? (
        <Trans>Adding…</Trans>
      ) : adding ? (
        <Trans>Connect {name}</Trans>
      ) : (
        <Trans>Add another</Trans>
      )}
    </Button>
  );

  const hasRows = accounts.length > 0 || Boolean(organizationName);

  return (
    <div data-testid="connection-detail" className="mx-auto w-full max-w-2xl space-y-6 px-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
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
          {item.logo && !logoFailed ? (
            <img
              src={item.logo}
              alt=""
              loading="lazy"
              decoding="async"
              onError={() => setFailedLogo(item.logo ?? null)}
              className="size-12 shrink-0 rounded-2xl bg-accent object-contain"
            />
          ) : (
            <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-body font-semibold text-foreground">
              {ServiceIcon ? (
                <ServiceIcon aria-hidden="true" className="size-5" />
              ) : (
                Array.from(item.name)[0]
              )}
            </div>
          )}
          <div className="min-w-0">
            <div className="truncate text-heading3 font-medium text-foreground">{item.name}</div>
            {about ? (
              <p className="line-clamp-2 text-body-sm text-muted-foreground">{about}</p>
            ) : null}
          </div>
        </div>
        {!shared && !adding ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={uninstalling || connecting}
            onClick={() => void uninstall(item)}
          >
            {uninstalling ? <Trans>Removing…</Trans> : <Trans>Uninstall</Trans>}
          </Button>
        ) : null}
      </div>

      <section data-testid="connection-accounts" className="space-y-4">
        {hasRows ? (
          <SettingsGroup
            title={!adding ? <Trans>Accounts</Trans> : undefined}
            action={!adding ? connectButton : undefined}
          >
            {accounts.map((row) => (
              <div key={row.id} className="group/account flex items-center gap-2 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  {row.manageable === false || (!row.organization && row.status === "error") ? (
                    <div className="truncate text-body">{row.displayName}</div>
                  ) : (
                    <Input
                      value={labelDrafts[row.id] ?? row.displayName}
                      aria-label={t`Account label`}
                      maxLength={CONNECTION_LABEL_MAX_LENGTH}
                      size="lg"
                      className="-ms-2 rounded-lg border-transparent bg-transparent px-2 text-body shadow-none hover:bg-accent/60 focus-visible:bg-background dark:bg-transparent"
                      onChange={(event) =>
                        setLabelDrafts((current) => ({
                          ...current,
                          [row.id]: event.target.value,
                        }))
                      }
                      onBlur={() => void renameAccount(row)}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229) {
                          if (event.key === "Escape") event.stopPropagation();
                          return;
                        }
                        if (event.key === "Enter") {
                          event.currentTarget.blur();
                        }
                      }}
                    />
                  )}
                  {row.organization ? (
                    <div className="text-body-sm text-muted-foreground">
                      <Trans>Organization</Trans>
                    </div>
                  ) : null}
                </div>
                {!row.organization && row.status === "error" ? (
                  <span className="text-body-sm text-muted-foreground">
                    <Trans>Needs sign-in</Trans>
                  </span>
                ) : null}
                {row.organization && row.status !== "connected" ? (
                  row.manageable !== false ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={connecting}
                      onClick={() => connect(item, { reconnectId: row.id })}
                    >
                      <Trans>Reconnect</Trans>
                    </Button>
                  ) : (
                    <span className="text-body-sm text-muted-foreground">
                      <Trans>Needs sign-in</Trans>
                    </span>
                  )
                ) : null}
                {row.manageable !== false ? (
                  <Button
                    type="button"
                    variant="ghost"
                    className="shrink-0 px-2.5 text-label text-muted-foreground pointer-fine:opacity-0 pointer-fine:group-focus-within/account:opacity-100 pointer-fine:group-hover/account:opacity-100"
                    disabled={pending === row.id || uninstalling}
                    onClick={() => revokeAccount(row)}
                  >
                    {pending === row.id ? <Trans>Removing…</Trans> : <Trans>Remove</Trans>}
                  </Button>
                ) : null}
              </div>
            ))}
            {organizationName ? (
              <ConnectionOwnerPicker
                organizationName={organizationName}
                value={owner}
                onChange={setOwner}
              />
            ) : null}
          </SettingsGroup>
        ) : null}
        {adding || !hasRows ? connectButton : null}
      </section>

      {managed.map((row) => (
        <AppBots
          key={row.id}
          row={row}
          named={managed.length > 1}
          disabled={Boolean(pending)}
          onChange={(access) => setAccess(row, access)}
        />
      ))}

      {toolsFailed ? (
        <p role="alert" className="text-body-sm text-destructive">
          <Trans>Could not load permissions</Trans>
        </p>
      ) : toolsLoading ? (
        <div className="text-muted-foreground">
          <Spinner aria-label={t`Loading tool permissions…`} />
        </div>
      ) : tools.length > 0 ? (
        <ToolPermissions tools={tools} slug={item.slug} />
      ) : null}

      {item.chatApp && onOpenChatApp ? (
        <p data-testid="chat-app-hint" className="text-body-sm">
          <ChatAppLink name={item.name} onOpen={onOpenChatApp} />
        </p>
      ) : null}
    </div>
  );
}
