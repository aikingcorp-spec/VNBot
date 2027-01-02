import { Trans, useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import type {
  ConnectionCatalogItem,
  McpSourcePreset,
  PluginMarketplaceEntry,
} from "@rakazo/contracts";
import type { CatalogMcpServer } from "@rakazo/core";
import {
  addedMcpEndpoints,
  browseMcpPresets,
  CONNECTION_CATALOG_PAGE_SIZE,
  catalogItemKey,
  catalogMcpServers,
  PUBLIC_MCP_SEARCH_DEBOUNCE_MS,
  presetsOutsideCatalog,
  publicMcpCatalogQuery,
} from "@rakazo/core";
import { Button, SectionHeading, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import type { PluginSelection } from "../../components/integrations/plugin-marketplace";
import { PluginRow, pluginSelection } from "../../components/integrations/plugin-marketplace";
import { useSpaceQueries } from "../../lib/query/query";
import { useAppPurpose } from "./app-purpose";
import { ZaloRow } from "./enterprise/zalo-view";
import type { TileContext } from "./parts";
import { CatalogTile } from "./parts";
import { lockedPlugin, UnavailablePlugin } from "./plugin-availability";
import type { CatalogBrowse } from "./use-catalog-browse";
import { PLUGIN_PAGE_SIZE } from "./use-catalog-browse";
import type { PluginConnections } from "./use-plugin-connections";

/** What a search on the Integrations page finds. */
export function IntegrationSearch({
  browse,
  state,
  tileContext,
  onOpenPlugin,
  publicTerm,
  onSearchPublic,
  onOpenPreset,
  onOpenMcp,
  onOpenZalo,
}: {
  browse: CatalogBrowse;
  state: PluginConnections;
  tileContext: TileContext;
  onOpenPlugin: (selection: PluginSelection) => void;
  publicTerm: string;
  onSearchPublic: (term: string) => void;
  onOpenPreset: (preset: McpSourcePreset) => void;
  onOpenMcp: (server: CatalogMcpServer) => void;
  onOpenZalo: () => void;
}) {
  const { t } = useLingui();
  const purposeOf = useAppPurpose();
  const { catalogLoaded, catalog, pluginCatalog, pluginInstalls, sourcePresets } = state;
  const {
    query,
    setVisibleCount,
    pluginCount,
    setPluginCount,
    visible,
    strongMatches,
    weakMatches,
    rendered,
    catalogsReady,
    pluginMatches,
  } = browse;
  const search = publicMcpCatalogQuery(query, publicTerm);
  const term = search.input.query;
  const directReady = !state.loading && !state.mcpQuery.isPending;
  const browsePublic = directReady && search.eligible;
  const searchingPublic = browsePublic && search.requested;
  const queries = useSpaceQueries();
  const publicCatalog = useQuery({
    ...queries.capabilities.catalogSearch.queryOptions({ input: search.input }),
    enabled: searchingPublic,
    staleTime: 60_000,
    retry: false,
  });
  const managedNames = new Set(catalog.map(({ name }) => name.toLowerCase()));
  const presets = !directReady
    ? []
    : presetsOutsideCatalog(
        browseMcpPresets(sourcePresets, term, { catalogEmpty: catalogLoaded && !catalog.length }),
        catalog,
      );
  const remoteMatches =
    searchingPublic && publicCatalog.data
      ? catalogMcpServers(publicCatalog.data.results, {
          excludedNames: [...managedNames, ...presets.map(({ name }) => name)],
        })
      : [];
  const addedEndpoints = addedMcpEndpoints(state.sources, state.mcpServers);
  const waitingForPublic = searchingPublic && publicCatalog.isFetching;
  const zalo = query.trim().length > 1 && "zalo".startsWith(query.trim().toLowerCase());
  const noLocalMatch =
    catalogsReady && !zalo && !presets.length && visible.length === 0 && !pluginMatches.length;
  const autoSearchPublic = browsePublic && noLocalMatch && !searchingPublic;
  const publicSearchBusy = waitingForPublic || autoSearchPublic;
  useTimeout(
    () => onSearchPublic(term),
    autoSearchPublic ? PUBLIC_MCP_SEARCH_DEBOUNCE_MS : null,
    term,
  );

  const installedPlugin = (installedSource: string) =>
    pluginInstalls.find((row) => row.source === installedSource);

  const catalogTile = (item: ConnectionCatalogItem) => (
    <CatalogTile key={catalogItemKey(item)} item={item} context={tileContext} />
  );

  function renderPluginRow(entry: PluginMarketplaceEntry) {
    if (lockedPlugin(entry, Boolean(installedPlugin(entry.installedSource))))
      return <UnavailablePlugin key={entry.id} entry={entry} />;
    const selection = pluginSelection(entry);
    return (
      <PluginRow
        key={entry.id}
        name={entry.displayName}
        description={purposeOf(entry.name, entry.displayName, entry.description)}
        logo={entry.logo}
        site={selection.site}
        installed={Boolean(installedPlugin(entry.installedSource))}
        onOpen={() => onOpenPlugin(selection)}
      />
    );
  }

  function renderPluginSections() {
    if (pluginCatalog.isPending)
      return (
        <div className="grid place-items-center py-8">
          <Spinner className="size-5 text-muted-foreground" aria-label={t`Loading plugins…`} />
        </div>
      );
    const unavailable =
      pluginCatalog.error || pluginCatalog.data?.unavailableRegistries.length ? (
        <div
          role="alert"
          className="mt-6 flex items-center gap-3 text-body text-muted-foreground first:mt-0"
        >
          <Trans>Some plugins could not be loaded.</Trans>
          <Button variant="outline" size="sm" onClick={() => void pluginCatalog.refetch()}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      ) : null;
    return (
      <>
        {unavailable}
        {renderPluginResults()}
      </>
    );
  }

  function renderPluginResults() {
    return pluginMatches.length ? (
      <section data-testid="plugin-results" className="mt-2 first:mt-0">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {pluginMatches.slice(0, pluginCount).map(renderPluginRow)}
        </div>
        {pluginCount < pluginMatches.length ? (
          <div className="mt-4 flex justify-center">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setPluginCount((count) => count + PLUGIN_PAGE_SIZE)}
            >
              <Trans>Show more</Trans>
            </Button>
          </div>
        ) : null}
      </section>
    ) : null;
  }

  return (
    <div>
      {zalo ? (
        <div className="mb-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <ZaloRow onOpen={onOpenZalo} />
        </div>
      ) : null}
      {presets.length ? (
        <div className="mb-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {presets.map((preset) => (
            <PluginRow
              key={preset.id}
              name={preset.name}
              description={purposeOf(preset.id, preset.name, preset.description)}
              logo={preset.logo}
              site={preset.site}
              installed={Boolean(preset.url && addedEndpoints.has(preset.url))}
              onOpen={() => onOpenPreset(preset)}
            />
          ))}
        </div>
      ) : null}
      {searchingPublic && publicCatalog.isError && !waitingForPublic ? (
        <p role="status" className="pt-6 text-center text-body text-muted-foreground">
          <Trans>Could not load MCP servers.</Trans>
        </p>
      ) : null}
      {noLocalMatch &&
      !publicSearchBusy &&
      !(searchingPublic && publicCatalog.isError) &&
      !remoteMatches.length ? (
        <p className="pt-6 text-center text-body text-muted-foreground/80" role="status">
          {browsePublic && !searchingPublic ? (
            <Trans>No matches in your current catalogs.</Trans>
          ) : (
            <Trans>No apps match your search.</Trans>
          )}
        </p>
      ) : null}
      {strongMatches.length > 0 ? (
        <div className="mb-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {strongMatches.map((item) => catalogTile(item))}
        </div>
      ) : null}
      {renderPluginSections()}
      {rendered.length > 0 ? (
        <div className="mt-2 grid grid-cols-1 gap-2 first:mt-0 sm:grid-cols-2">
          {rendered.map((item) => catalogTile(item))}
        </div>
      ) : null}
      {rendered.length < weakMatches.length ? (
        <div className="mt-4 flex justify-center">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setVisibleCount((count) => count + CONNECTION_CATALOG_PAGE_SIZE)}
          >
            <Trans>Show more</Trans>
          </Button>
        </div>
      ) : null}

      {remoteMatches.length ? (
        <section data-testid="public-mcp-results" className="mt-8 first:mt-0">
          <SectionHeading as="h2" className="mb-2 px-2.5">
            <Trans>Public MCP directory</Trans>
          </SectionHeading>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {remoteMatches.map((server) => {
              const host = new URL(server.source).host;
              return (
                <PluginRow
                  key={server.source}
                  name={server.name}
                  description={host === server.name ? "" : host}
                  site={server.source}
                  installed={addedEndpoints.has(server.source)}
                  onOpen={() => onOpenMcp(server)}
                />
              );
            })}
          </div>
        </section>
      ) : null}
      {browsePublic && (!searchingPublic || publicCatalog.isError || publicSearchBusy) ? (
        <div className="mt-4 flex justify-center first:mt-0">
          <Button
            variant="outline"
            size="sm"
            disabled={publicSearchBusy}
            onClick={() => {
              if (searchingPublic) void publicCatalog.refetch();
              else onSearchPublic(term);
            }}
          >
            {publicSearchBusy ? (
              <Trans>Searching…</Trans>
            ) : (
              <Trans>Search public MCP directory for “{term}”</Trans>
            )}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
