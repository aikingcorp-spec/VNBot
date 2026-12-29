import { useLingui } from "@lingui/react/macro";
import type { ConnectionCatalogItem, PluginMarketplaceEntry } from "@rakazo/contracts";
import {
  browsablePlugins,
  CONNECTION_CATALOG_PAGE_SIZE,
  filterConnectionCatalogItems,
  filterPlugins,
  integrationCatalogsReady,
  matchesWordPrefixes,
} from "@rakazo/core";
import { pluginCategoryLabel } from "@rakazo/i18n/plugin-catalog";
import { useMemo, useState } from "react";
import type { PluginConnections } from "./use-plugin-connections";

const NO_PLUGINS: PluginMarketplaceEntry[] = [];
export const PLUGIN_PAGE_SIZE = 24;

export type CatalogBrowse = ReturnType<typeof useCatalogBrowse>;

/**
 * The page's search and paging, and what a search picks from the app catalog and
 * the plugin marketplace.
 */
export function useCatalogBrowse({
  catalog,
  catalogLoaded,
  loadError,
  pluginCatalog,
}: {
  catalog: ConnectionCatalogItem[];
  catalogLoaded: boolean;
  loadError: string | null;
  pluginCatalog: Pick<PluginConnections["pluginCatalog"], "data" | "isSuccess">;
}) {
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(CONNECTION_CATALOG_PAGE_SIZE);
  const [pluginCount, setPluginCount] = useState(PLUGIN_PAGE_SIZE);

  const searching = query.trim().length > 0;
  const visible = useMemo(
    () => (searching ? filterConnectionCatalogItems(catalog, query) : []),
    [catalog, query, searching],
  );
  // Apps whose name starts with the query come before plugins; mid-word matches trail them.
  const strongMatches = visible.filter((item) => matchesWordPrefixes(item.name, query));
  const weakMatches = visible.filter((item) => !matchesWordPrefixes(item.name, query));
  const rendered = weakMatches.slice(0, visibleCount);

  const catalogEntries = pluginCatalog.data?.entries ?? NO_PLUGINS;
  // An empty managed catalog says nothing about plugins that are still loading or unavailable.
  const catalogsReady = integrationCatalogsReady({
    catalogLoaded,
    catalogFailed: !!loadError,
    pluginsLoaded: pluginCatalog.isSuccess,
    pluginsUnavailable: !!pluginCatalog.data?.unavailableRegistries.length,
  });
  const { plugins, pluginForApp } = useMemo(
    () => browsablePlugins(catalogEntries, catalog),
    [catalog, catalogEntries],
  );
  const { i18n } = useLingui();
  const pluginMatches = searching
    ? filterPlugins(plugins, query, null, pluginCategoryLabel, i18n.locale)
    : NO_PLUGINS;

  return {
    query,
    setQuery,
    visibleCount,
    setVisibleCount,
    pluginCount,
    setPluginCount,
    visible,
    strongMatches,
    weakMatches,
    rendered,
    catalogEntries,
    catalogsReady,
    plugins,
    pluginForApp,
    searching,
    pluginMatches,
  };
}
