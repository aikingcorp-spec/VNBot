import { Trans, useLingui } from "@lingui/react/macro";
import type {
  ConnectionCatalogItem,
  McpSourcePreset,
  PluginMarketplaceEntry,
} from "@rakazo/contracts";
import type { AppGroup } from "@rakazo/core";
import {
  addedMcpEndpoints,
  appCategory,
  appGroup,
  appMarket,
  browseMcpPresets,
  catalogItemKey,
  isAvailableChatApp,
  localTimezone,
  messagingProviderName,
  popularApps,
  presetsOutsideCatalog,
  VNBOT_HELP,
} from "@rakazo/core";
import { Button, SectionHeading, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { useIntegrationKeyMissing } from "../../components/integrations/integration-key-help";
import type { PluginSelection } from "../../components/integrations/plugin-marketplace";
import { PluginRow, pluginSelection } from "../../components/integrations/plugin-marketplace";
import { catalogDescription, isForeignProductName } from "../../lib/catalog-text";
import { useSpaceQueries } from "../../lib/query/query";
import { appPurpose } from "./app-purpose";
import { ZaloIcon } from "./enterprise/zalo-view";
import type { TileContext } from "./parts";
import { AppRow, CatalogTile, ConnectorIcon } from "./parts";
import { advancedPlugin, lockedPlugin } from "./plugin-availability";
import type { CatalogBrowse } from "./use-catalog-browse";
import type { PluginConnections } from "./use-plugin-connections";

const APPS_SHOWN = 24;
const OWN_SHOWN = 3;

/** One app on the page, from whichever catalog it comes. */
type HomeApp = {
  key: string;
  slug: string;
  name: string;
  group: AppGroup | null;
  render: (testId: boolean) => ReactNode;
};

const Grid = ({ children }: { children: ReactNode }) => (
  <div className="grid grid-cols-1 gap-1 sm:grid-cols-2 sm:gap-x-3">{children}</div>
);

/** Integrations before a search: popular apps, VNBot's own plugins, then every other app. */
export function IntegrationsHome({
  personalSetup,
  browse,
  state,
  tileContext,
  onOpenPlugin,
  onOpenLibrary,
  onOpenZalo,
  onOpenPreset,
}: {
  personalSetup: ReactNode;
  browse: CatalogBrowse;
  state: PluginConnections;
  tileContext: TileContext;
  onOpenPlugin: (selection: PluginSelection) => void;
  onOpenLibrary: () => void;
  onOpenZalo: () => void;
  onOpenPreset: (preset: McpSourcePreset) => void;
}) {
  const { t, i18n } = useLingui();
  const { catalog, catalogLoaded, pluginCatalog, pluginInstalls, sourcePresets } = state;
  const [group, setGroup] = useState<AppGroup | null>(null);
  const [shown, setShown] = useState(APPS_SHOWN);
  const queries = useSpaceQueries();
  const keyMissing = useIntegrationKeyMissing();
  const { onOpenChatApp } = tileContext;
  const messaging = useQuery({
    ...queries.messaging.status.queryOptions(),
    enabled: Boolean(onOpenChatApp),
  });
  const chatProviders = messaging.data?.providers ?? [];
  const market = useMemo(() => appMarket(i18n.locale, localTimezone()), [i18n.locale]);
  const installed = (entry: PluginMarketplaceEntry) =>
    pluginInstalls.some((row) => row.source === entry.installedSource);
  const aboutApp = (slug: string, name: string, text?: string) => {
    const purpose = appPurpose({ slug, name });
    return purpose ? i18n._(purpose) : (text ?? "");
  };
  const addedEndpoints = addedMcpEndpoints(state.sources, state.mcpServers);

  const own = browse.catalogEntries.filter(
    (entry) => entry.registry === "AIKING" && entry.official,
  );
  const ownSources = new Set(own.map((entry) => entry.installedSource));

  // An app with tools already leads to its chat from its own page.
  const chatApps: HomeApp[] = onOpenChatApp
    ? [...new Set(chatProviders)]
        .filter(
          (provider) =>
            !catalog.some((item) => item.chatApp && isAvailableChatApp(item, [provider])),
        )
        .map((provider) => {
          const name = messagingProviderName(provider);
          return {
            key: `chat:${provider}`,
            slug: name,
            name,
            group: "chat" as const,
            render: () => (
              <AppRow
                key={`chat:${provider}`}
                icon={<ConnectorIcon name={name} />}
                name={name}
                description={t`Message your bot from ${name}`}
                label={name}
                onOpen={onOpenChatApp}
              />
            ),
          };
        })
    : [];
  const managed: HomeApp[] = catalog.map((item: ConnectionCatalogItem) => ({
    key: catalogItemKey(item),
    slug: item.slug,
    name: item.name,
    group: appGroup(
      browse.pluginForApp.get(catalogItemKey(item))?.category ?? appCategory(item) ?? null,
    ),
    render: (testId) => (
      <CatalogTile
        key={catalogItemKey(item)}
        item={item}
        tileTestId={testId}
        context={tileContext}
      />
    ),
  }));
  const presets: HomeApp[] =
    state.loading || state.mcpQuery.isPending
      ? []
      : presetsOutsideCatalog(
          browseMcpPresets(sourcePresets, "", { catalogEmpty: catalogLoaded && !catalog.length }),
          catalog,
        ).map((preset) => ({
          key: `preset:${preset.id}`,
          slug: preset.id,
          name: preset.name,
          group: appGroup(appCategory({ slug: preset.id, name: preset.name })),
          render: () => (
            <PluginRow
              key={preset.id}
              name={preset.name}
              description={aboutApp(preset.id, preset.name, preset.description)}
              logo={preset.logo}
              site={preset.site}
              installed={Boolean(preset.url && addedEndpoints.has(preset.url))}
              onOpen={() => onOpenPreset(preset)}
            />
          ),
        }));
  const plugins: HomeApp[] = browse.plugins
    .filter(
      (entry) =>
        !ownSources.has(entry.installedSource) &&
        !advancedPlugin(entry) &&
        !isForeignProductName(entry.displayName),
    )
    .map((entry) => {
      const selection = pluginSelection(entry);
      return {
        key: entry.id,
        slug: entry.name,
        name: entry.displayName,
        group: appGroup(entry.category),
        render: () => (
          <PluginRow
            key={entry.id}
            name={entry.displayName}
            description={aboutApp(entry.name, entry.displayName, entry.description)}
            logo={entry.logo}
            site={selection.site}
            installed={installed(entry)}
            onOpen={() => onOpenPlugin(selection)}
          />
        ),
      };
    });
  const zalo: HomeApp = {
    key: "zalo",
    slug: "zalo",
    name: "Zalo",
    group: "chat",
    render: () => <ZaloRow key="zalo" onOpen={onOpenZalo} />,
  };
  const everything = [zalo, ...chatApps, ...managed, ...plugins, ...presets];
  const popular = popularApps(everything, market);
  // The top row has shown them already; a filter lists its whole group.
  const rest = group
    ? everything.filter((app) => app.group === group)
    : everything
        .filter((app) => !popular.includes(app))
        .sort((a, b) => Number(a.group === null) - Number(b.group === null));
  const groups: { id: AppGroup | null; label: string }[] = [
    { id: null, label: t`All` },
    { id: "chat", label: t`Messaging` },
    { id: "sell", label: t`Selling` },
    { id: "work", label: t`Work` },
    { id: "build", label: t`Coding` },
  ];
  const filled = groups.filter(
    ({ id }) => id === null || everything.some((app) => app.group === id),
  );
  const pluginsFailed =
    pluginCatalog.error || pluginCatalog.data?.unavailableRegistries.length ? (
      <div role="alert" className="flex items-center gap-3 px-2.5 text-body text-muted-foreground">
        <Trans>Some plugins could not be loaded.</Trans>
        <Button variant="outline" size="sm" onClick={() => void pluginCatalog.refetch()}>
          <Trans>Retry</Trans>
        </Button>
      </div>
    ) : null;

  return (
    <div className="space-y-8">
      {keyMissing ? <div className="px-2.5">{personalSetup}</div> : null}
      {popular.length ? (
        <section data-testid="featured-connectors">
          <SectionHeading as="h2" className="mb-2 px-2.5">
            <Trans>Popular</Trans>
          </SectionHeading>
          <Grid>{popular.map((app) => app.render(true))}</Grid>
        </section>
      ) : null}

      {own.length ? (
        <section data-testid="own-plugins">
          <div className="mb-2 flex items-center justify-between gap-3 px-2.5">
            <SectionHeading as="h2">
              <Trans>From VNBot</Trans>
            </SectionHeading>
            <Button variant="link" size="sm" className="px-0" onClick={onOpenLibrary}>
              <Trans>See all</Trans>
            </Button>
          </div>
          <div className="grid grid-cols-1 gap-2.5 px-2.5 sm:grid-cols-3">
            {own.slice(0, OWN_SHOWN).map((entry) => (
              <OwnPlugin
                key={entry.id}
                entry={entry}
                installed={installed(entry)}
                onOpen={() => onOpenPlugin(pluginSelection(entry))}
              />
            ))}
          </div>
        </section>
      ) : null}

      <section data-testid="plugin-section">
        <SectionHeading as="h2" className="mb-3 px-2.5">
          <Trans>More apps</Trans>
        </SectionHeading>
        {filled.length > 2 ? (
          <div className="mb-3 flex flex-wrap gap-2 px-2.5" data-testid="integration-categories">
            {filled.map(({ id, label }) => (
              <Button
                key={id ?? "all"}
                type="button"
                variant={group === id ? "default" : "secondary"}
                aria-pressed={group === id}
                className="rounded-full px-3.5 text-body-sm"
                onClick={() => {
                  setGroup(id);
                  setShown(APPS_SHOWN);
                }}
              >
                {label}
              </Button>
            ))}
          </div>
        ) : null}
        <Grid>{rest.slice(0, shown).map((app) => app.render(!popular.includes(app)))}</Grid>
        {pluginCatalog.isPending ? (
          <div className="grid place-items-center py-8">
            <Spinner className="size-5 text-muted-foreground" aria-label={t`Loading plugins…`} />
          </div>
        ) : null}
        {onOpenChatApp && messaging.isError ? (
          <div
            role="alert"
            className="flex items-center gap-3 px-2.5 text-body text-muted-foreground"
          >
            <Trans>Couldn't load messaging settings</Trans>
            <Button
              variant="outline"
              size="sm"
              disabled={messaging.isFetching}
              onClick={() => void messaging.refetch()}
            >
              <Trans>Retry</Trans>
            </Button>
          </div>
        ) : null}
        {pluginsFailed}
        {shown < rest.length ? (
          <div className="mt-4 flex justify-center">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setShown((count) => count + APPS_SHOWN)}
            >
              <Trans>Show more</Trans>
            </Button>
          </div>
        ) : null}
        {keyMissing ? null : <div className="mt-6 px-2.5">{personalSetup}</div>}
      </section>

      {catalogLoaded ? (
        <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
          <button
            type="button"
            className="rounded-sm text-body-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            onClick={onOpenLibrary}
          >
            <Trans>All plugins</Trans>
          </button>
          <a
            href={VNBOT_HELP.pluginSubmit}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-body-sm text-muted-foreground hover:text-foreground"
          >
            <Trans>Submit a plugin</Trans>
            <ArrowUpRight size={14} />
          </a>
        </div>
      ) : null}
    </div>
  );
}

export function ZaloRow({ onOpen }: { onOpen: () => void }) {
  const name = "Zalo";
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const added = useQuery(queries.messaging.zalo.list.queryOptions()).data?.connections.some(
    ({ status }) => status !== "setup",
  );
  return (
    <AppRow
      icon={<ZaloIcon />}
      name={name}
      description={t`Answer customers right in Zalo`}
      label={added ? t`Added: ${name}` : t`Add ${name}`}
      added={added}
      onOpen={onOpen}
    />
  );
}

/** A plugin VNBot makes itself, with what it takes to use it. */
function OwnPlugin({
  entry,
  installed,
  onOpen,
}: {
  entry: PluginMarketplaceEntry;
  installed: boolean;
  onOpen: () => void;
}) {
  const locked = lockedPlugin(entry, installed);
  return (
    <button
      type="button"
      data-testid="own-plugin"
      onClick={onOpen}
      className="flex min-w-0 flex-col gap-1 rounded-2xl border border-border bg-background p-3.5 text-start outline-none hover:border-foreground/30 focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span className="text-body-lg font-medium text-foreground">{entry.displayName}</span>
      <span className="line-clamp-2 flex-1 text-body-sm text-muted-foreground">
        {catalogDescription(entry.description)}
      </span>
      <span className="mt-1.5 text-label text-muted-foreground">
        {installed ? (
          <Trans>Added</Trans>
        ) : locked ? (
          <Trans>On VNBot Cloud</Trans>
        ) : entry.includedWithSubscription ? (
          <Trans>Included with a plan</Trans>
        ) : (
          <Trans>Free</Trans>
        )}
      </span>
    </button>
  );
}
