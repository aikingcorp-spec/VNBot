import { Plural, Trans, useLingui } from "@lingui/react/macro";
import type {
  CapabilityInstall,
  ConnectionCatalogItem,
  IntegrationCatalogResult,
  IntegrationCatalogSurface,
  McpSourcePreset,
} from "@rakazo/contracts";
import { mcpServerConnection } from "@rakazo/contracts";
import type { CatalogMcpServer, connectedAppMarks } from "@rakazo/core";
import {
  addedMcpEndpoints,
  CONNECTION_CATALOG_PAGE_SIZE,
  catalogItemKey,
  connectionSharingOrganization,
  installedPluginParts,
  installedPluginSelection,
  managedAppFor,
  organizationOfSpace,
  presetsOutsideCatalog,
} from "@rakazo/core";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Input,
  Spinner,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { IntegrationSetup } from "../../components/integrations/IntegrationSetup";
import { PersonalComposio } from "../../components/integrations/personal-composio";
import type {
  ManagedAppLink,
  PluginSelection,
} from "../../components/integrations/plugin-marketplace";
import { pluginSelection, serviceIconFor } from "../../components/integrations/plugin-marketplace";
import { reachesOtherSpaces, useOwnSpaces } from "../../components/integrations/space-availability";
import { useSpaceQueries } from "../../lib/query/query";
import { useBoundSpaceId, useSpaceRpc } from "../../lib/query/space-rpc";
import { errorText } from "../../lib/query/user-error";
import { useOrganizations } from "../../lib/spaces/organizations";
import type { McpServerSeed } from "../integrations/McpServerForm";
import { AddMenu } from "./add-menu";
import { ConnectorDetail } from "./connector-detail";
import { DomainSearch, useDomainSearch } from "./domain-search";
import { ZaloView } from "./enterprise/zalo-view";
import { GithubImport } from "./github-import";
import { IntegrationSearch } from "./integration-search";
import { IntegrationsHome } from "./integrations-home";
import { ManageView } from "./manage-view";
import type { TileContext } from "./parts";
import { ViewTitle } from "./parts";
import { PluginLibrary, SettingsPluginDetail } from "./plugin-library";
import type { SourceKind } from "./source-form";
import { SourceFormView, useSourceForm } from "./source-form";
import { PLUGIN_PAGE_SIZE, useCatalogBrowse } from "./use-catalog-browse";
import { usePluginConnections } from "./use-plugin-connections";

type OverlayView =
  | "browse"
  | "plugins"
  | "manage"
  | "github"
  | "source"
  | "browseMcp"
  | "domain"
  | "zalo";

export function PluginsOverlay({
  onConnectedAppsChange,
  onClose,
  onOpenMcp,
  renderMcpForm,
  onOpenMessaging,
  onOpenRemote,
  onOpenCustomers,
  activeBotId,
  startOn = "browse",
}: {
  startOn?: "browse" | "zalo";
  onConnectedAppsChange?: (apps: ReturnType<typeof connectedAppMarks>) => void;
  onClose: () => void;
  onOpenMcp?: () => void;
  renderMcpForm?: (draft: McpServerSeed, onBack: () => void) => React.ReactNode;
  onOpenMessaging?: () => void;
  onOpenRemote?: () => void;
  onOpenCustomers?: () => void;
  activeBotId?: string;
}) {
  const { t } = useLingui();
  const [addingMcp, setAddingMcp] = useState<McpServerSeed>();
  const [confirmingSource, setConfirmingSource] = useState<string | null>(null);
  const client = useSpaceRpc();
  const boundSpaceId = useBoundSpaceId();
  const queries = useSpaceQueries();
  const { organizations, activeOrganizationId } = useOrganizations();
  const me = useQuery({
    ...queries.me.queryOptions(),
    enabled: boundSpaceId === null,
  }).data;
  const organization =
    boundSpaceId === undefined
      ? organizations.find(({ id }) => id === activeOrganizationId)
      : organizationOfSpace(organizations, boundSpaceId ?? me?.spaceId);
  const organizationName = connectionSharingOrganization(organization);
  const spaceCount = useOwnSpaces().length;
  const [sourceError, setSourceError] = useState<string | null>(null);
  const sourceAction = useRef(0);
  const [view, setView] = useState<OverlayView>(startOn);
  const [publicTerm, setPublicTerm] = useState("");
  // Where a source form returns: the domain search that prefilled it, or browse.
  const [sourceBack, setSourceBack] = useState<OverlayView>("browse");
  const [plugin, setPlugin] = useState<PluginSelection | null>(null);
  const [gitSource, setGitSource] = useState("");
  const [detailKey, setDetailKey] = useState<{
    connectorId: string;
    slug: string;
  } | null>(null);
  const state = usePluginConnections({
    activeBotId,
    detailKey,
    closeDetail,
    onConnectedAppsChange,
  });
  const {
    mcpServers,
    sourcePresets,
    integrations,
    catalogLoaded,
    loading,
    catalog,
    sources,
    pluginInstalls,
    assigned,
    catalogFeedEnabled,
    loadError,
    updateIntegrations,
    refresh,
    pending,
    setPending,
    catalogError,
    setCatalogError,
    itemConnected,
    connect,
  } = state;
  const browse = useCatalogBrowse({
    catalog,
    catalogLoaded,
    loadError,
    pluginCatalog: state.pluginCatalog,
  });
  const {
    query,
    setQuery,
    setVisibleCount,
    setPluginCount,
    catalogEntries,
    pluginForApp,
    searching,
  } = browse;
  const sourceForm = useSourceForm();
  const domainSearch = useDomainSearch();

  const detailItem = useMemo(() => {
    if (!detailKey) return null;
    return (
      catalog.find(
        (entry) => entry.connectorId === detailKey.connectorId && entry.slug === detailKey.slug,
      ) ?? null
    );
  }, [catalog, detailKey]);

  const pluginServers = (install: CapabilityInstall | undefined) =>
    install ? mcpServers.filter((server) => server.installId === install.id) : [];
  const standaloneServers = mcpServers.filter((server) => !server.installId);
  const connectedItems = catalog.filter((item) => itemConnected(item));
  // Skills live in their own dialog, so only installs with a connector count as apps here.
  const connectorInstalls = pluginInstalls.filter((install) =>
    installedPluginParts(install.config).includes("connector"),
  );
  const appCount =
    connectedItems.length + standaloneServers.length + sources.length + connectorInstalls.length;
  const readyInstalls = connectorInstalls.filter((install) => {
    const servers = pluginServers(install);
    return (
      servers.length > 0 && servers.every((server) => mcpServerConnection(server) === "connected")
    );
  });
  const connectedCount =
    connectedItems.length +
    standaloneServers.filter((server) => mcpServerConnection(server) === "connected").length +
    sources.length +
    readyInstalls.length;
  const connectedMarks = [
    ...connectedItems.map((item) => ({
      key: catalogItemKey(item),
      name: item.name,
      logo: item.logo,
    })),
    ...readyInstalls.map((install) => {
      const entry = catalogEntries.find((row) => row.installedSource === install.source);
      return { key: install.id, name: entry?.displayName ?? install.name, logo: entry?.logo };
    }),
  ].slice(0, 4);

  const browsing = !plugin && !detailItem && view === "browse";

  function openPlugin(selection: PluginSelection) {
    setCatalogError(null);
    setPlugin(selection);
  }

  /** A managed app whose brand also has a plugin opens one page with its skills. */
  function openApp(item: ConnectionCatalogItem) {
    const entry = pluginForApp.get(catalogItemKey(item));
    // If the plugin's own connector is installed, PluginDetail hides the managed app's Manage link.
    const hasPluginConnector =
      entry && connectorInstalls.some((install) => install.source === entry.installedSource);
    // A plugin that cannot run here must not stand in the way of the app itself.
    if (entry && entry.supportedHere !== false && !hasPluginConnector)
      openPlugin(pluginSelection(entry));
    else openDetail(item);
  }

  const appForPlugin = (selection: PluginSelection) => {
    const entry = catalogEntries.find((row) => row.installedSource === selection.installedSource);
    return entry ? managedAppFor(entry, catalog) : undefined;
  };

  function installedSelection(install: CapabilityInstall): PluginSelection {
    return installedPluginSelection(install, catalogEntries);
  }

  function managedLink(selection: PluginSelection): ManagedAppLink | undefined {
    const item = appForPlugin(selection);
    if (!item) return undefined;
    return {
      name: item.name,
      logo: item.logo,
      connected: itemConnected(item),
      connecting: pending === catalogItemKey(item),
      onConnect: () => {
        if (organizationName) {
          setPlugin(null);
          openDetail(item);
        } else connect(item);
      },
      onManage: () => {
        setPlugin(null);
        openDetail(item);
      },
    };
  }

  function openDetail(item: ConnectionCatalogItem) {
    setCatalogError(null);
    setDetailKey({ connectorId: item.connectorId, slug: item.slug });
  }

  function closeDetail(item?: ConnectionCatalogItem) {
    setDetailKey((open) =>
      !item || (open?.connectorId === item.connectorId && open.slug === item.slug) ? null : open,
    );
  }

  const tileContext: TileContext = {
    connections: state,
    pluginForApp,
    onOpenApp: openApp,
    onOpenChatApp: onOpenMessaging,
  };

  function beginSource(kind: SourceKind, preset: McpSourcePreset | null = null) {
    if (preset?.url && addedMcpEndpoints(sources, mcpServers).has(preset.url)) {
      openAddView("manage");
      return;
    }
    if (preset?.signIn) {
      setAddingMcp({ preset });
      return;
    }
    setPlugin(null);
    setDetailKey(null);
    setSourceBack("browse");
    setView("source");
    sourceForm.start(kind, preset);
    setSourceError(null);
    sourceAction.current += 1;
    if (pending === "install-source") setPending(null);
  }

  function openCatalogServer(server: CatalogMcpServer) {
    if (addedMcpEndpoints(sources, mcpServers).has(server.source)) openAddView("manage");
    else setAddingMcp({ catalog: server });
  }

  function beginCatalogSurface(
    result: IntegrationCatalogResult,
    surface: IntegrationCatalogSurface,
  ) {
    if (!surface.source || (surface.kind !== "mcp" && surface.kind !== "openapi")) return;
    if (surface.kind === "mcp") {
      openCatalogServer({ name: result.name, source: surface.source, auth: surface.auth });
      return;
    }
    setSourceBack("domain");
    setView("source");
    sourceForm.startFromCatalog(result.name, surface.source, surface.auth);
    setSourceError(null);
    sourceAction.current += 1;
    if (pending === "install-source") setPending(null);
  }

  async function installSource() {
    const { sourceKind, sourcePreset, sourceName, sourceUrl, credential, authType, authName } =
      sourceForm;
    if (!sourceKind) return;
    const name =
      sourceName.trim() ||
      (sourcePreset?.name ?? (sourceKind === "graphql" ? "GraphQL" : "Custom connector"));
    setSourceError(null);
    sourceAction.current += 1;
    setPending("install-source");
    const action = sourceAction.current;
    try {
      const auth =
        authType === "header"
          ? { type: "header" as const, name: authName.trim() }
          : { type: authType === "bearer" ? ("bearer" as const) : ("none" as const) };
      await client.capabilities.install({
        kind: sourceKind,
        name,
        source: sourceUrl.trim(),
        credential: credential.trim() || undefined,
        config: sourcePreset
          ? { preset: sourcePreset.id }
          : sourceKind === "api"
            ? { openApi: true, auth }
            : sourceKind === "graphql"
              ? { auth }
              : { preset: "custom", auth },
      });
      sourceForm.setCredential("");
      sourceForm.setSourceKind(null);
      setView("manage");
      await refresh();
    } catch (err) {
      if (action === sourceAction.current)
        setSourceError(errorText(err, t`Could not install connector`));
    } finally {
      if (action === sourceAction.current) setPending(null);
    }
  }

  async function removeSource(install: CapabilityInstall) {
    if (reachesOtherSpaces(install.availability, spaceCount) && confirmingSource !== install.id) {
      setConfirmingSource(install.id);
      return;
    }
    setConfirmingSource(null);
    setPending(install.id);
    setSourceError(null);
    sourceAction.current += 1;
    try {
      await client.capabilities.remove({ id: install.id });
      await updateIntegrations((current) => ({
        ...current,
        sources: current.sources.filter((source) => source.id !== install.id),
      }));
    } catch (err) {
      setSourceError(errorText(err, t`Could not remove connector`));
    } finally {
      setPending(null);
    }
  }

  function openAddView(next: OverlayView) {
    setPlugin(null);
    setDetailKey(null);
    setSourceError(null);
    sourceAction.current += 1;
    if (pending === "install-source") setPending(null);
    setView(next);
  }

  function leaveSource() {
    sourceForm.close();
    setSourceError(null);
    sourceAction.current += 1;
    if (pending === "install-source") setPending(null);
    setView(sourceBack);
  }

  if (addingMcp && renderMcpForm) return renderMcpForm(addingMcp, () => setAddingMcp(undefined));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent showCloseButton={false} size="2xl" className="bg-card">
        <DialogHeader className="flex-row items-center gap-1 px-5 pt-6 sm:gap-2 sm:px-8 sm:pt-7">
          <DialogTitle
            data-onboarding-target="app"
            className="mr-auto truncate text-heading2 text-foreground"
          >
            <Trans>Integrations</Trans>
          </DialogTitle>
          {browsing || view === "manage" ? (
            <div className="flex items-center gap-1 sm:gap-2">
              {browsing && appCount > 0 ? (
                <Button
                  variant="ghost"
                  size="lg"
                  className="-my-1 gap-2.5 px-2.5 text-body text-muted-foreground"
                  onClick={() => setView("manage")}
                >
                  <span aria-hidden className="hidden -space-x-1.5 sm:flex">
                    {connectedMarks.map((mark) => {
                      const ServiceIcon = serviceIconFor(mark.name);
                      return (
                        <span key={mark.key} className="rounded-[9px] ring-2 ring-card">
                          {mark.logo ? (
                            <img
                              src={mark.logo}
                              alt=""
                              className="h-6 w-6 rounded-lg bg-favicon-plate object-contain p-0.5"
                            />
                          ) : (
                            <span className="grid h-6 w-6 place-items-center rounded-lg border border-border/60 bg-favicon-plate text-caption font-semibold text-foreground">
                              {ServiceIcon ? (
                                <ServiceIcon aria-hidden="true" className="size-3.5" />
                              ) : (
                                Array.from(mark.name)[0]?.toUpperCase()
                              )}
                            </span>
                          )}
                        </span>
                      );
                    })}
                  </span>
                  <Plural value={connectedCount} one="# connected" other="# connected" />
                  <ChevronRight />
                </Button>
              ) : null}
              <AddMenu
                presets={presetsOutsideCatalog(sourcePresets, catalog)}
                onGithub={() => openAddView("github")}
                onSource={beginSource}
                onBrowseMcp={() => openAddView("browseMcp")}
                onDomainSearch={catalogFeedEnabled ? () => openAddView("domain") : undefined}
                onAddMcp={() => setAddingMcp({})}
                onOpenMcp={onOpenMcp}
              />
            </div>
          ) : null}
          <DialogClose
            render={<Button variant="ghost" size="icon-sm" aria-label={t`Close integrations`} />}
          >
            <X />
          </DialogClose>
        </DialogHeader>

        {browsing ? (
          <div className="px-5 pt-4 sm:px-8">
            <Input
              disabled={loading}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setVisibleCount(CONNECTION_CATALOG_PAGE_SIZE);
                setPluginCount(PLUGIN_PAGE_SIZE);
              }}
              aria-label={t`Search apps`}
              placeholder={t`Search apps`}
              size="xl"
            />
          </div>
        ) : null}

        {loading ? (
          <div className="grid flex-1 place-items-center" aria-busy="true">
            <Spinner
              className="size-5 text-muted-foreground"
              aria-label={t`Loading integrations…`}
            />
          </div>
        ) : null}

        <div
          id="integration-list"
          hidden={loading}
          className="rk-scroll flex-1 overflow-y-auto px-3 py-6 sm:px-6"
        >
          {catalogError || loadError ? (
            <div className="mb-4 flex items-center gap-3">
              <p className="text-body text-destructive">{catalogError ?? loadError}</p>
              {!catalogLoaded || (loadError && !catalogError) ? (
                <Button variant="outline" size="sm" onClick={() => void integrations.refetch()}>
                  <Trans>Retry</Trans>
                </Button>
              ) : null}
            </div>
          ) : null}

          {plugin ? (
            <SettingsPluginDetail
              key={plugin.installId ?? plugin.installedSource}
              selection={plugin}
              entry={catalogEntries.find(
                (entry) => entry.installedSource === plugin.installedSource,
              )}
              installs={pluginInstalls}
              servers={mcpServers}
              assigned={assigned}
              activeBotId={activeBotId}
              managed={managedLink(plugin)}
              onBack={() => setPlugin(null)}
              onChanged={refresh}
            />
          ) : view === "plugins" ? (
            <PluginLibrary
              entries={catalogEntries}
              installs={pluginInstalls}
              loading={state.pluginCatalog.isPending}
              unavailable={Boolean(
                state.pluginCatalog.error || state.pluginCatalog.data?.unavailableRegistries.length,
              )}
              onBack={() => setView("browse")}
              onOpen={openPlugin}
            />
          ) : detailItem ? (
            <ConnectorDetail
              key={catalogItemKey(detailItem)}
              item={detailItem}
              organizationName={organizationName}
              state={state}
              onBack={() => closeDetail()}
              onOpenChatApp={onOpenMessaging}
            />
          ) : view === "zalo" ? (
            <ZaloView
              onBack={() => setView("browse")}
              onOpenCustomers={onOpenCustomers}
              onOpenRemote={onOpenRemote}
            />
          ) : view === "manage" ? (
            <ManageView
              state={state}
              tileContext={tileContext}
              connectedItems={connectedItems}
              connectorInstalls={connectorInstalls}
              standaloneServers={standaloneServers}
              appCount={appCount}
              sourceError={sourceError}
              confirmingSource={confirmingSource}
              onRemoveSource={(install) => void removeSource(install)}
              onOpenMcp={onOpenMcp}
              installedSelection={installedSelection}
              pluginServers={pluginServers}
              onOpenPlugin={openPlugin}
              onBack={() => setView("browse")}
            />
          ) : view === "github" ? (
            <GithubImport
              value={gitSource}
              onChange={setGitSource}
              onBack={() => setView("browse")}
              onPreview={openPlugin}
            />
          ) : view === "source" ? (
            <SourceFormView
              form={sourceForm}
              installing={pending === "install-source"}
              sourceError={sourceError}
              onBack={leaveSource}
              onSubmit={() => void installSource()}
            />
          ) : view === "domain" ? (
            <DomainSearch
              state={domainSearch}
              onBack={() => setView("browse")}
              onPick={beginCatalogSurface}
            />
          ) : view === "browseMcp" ? (
            <div className="space-y-6">
              <ViewTitle
                title={<Trans>Browse MCP servers</Trans>}
                onBack={() => setView("browse")}
              />
              <IntegrationSetup
                onPick={openCatalogServer}
                onEndpoint={(endpoint) => setAddingMcp({ endpoint })}
                onDone={() => {
                  setView("manage");
                  void refresh().catch((err: unknown) =>
                    setCatalogError(errorText(err, t`Could not load integrations`)),
                  );
                }}
              />
            </div>
          ) : searching ? (
            <IntegrationSearch
              onOpenZalo={() => setView("zalo")}
              browse={browse}
              state={state}
              tileContext={tileContext}
              onOpenPlugin={openPlugin}
              publicTerm={publicTerm}
              onSearchPublic={setPublicTerm}
              onOpenPreset={(preset) => beginSource(preset.kind ?? "mcp", preset)}
              onOpenMcp={openCatalogServer}
            />
          ) : (
            <IntegrationsHome
              personalSetup={<PersonalComposio onSaved={state.refresh} />}
              browse={browse}
              state={state}
              tileContext={tileContext}
              onOpenPlugin={openPlugin}
              onOpenLibrary={() => setView("plugins")}
              onOpenZalo={() => setView("zalo")}
              onOpenPreset={(preset) => beginSource(preset.kind ?? "mcp", preset)}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
