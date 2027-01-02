// @vitest-environment ctrl-dom
import { i18n } from "@lingui/core";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { CatalogBrowse } from "./use-catalog-browse";
import { useCatalogBrowse } from "./use-catalog-browse";

it("finds apps and plugins only once something is typed", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  i18n.loadAndActivate({ locale: "en", messages: {} });
  const app = {
    connectorId: "sample",
    slug: "orbit",
    name: "Orbit",
    logo: null,
    connected: false,
    noAuth: false,
  };
  const entries = ["code", "data"].map((category) => ({
    id: category,
    name: category,
    displayName: category,
    category,
    description: "",
    keywords: [],
    domains: [],
    hasConnector: true,
    skillCount: 0,
    registry: "sample",
    source: category,
    installedSource: category,
    homepage: null,
    logo: null,
  }));
  const pluginCatalog = {
    isSuccess: true,
    data: { entries, unavailableRegistries: [], skippedEntries: 0 },
  };
  let browse!: CatalogBrowse;
  function Probe() {
    browse = useCatalogBrowse({
      catalog: [app],
      catalogLoaded: true,
      loadError: null,
      pluginCatalog,
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    act(() => root.render(createElement(Probe)));
    expect(browse.catalogsReady).toBe(true);
    expect(browse.visible).toEqual([]);
    expect(browse.pluginMatches).toEqual([]);
    act(() => browse.setQuery("orbit"));
    expect(browse.strongMatches).toEqual([app]);
    expect(browse.pluginMatches).toEqual([]);
    act(() => browse.setQuery("data"));
    expect(browse.pluginMatches.map(({ name }) => name)).toEqual(["data"]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
