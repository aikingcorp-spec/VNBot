import { Trans, useLingui } from "@lingui/react/macro";
import { POPULAR_TRIGGER_APPS, TRIGGER_APP_SITES } from "@rakazo/core";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Field,
  FieldLabel,
  Input,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  Switch,
  toast,
} from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ellipsis, Plug, Plus, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { AppLogo } from "../../../components/integrations/AppLogo";
import { Notice } from "../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { withSpaceHeaders } from "../../../lib/query/rpc";
import type { AppTriggerDraft } from "../../../lib/routines/routine-draft";
import { useEventListener } from "../../../lib/use-event-listener";
import { triggerAppLogo } from "./app-trigger-logos";

type AppTriggerTypeInfo = {
  provider?: string;
  app: string;
  event: string;
  label: string;
  description?: string;
  configSchema?: Record<string, unknown>;
};

type AppTriggerProviderInfo = {
  id: string;
  name: string;
  capabilities: { oauth: boolean; renewable: boolean; apps: string[] };
  triggers: AppTriggerTypeInfo[];
};

type AppTriggerAccountInfo = {
  id: string;
  provider: string;
  app: string;
  externalAccountId: string;
  label: string;
};

type AppTriggerCatalog = {
  providers: AppTriggerProviderInfo[];
  accounts: AppTriggerAccountInfo[];
  dynamicTriggers: Record<string, AppTriggerTypeInfo[]>;
  loadingTriggers: Record<string, boolean>;
  connecting: string | null;
  error: string | null;
  connect: (providerId: string) => void;
  disconnect: (accountId: string) => void;
  disconnecting?: boolean;
  /** Clears the "may be missing" note once the owner has looked. */
  markReviewed?: (review: { accountId: string; until: string }) => void;
  markingReviewed?: boolean;
  loading?: boolean;
  loadFailed?: boolean;
  retry?: () => void;
  failedTriggers?: Record<string, boolean>;
  declined?: string;
  loadTriggers: (providerId: string, app: string) => void;
};

type ConfigSchemaField = {
  name: string;
  label: string;
  type: string;
  description?: string;
  required: boolean;
};

function schemaKey(providerId: string, app: string): string {
  return `${providerId}:${app.toLowerCase()}`;
}

function humanizeFieldName(name: string): string {
  const spaced = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase() : name;
}

function parseConfigSchema(schema: Record<string, unknown> | undefined): ConfigSchemaField[] {
  if (!schema || typeof schema !== "object") return [];
  const rawProps = schema.properties;
  if (!rawProps || typeof rawProps !== "object" || Array.isArray(rawProps)) return [];
  const required = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((entry): entry is string => typeof entry === "string")
      : [],
  );
  const fields: ConfigSchemaField[] = [];
  for (const [name, rawDef] of Object.entries(rawProps as Record<string, unknown>)) {
    if (!rawDef || typeof rawDef !== "object" || Array.isArray(rawDef)) continue;
    const def = rawDef as Record<string, unknown>;
    const type = typeof def.type === "string" ? def.type : "string";
    if (type === "object" || type === "array") continue;
    fields.push({
      name,
      label:
        typeof def.title === "string" && def.title.trim()
          ? def.title.trim()
          : humanizeFieldName(name),
      type,
      description:
        typeof def.description === "string" && def.description.trim()
          ? def.description.trim()
          : undefined,
      required: required.has(name),
    });
  }
  return fields.sort((a, b) => Number(b.required) - Number(a.required));
}

async function readCatalog<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(`/api/v1/triggers/${path}`, {
    credentials: "include",
    headers: withSpaceHeaders(),
    signal,
  });
  if (!response.ok) throw new Error("Could not load app events");
  return response.json();
}

export function useAppTriggerCatalog(enabled: boolean): AppTriggerCatalog {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const client = useQueryClient();
  const accountsKey = [...queries.routines.list.key(), "app-accounts"];
  const providers = useQuery({
    queryKey: [...queries.routines.key(), "app-providers"],
    queryFn: ({ signal }) =>
      readCatalog<{ providers: AppTriggerProviderInfo[] }>("providers", signal),
    enabled,
    refetchOnWindowFocus: true,
  });
  const accounts = useQuery({
    queryKey: accountsKey,
    queryFn: ({ signal }) =>
      readCatalog<{ accounts: AppTriggerAccountInfo[]; incomplete?: boolean }>("accounts", signal),
    enabled,
    refetchOnWindowFocus: "always",
  });
  const [dynamicTriggers, setDynamicTriggers] = useState<Record<string, AppTriggerTypeInfo[]>>({});
  const [loadingTriggers, setLoadingTriggers] = useState<Record<string, boolean>>({});
  const [failedTriggers, setFailedTriggers] = useState<Record<string, boolean>>({});
  const [declined, setDeclined] = useState(false);
  const fetchedKeys = useRef(new Set<string>());

  useEventListener(enabled ? window : null, "message", (event: MessageEvent) => {
    if (event.origin !== window.location.origin) return;
    const type = (event.data as { type?: string } | null)?.type;
    if (type === "rakazo:app-trigger-connected") {
      setDeclined(false);
      void client.invalidateQueries({ queryKey: queries.routines.key() });
    } else if (type === "rakazo:app-trigger-denied") {
      setDeclined(true);
    }
  });

  const loadTriggers = useCallback((providerId: string, app: string) => {
    const cleanProvider = providerId.trim();
    const cleanApp = app.trim().toLowerCase();
    if (!cleanProvider || !cleanApp) return;
    const key = schemaKey(cleanProvider, cleanApp);
    if (fetchedKeys.current.has(key)) return;
    fetchedKeys.current.add(key);
    setFailedTriggers((prev) => ({ ...prev, [key]: false }));
    setLoadingTriggers((prev) => ({ ...prev, [key]: true }));
    void (async () => {
      try {
        const params = new URLSearchParams({ provider: cleanProvider, app: cleanApp });
        const res = await fetch(`/api/v1/triggers/types?${params}`, {
          credentials: "include",
          headers: withSpaceHeaders(),
        });
        if (!res.ok) throw new Error("Could not load app events");
        const data = (await res.json()) as { triggers?: AppTriggerTypeInfo[] };
        const triggers = Array.isArray(data.triggers) ? data.triggers : [];
        setDynamicTriggers((prev) => ({
          ...prev,
          [key]: triggers,
        }));
      } catch {
        fetchedKeys.current.delete(key);
        setFailedTriggers((prev) => ({ ...prev, [key]: true }));
      } finally {
        setLoadingTriggers((prev) => ({ ...prev, [key]: false }));
      }
    })();
  }, []);

  const [popupBlocked, setPopupBlocked] = useState(false);
  const connection = useSave({
    save: async (providerId: string) => {
      const response = await fetch(
        `/api/v1/triggers/oauth/${encodeURIComponent(providerId)}/begin`,
        {
          method: "POST",
          credentials: "include",
          headers: withSpaceHeaders(),
        },
      );
      if (!response.ok) throw new Error(t`Could not start account connection.`);
      const data = (await response.json()) as { authorizationUrl?: string };
      if (!data.authorizationUrl) throw new Error(t`Could not start account connection.`);
      return data.authorizationUrl;
    },
    onSaved: (url) => {
      if (!window.open(url, "rakazo-app-trigger-oauth", "popup,width=560,height=700")) {
        setPopupBlocked(true);
      }
    },
  });

  const disconnect = useSave({
    save: async (accountId: string) => {
      const response = await fetch(`/api/v1/triggers/accounts/${encodeURIComponent(accountId)}`, {
        method: "DELETE",
        credentials: "include",
        headers: withSpaceHeaders(),
      });
      if (!response.ok) throw new Error("Disconnect failed");
    },
    write: (_, id, set) => {
      set<typeof accounts.data>(
        accountsKey,
        (data) =>
          data && {
            ...data,
            accounts: data.accounts.filter((account) => account.id !== id),
          },
      );
    },
    stale: [queries.routines.key()],
  });
  const reviewed = useSave({
    save: async ({ accountId, until }: { accountId: string; until: string }) => {
      const response = await fetch(
        `/api/v1/triggers/accounts/${encodeURIComponent(accountId)}/reviewed?${new URLSearchParams({ until })}`,
        {
          method: "POST",
          credentials: "include",
          headers: withSpaceHeaders(),
        },
      );
      if (!response.ok) throw new Error("Could not save the check");
    },
    stale: [queries.routines.key()],
    onFailed: () => toast.error(t`Could not save. Try again.`),
  });
  const accountsFailed = accounts.isError || accounts.data?.incomplete;
  return {
    providers: providers.data?.providers ?? [],
    accounts: accounts.data?.accounts ?? [],
    loading: enabled && (providers.isPending || accounts.isPending),
    loadFailed: providers.isError || accountsFailed,
    retry: () => {
      if (providers.isError) void providers.refetch();
      if (accountsFailed) void accounts.refetch();
    },
    dynamicTriggers,
    loadingTriggers,
    failedTriggers,
    connecting: connection.pending ? (connection.input ?? null) : null,
    disconnecting: disconnect.pending,
    markReviewed: reviewed.run,
    markingReviewed: reviewed.pending,
    declined: declined ? connection.input : undefined,
    error: popupBlocked
      ? t`Allow pop-ups to connect an account without losing your edits.`
      : disconnect.error
        ? t`Could not disconnect this account. Try again.`
        : connection.error
          ? t`Could not start account connection.`
          : null,
    connect: (id) => {
      setPopupBlocked(false);
      setDeclined(false);
      disconnect.reset();
      connection.run(id);
    },
    disconnect: (id) => {
      setDeclined(false);
      connection.reset();
      disconnect.run(id);
    },
    loadTriggers,
  };
}

export function defaultAppTriggerDraft(catalog: AppTriggerCatalog): AppTriggerDraft {
  const firstAccount = catalog.accounts[0];
  if (firstAccount) {
    const provider = catalog.providers.find((p) => p.id === firstAccount.provider);
    const dynamic = catalog.dynamicTriggers[schemaKey(firstAccount.provider, firstAccount.app)];
    const firstTrigger =
      provider?.triggers.find((tr) => tr.app === firstAccount.app) ?? dynamic?.[0];
    return {
      provider: firstAccount.provider,
      app: firstAccount.app,
      event: firstTrigger?.event ?? "",
      accountId: firstAccount.id,
    };
  }
  const firstProvider = catalog.providers[0];
  const firstTrigger = firstProvider?.triggers[0];
  return {
    provider: firstProvider?.id ?? "",
    app: firstTrigger?.app ?? firstProvider?.capabilities.apps[0] ?? "",
    event: firstTrigger?.event ?? "",
    accountId: "",
  };
}

export function AppTriggerCard({
  value,
  catalog,
  idPrefix,
  onChange,
  onRemove,
  onConnectApps,
  unavailable,
  review,
}: {
  value: AppTriggerDraft;
  unavailable?: boolean;
  review?: { from: string; until: string };
  catalog: AppTriggerCatalog;
  idPrefix: string;
  onChange: (next: AppTriggerDraft) => void;
  onRemove: () => void;
  /** Opens the shared Connect Apps flow for multi-app trigger providers. */
  onConnectApps?: () => void;
}) {
  const { t, i18n } = useLingui();
  const [confirm, setConfirm] = useState(false);
  const selectedAccount = catalog.accounts.find((a) => a.id === value.accountId);
  const providerId = selectedAccount?.provider ?? value.provider;
  const appSlug = selectedAccount?.app ?? value.app;
  const selectedProvider = catalog.providers.find((p) => p.id === providerId);

  useEffect(() => {
    if (providerId && appSlug) {
      catalog.loadTriggers(providerId, appSlug);
    }
  }, [providerId, appSlug, catalog.loadTriggers]);

  const staticTriggers = selectedProvider?.triggers ?? [];
  const dynamicKey = providerId && appSlug ? schemaKey(providerId, appSlug) : "";
  const dynamicList = dynamicKey ? (catalog.dynamicTriggers[dynamicKey] ?? []) : [];
  const triggers = dynamicList.length > 0 ? dynamicList : staticTriggers;
  const loadingEvents = Boolean(dynamicKey && catalog.loadingTriggers[dynamicKey]);
  const selectedTrigger = triggers.find((tr) => tr.event === value.event);
  const configFields = parseConfigSchema(selectedTrigger?.configSchema);

  const connectedApps = new Set(catalog.accounts.map((a) => a.app.toLowerCase()));
  const oauthProviders = catalog.providers.filter((p) => p.capabilities.oauth);
  const oauthAppSet = new Set(
    oauthProviders.flatMap((p) => p.capabilities.apps.map((a) => a.toLowerCase())),
  );
  const hasCatalogProvider = catalog.providers.some((p) => !p.capabilities.oauth);

  const connectableApps: Array<{
    value: string;
    label: string;
    logo?: string;
    site?: string;
    isMore?: boolean;
    disabled?: boolean;
    onSelect: () => void;
  }> = [];

  for (const provider of oauthProviders) {
    const providerApps = provider.capabilities.apps.map((a) => a.toLowerCase());
    const connected = catalog.accounts.some((account) => account.provider === provider.id);
    const name = provider.name;
    const primaryApp = providerApps[0] ?? provider.id.toLowerCase();
    connectableApps.push({
      value: `connect:${provider.id}`,
      label: connected ? t`Connect another ${name} account` : name,
      logo: triggerAppLogo(primaryApp),
      site: TRIGGER_APP_SITES[primaryApp],
      disabled: catalog.connecting === provider.id,
      onSelect: () => void catalog.connect(provider.id),
    });
  }

  if (hasCatalogProvider && onConnectApps) {
    for (const popular of POPULAR_TRIGGER_APPS) {
      if (connectedApps.has(popular.app) || oauthAppSet.has(popular.app)) continue;
      connectableApps.push({
        value: `connect-app:${popular.app}`,
        label: popular.label,
        logo: triggerAppLogo(popular.app),
        site: popular.site,
        onSelect: onConnectApps,
      });
    }
    connectableApps.push({
      value: "connect-more",
      label: t`More apps…`,
      isMore: true,
      onSelect: onConnectApps,
    });
  }

  const appSelectItems = [
    ...catalog.accounts.map((account) => ({ value: account.id, label: account.label })),
    ...connectableApps.map((item) => ({ value: item.value, label: item.label })),
  ];
  const triggerSelectItems = triggers.map((trigger) => ({
    value: trigger.event,
    label: trigger.label,
  }));

  function updateConfigField(name: string, nextVal: unknown) {
    const nextConfig: Record<string, unknown> = { ...(value.config ?? {}) };
    if (nextVal === "" || nextVal === undefined || nextVal === null) {
      delete nextConfig[name];
    } else {
      nextConfig[name] = nextVal;
    }
    onChange({
      ...value,
      config: Object.keys(nextConfig).length > 0 ? nextConfig : undefined,
    });
  }

  const eventsFailed = catalog.failedTriggers?.[dynamicKey] && !triggers.length;
  const disconnected = Boolean(
    value.accountId && !selectedAccount && !catalog.loading && !catalog.loadFailed,
  );
  const name = selectedAccount?.label ?? selectedProvider?.name ?? appSlug;
  const day = { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" } as const;
  const from = review && i18n.date(review.from, day);
  const until = review && i18n.date(review.until, day);
  const hasAnyAppChoice = catalog.accounts.length > 0 || connectableApps.length > 0;

  return (
    <div className="rounded-xl border border-border p-3">
      <div className="flex items-center gap-2.5 px-0.5">
        <Plug size={16} strokeWidth={1.6} className="text-muted-foreground" aria-hidden />
        <span className="flex-1 text-body-lg text-foreground">
          <Trans>App event</Trans>
        </span>
        {selectedAccount && selectedProvider?.capabilities.oauth ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="ghost" size="icon-xs" aria-label={t`Manage account`} />}
            >
              <Ellipsis />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                disabled={Boolean(catalog.connecting)}
                onClick={() => catalog.connect(providerId)}
              >
                <Trans>Reconnect</Trans>
              </DropdownMenuItem>
              <DropdownMenuItem disabled={catalog.disconnecting} onClick={() => setConfirm(true)}>
                <Trans>Disconnect</Trans>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t`Remove app event`}
          onClick={onRemove}
          className="text-muted-foreground"
        >
          <X />
        </Button>
      </div>

      {confirm && selectedAccount ? (
        <ConfirmDialog
          title={t`Disconnect ${name}?`}
          description={t`All routines using this account will stop receiving its events. Other triggers will keep working.`}
          confirmLabel={t`Disconnect`}
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            catalog.disconnect(selectedAccount.id);
          }}
        />
      ) : null}
      {catalog.loadFailed ? (
        <Notice tone="warning" className="mt-2">
          <Trans>Could not load all apps and accounts.</Trans>{" "}
          <Button size="sm" variant="outline" onClick={catalog.retry}>
            <Trans>Retry</Trans>
          </Button>
        </Notice>
      ) : null}
      {disconnected ? (
        <Notice tone="warning" className="mt-2">
          <Trans>{name} is disconnected. Choose an account and save the routine.</Trans>
        </Notice>
      ) : unavailable && selectedAccount ? (
        <Notice tone="warning" className="mt-2">
          <Trans>No events are arriving from {name}.</Trans>{" "}
          {selectedProvider?.capabilities.oauth ? (
            <Button
              size="sm"
              variant="outline"
              disabled={Boolean(catalog.connecting)}
              onClick={() => catalog.connect(providerId)}
            >
              <Trans>Reconnect</Trans>
            </Button>
          ) : onConnectApps ? (
            <Button size="sm" variant="outline" onClick={onConnectApps}>
              <Trans>Connect</Trans>
            </Button>
          ) : (
            <Trans>Choose another account and save.</Trans>
          )}
        </Notice>
      ) : null}
      {review ? (
        <Notice tone="warning" className="mt-2">
          <Trans>
            Some messages may be missing. Check {name} from {from} to {until}.
          </Trans>{" "}
          {catalog.markReviewed ? (
            <Button
              size="sm"
              variant="outline"
              disabled={catalog.markingReviewed}
              onClick={() =>
                catalog.markReviewed?.({ accountId: value.accountId, until: review.until })
              }
            >
              <Trans>I’ve checked</Trans>
            </Button>
          ) : null}
        </Notice>
      ) : null}
      {catalog.declined ? (
        <Notice tone="warning" className="mt-2">
          <Trans>Connection declined. Choose Connect to try again.</Trans>{" "}
          <Button
            size="sm"
            variant="outline"
            onClick={() => catalog.declined && catalog.connect(catalog.declined)}
          >
            <Trans>Connect</Trans>
          </Button>
        </Notice>
      ) : null}

      {hasAnyAppChoice ? (
        <div className="mt-2.5 space-y-2.5">
          <Field>
            <FieldLabel htmlFor={`${idPrefix}-account`} className="font-normal">
              <Trans>App</Trans>
            </FieldLabel>
            <Select
              value={selectedAccount ? selectedAccount.id : null}
              items={appSelectItems}
              onValueChange={(selected) => {
                if (!selected) return;
                const connectable = connectableApps.find((item) => item.value === selected);
                if (connectable) {
                  connectable.onSelect();
                  return;
                }
                const account = catalog.accounts.find((a) => a.id === selected);
                if (!account) return;
                const provider = catalog.providers.find((p) => p.id === account.provider);
                if (
                  account.provider === value.provider &&
                  account.app === value.app &&
                  value.event
                ) {
                  onChange({ ...value, accountId: account.id });
                  return;
                }
                const cached = catalog.dynamicTriggers[schemaKey(account.provider, account.app)];
                const firstTrigger =
                  provider?.triggers.find((tr) => tr.app === account.app) ?? cached?.[0];
                catalog.loadTriggers(account.provider, account.app);
                onChange({
                  ...value,
                  provider: account.provider,
                  app: account.app,
                  accountId: account.id,
                  event: firstTrigger?.event ?? "",
                  config: undefined,
                });
              }}
            >
              <SelectTrigger id={`${idPrefix}-account`}>
                {selectedAccount ? (
                  <AppLogo
                    name={selectedAccount.label}
                    logo={triggerAppLogo(selectedAccount.app)}
                    site={TRIGGER_APP_SITES[selectedAccount.app.toLowerCase()]}
                    size="xs"
                  />
                ) : null}
                <SelectValue placeholder={t`Choose an app`} />
              </SelectTrigger>
              <SelectContent>
                {catalog.accounts.length > 0 ? (
                  <SelectGroup>
                    {connectableApps.length > 0 ? (
                      <SelectLabel>
                        <Trans>Connected</Trans>
                      </SelectLabel>
                    ) : null}
                    {catalog.accounts.map((account) => (
                      <SelectItem key={account.id} value={account.id}>
                        <span className="flex items-center gap-2">
                          <AppLogo
                            name={account.label}
                            logo={triggerAppLogo(account.app)}
                            site={TRIGGER_APP_SITES[account.app.toLowerCase()]}
                            size="xs"
                          />
                          <span>{account.label}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ) : null}
                {catalog.accounts.length > 0 && connectableApps.length > 0 ? (
                  <SelectSeparator />
                ) : null}
                {connectableApps.length > 0 ? (
                  <SelectGroup>
                    <SelectLabel>
                      <Trans>Connect an app</Trans>
                    </SelectLabel>
                    {connectableApps.map((item) => (
                      <SelectItem key={item.value} value={item.value} disabled={item.disabled}>
                        <span className="flex items-center gap-2">
                          {item.isMore ? (
                            <Plus
                              size={14}
                              className="shrink-0 text-muted-foreground"
                              aria-hidden
                            />
                          ) : (
                            <AppLogo
                              name={item.label}
                              logo={item.logo}
                              site={item.site}
                              size="xs"
                            />
                          )}
                          <span>{item.label}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ) : null}
              </SelectContent>
            </Select>
          </Field>

          {selectedAccount ? (
            <>
              <Field>
                <FieldLabel htmlFor={`${idPrefix}-event`} className="font-normal">
                  <Trans>Event</Trans>
                </FieldLabel>
                {eventsFailed ? (
                  <Notice tone="warning">
                    <Trans>Could not load events.</Trans>{" "}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => catalog.loadTriggers(providerId, appSlug)}
                    >
                      <Trans>Retry</Trans>
                    </Button>
                  </Notice>
                ) : triggers.length > 0 ? (
                  <Select
                    value={value.event || null}
                    items={triggerSelectItems}
                    onValueChange={(event) => {
                      if (!event) return;
                      const match = triggers.find((tr) => tr.event === event);
                      onChange({
                        ...value,
                        event,
                        ...(match ? { app: match.app } : {}),
                        config: undefined,
                      });
                    }}
                  >
                    <SelectTrigger id={`${idPrefix}-event`}>
                      <SelectValue placeholder={t`Choose event`} />
                    </SelectTrigger>
                    <SelectContent>
                      {triggers.map((trigger) => (
                        <SelectItem key={trigger.event} value={trigger.event}>
                          {trigger.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id={`${idPrefix}-event`}
                    value={value.event}
                    disabled={loadingEvents}
                    placeholder={loadingEvents ? t`Loading events…` : t`Event name`}
                    onChange={(e) => onChange({ ...value, event: e.target.value })}
                  />
                )}
              </Field>

              {configFields.map((field) => {
                const fieldId = `${idPrefix}-cfg-${field.name}`;
                const rawVal = value.config?.[field.name];
                if (field.type === "boolean") {
                  return (
                    <Field key={field.name} orientation="horizontal">
                      <FieldLabel htmlFor={fieldId} className="font-normal">
                        {field.label}
                      </FieldLabel>
                      <Switch
                        id={fieldId}
                        checked={Boolean(rawVal)}
                        onCheckedChange={(checked) => updateConfigField(field.name, checked)}
                      />
                    </Field>
                  );
                }
                return (
                  <Field key={field.name}>
                    <FieldLabel htmlFor={fieldId} className="font-normal">
                      {field.label}
                    </FieldLabel>
                    <Input
                      id={fieldId}
                      type={field.type === "integer" || field.type === "number" ? "number" : "text"}
                      value={rawVal === undefined || rawVal === null ? "" : String(rawVal)}
                      placeholder={field.description}
                      onChange={(e) => {
                        const next = e.target.value;
                        if (field.type === "integer" || field.type === "number") {
                          updateConfigField(field.name, next === "" ? "" : Number(next));
                        } else {
                          updateConfigField(field.name, next);
                        }
                      }}
                    />
                  </Field>
                );
              })}
            </>
          ) : null}
        </div>
      ) : catalog.loadFailed ? null : (
        <div className="mt-2.5 space-y-2">
          <p className="px-0.5 text-body-sm text-muted-foreground">
            {catalog.loading ? t`Loading…` : t`No app accounts connected yet.`}
          </p>
        </div>
      )}

      {catalog.error ? (
        <Notice tone="error" className="mt-2">
          {catalog.error}
        </Notice>
      ) : null}
    </div>
  );
}
