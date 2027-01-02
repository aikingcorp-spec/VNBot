import { createHash } from "node:crypto";
import { ORPCError } from "@orpc/server";
import {
  applyMcpSourcePreset,
  createPluginMarketplace,
  installsInPart,
  isTransientFetchError,
  notifyMcpDismissals,
  paidServicesProviderId,
  pluginPreviewDto,
  pluginSourceErrorMessage,
  prepareApiInstall,
  prepareGraphqlInstall,
  previewPluginInstall,
  verifyMcpInstall,
} from "@rakazo/adapters";
import type { Actor, PluginRuntime, PluginRuntimePolicy } from "@rakazo/contracts";
import {
  ConnectionSetupError,
  PLUGIN_LOCAL_NOTICE,
  PluginRuntimeSchema,
  spaceToolKey,
} from "@rakazo/contracts";
import {
  ClientError,
  CURATED_SKILL_PACKS,
  comparePlugins,
  containsSecret,
  filterCatalogResultsForOrigin,
  mapConcurrent,
  matchesPluginQuery,
  mcpSourcePresetsFor,
} from "@rakazo/core";
import type { Prisma } from "@rakazo/db";
import {
  AVAILABILITY_SELECT,
  allowConnectedTool,
  assertPersonalToolAllowed,
  assertToolAllowed,
  itemSecretIn,
  managedOrganizationId,
  OrganizationAdminRequiredError,
  personalOrOrganizationItemIn,
  spaceAvailability,
  withMcpApprovalTransaction,
} from "@rakazo/db";
import { requireAdmin } from "../auth/admins.js";
import { pluginEnvironment } from "../env.js";
import {
  PUBLIC_INTEGRATION_CATALOG_URL,
  searchIntegrationCatalog,
} from "../integrations/integration-catalog.js";
import type { DeviceFlowPreset } from "../integrations/mcp-device-flow.js";
import { beginMcpDeviceFlow, pollMcpDeviceFlow } from "../integrations/mcp-device-flow.js";
import { assertMcpRemoteEndpoint, mayUsePrivateEndpoint } from "../integrations/mcp-servers.js";
import type { PluginInstallDeps } from "../integrations/plugin-installs.js";
import {
  checkPluginUpdates,
  describePlugin,
  installConfig,
  installPlugin,
  lockPluginInstalls,
  rethrowUnlessPluginSourceFailed,
  setPluginParts,
  updatePlugin,
} from "../integrations/plugin-installs.js";
import {
  approvedPluginEntries,
  countPluginSubmissions,
  listPluginSubmissions,
  reviewPluginSubmission,
} from "../integrations/plugin-submissions.js";
import { searchSkillDirectory } from "../integrations/skill-directory.js";
import {
  signalOrganizationCapabilities,
  signalPersonalCapabilities,
} from "../spaces/organization-capabilities.js";
import type { RouterContext } from "./context.js";

export function capabilitiesRoutes(ctx: RouterContext) {
  const { deps, mcpOAuth, removeMcpServersInTransaction, authed } = ctx;
  const inspectOAuth = (endpoint: string, signal?: AbortSignal) =>
    mcpOAuth.inspectOAuthRequirements(endpoint, signal);
  const onOrganizationChange = (id: string) =>
    signalOrganizationCapabilities(deps.prisma, deps.events, id);
  const plugins = pluginEnvironment();
  const pluginMarketplace =
    deps.pluginMarketplace ??
    createPluginMarketplace(deps.pluginMarketplaceRead, plugins.registryUrl);
  const runtime: PluginRuntime =
    deps.billing || deps.issueRemoteEnter || deps.remoteAccess || plugins.hostedDeployment
      ? "cloud"
      : deps.env?.desktopHostChoiceEnabled
        ? "desktop"
        : "self-host";
  const privateEndpoints = runtime !== "cloud" && mayUsePrivateEndpoint(deps);
  const localAddons = privateEndpoints && plugins.allowLocalAddons;
  function runtimeStatus(policy: PluginRuntimePolicy) {
    const local = policy.experimental || policy.localOnly;
    return {
      runtimeNotice: local ? PLUGIN_LOCAL_NOTICE : undefined,
      supportedHere:
        (!local || localAddons) && (!policy.runtimes || policy.runtimes.includes(runtime)),
    };
  }
  const pluginDeps: PluginInstallDeps = {
    prisma: deps.prisma,
    secrets: deps.secrets,
    fetcher: deps.pluginRepoFetcher,
    onOrganizationChange,
    inspectOAuth,
    assertEndpoint: (endpoint) => {
      if (new URL(endpoint).protocol === "http:" && !localAddons)
        throw new ClientError("FORBIDDEN", PLUGIN_LOCAL_NOTICE);
      return assertMcpRemoteEndpoint(endpoint, {
        ...deps,
        env: { ...deps.env, mcpAllowPrivateEndpoint: privateEndpoints },
      });
    },
    previewPolicy: async (plugin, saved) => {
      const { installedSource } = describePlugin(plugin);
      const lookup = await pluginMarketplace.externalEntryStatus(installedSource);
      if (lookup.status === "unavailable" && runtime === "cloud")
        throw new ClientError(
          "FORBIDDEN",
          "Không thể xác minh chính sách cài đặt từ AIKING Plugin Registry lúc này.",
        );
      // On desktop and self-host, repository manifests and saved policy still apply during a catalog outage.
      const entry = lookup.status === "ok" ? lookup.entry : undefined;
      const runtimePolicies = [plugin.runtimes, entry?.runtimes, saved?.runtimes];
      const policy = {
        experimental:
          plugin.experimental || entry?.experimental || saved?.experimental || undefined,
        localOnly: plugin.localOnly || entry?.localOnly || saved?.localOnly || undefined,
        runtimes: runtimePolicies.some(Boolean)
          ? PluginRuntimeSchema.options.filter((value) =>
              runtimePolicies.every((allowed) => !allowed || allowed.includes(value)),
            )
          : undefined,
      };
      const { runtimeNotice, supportedHere } = runtimeStatus(policy);
      if (!supportedHere)
        throw new ClientError(
          "FORBIDDEN",
          runtimeNotice ?? "Plugin is unavailable on this deployment",
        );
      return { ...policy, runtimeNotice, ...(entry ? { registry: entry.registry } : {}) };
    },
  };
  /** Removes an install and, for a plugin, the servers, secrets and skills it added. */
  const removeInstall = async (actor: Actor, id: string) => {
    const removed = await withMcpApprovalTransaction(deps.prisma, async (tx) => {
      let notify: Awaited<ReturnType<typeof removeMcpServersInTransaction>> = [];
      // Parts changes hold this lock while adding children; reading them without it could
      // miss a connector committed meanwhile and leave its secret behind.
      const managedId = await managedOrganizationId(tx, actor);
      await lockPluginInstalls(tx, actor);
      if (managedId) await lockPluginInstalls(tx, actor, managedId);
      const existing = await tx.capabilityInstall.findFirst({
        // A bot's official package belongs to the bot, not to the installs a person manages.
        where: { id, botId: null, ...personalOrOrganizationItemIn(actor) },
      });
      if (!existing) return;
      if (existing.organizationId && existing.organizationId !== managedId) {
        throw new OrganizationAdminRequiredError();
      }
      if (existing.kind === "plugin") {
        const servers = await tx.mcpServer.findMany({
          where: { installId: existing.id },
          select: { id: true, secretId: true, organizationId: true },
        });
        notify = await removeMcpServersInTransaction(tx, actor, servers);
        await tx.agentSkill.deleteMany({ where: { installId: existing.id } });
      }
      await tx.capabilityInstall.delete({ where: { id: existing.id } });
      if (existing.secretId) {
        const shared = await tx.capabilityInstall.count({
          where: { secretId: existing.secretId },
        });
        if (shared === 0) {
          await tx.secret.deleteMany({
            where: { id: existing.secretId, ...itemSecretIn(actor) },
          });
        }
      }
      return { organizationId: existing.organizationId, notify };
    });
    if (!removed) return;
    if (removed.organizationId) await onOrganizationChange(removed.organizationId);
    else signalPersonalCapabilities(deps.events, actor.userId);
    await notifyMcpDismissals(deps.events, removed.notify);
  };
  const availableSourcePresets = async () => {
    const configured = (await deps.integrationSettings?.configuredIds()) ?? [];
    const paidProvider = paidServicesProviderId();
    return mcpSourcePresetsFor(
      deps.env.webOrigin,
      paidProvider ? [...configured, paidProvider] : configured,
    );
  };

  const persistCapabilityInstall = async (
    actor: Actor,
    params: {
      kind: "skill" | "mcp" | "api" | "graphql";
      name: string;
      source: string;
      config: Record<string, unknown>;
      credential?: string;
      operationId: string;
      signal?: AbortSignal;
    },
  ) => {
    const stored = params.credential
      ? await deps.secrets.put(params.credential, {
          operationId: params.operationId,
          traceId: params.operationId,
          spaceId: actor.spaceId,
          userId: actor.userId,
          signal: params.signal ?? new AbortController().signal,
        })
      : undefined;
    const digest = `sha256:${createHash("sha256")
      .update(JSON.stringify({ kind: params.kind, source: params.source, config: params.config }))
      .digest("hex")}`;
    const row = await deps.prisma.$transaction(async (tx) => {
      if (stored) {
        // A source the user adds reaches all their spaces, so its secret is the account's.
        await tx.secret.create({
          data: {
            id: stored.id,
            spaceId: null,
            userId: actor.userId,
            kind: "connector",
            ciphertext: stored.ciphertext,
          },
        });
      }
      if (params.kind !== "skill") await assertPersonalToolAllowed(tx, actor.spaceId, params.kind);
      const install = await tx.capabilityInstall.create({
        data: {
          spaceId: actor.spaceId,
          userId: actor.userId,
          allSpaces: true,
          kind: params.kind,
          name: params.name.trim(),
          source: params.source,
          secretId: stored?.id,
          config: params.config as Prisma.InputJsonValue,
          digest,
          version: "1.0.0",
        },
      });
      if (params.kind !== "skill")
        await allowConnectedTool(tx, actor, [spaceToolKey("capability", install.id)]);
      return install;
    });
    signalPersonalCapabilities(deps.events, actor.userId);
    return {
      id: row.id,
      kind: row.kind as "skill" | "plugin" | "mcp" | "api" | "connection",
      name: row.name,
      source: row.source,
      version: row.version,
      digest: row.digest,
      secretConfigured: Boolean(row.secretId),
      config: installConfig(row),
      availability: spaceAvailability(row),
      createdAt: row.createdAt.toISOString(),
    };
  };
  return {
    marketplace: {
      catalog: authed.marketplace.catalog.handler(async ({ input }) => {
        const [catalog, approved] = await Promise.all([
          pluginMarketplace.catalog(input.query),
          approvedPluginEntries(deps.prisma),
        ]);
        // A plugin also listed by another registry shows once, as the version we reviewed.
        const official = catalog.entries.filter((entry) => entry.registry === "AIKING");
        const externalSources = new Set(official.map((entry) => entry.installedSource));
        const reviewed = new Set([...approved, ...official].map((entry) => entry.installedSource));
        const curated = CURATED_SKILL_PACKS.filter(
          (entry) =>
            !reviewed.has(entry.installedSource) && !pluginMarketplace.isUnreadable(entry.source),
        );
        for (const entry of curated) reviewed.add(entry.installedSource);
        return {
          ...catalog,
          entries: [
            ...official.map((entry) => ({ ...entry, ...runtimeStatus(entry) })),
            ...approved.filter(
              (entry) =>
                !externalSources.has(entry.installedSource) &&
                matchesPluginQuery(entry, input.query),
            ),

            ...curated.filter((entry) => matchesPluginQuery(entry, input.query)),
            ...catalog.entries.filter((entry) => !reviewed.has(entry.installedSource)),
          ].sort(comparePlugins),
        };
      }),
      skillDirectorySearch: authed.marketplace.skillDirectorySearch.handler(
        async ({ context, input }) => ({
          results: await searchSkillDirectory({
            query: input.query,
            signal: context.signal ?? new AbortController().signal,
            fetch: deps.remoteConnectors?.fetch,
          }),
        }),
      ),
      submissions: authed.marketplace.submissions.handler(async ({ context, input }) => {
        await requireAdmin(deps, context.actor.userId);
        return listPluginSubmissions(deps.prisma, input.status);
      }),
      submissionCounts: authed.marketplace.submissionCounts.handler(async ({ context }) => {
        await requireAdmin(deps, context.actor.userId);
        return countPluginSubmissions(deps.prisma);
      }),
      review: authed.marketplace.review.handler(async ({ context, input }) => {
        await requireAdmin(deps, context.actor.userId);
        return reviewPluginSubmission(deps, input, context.signal);
      }),
    },
    capabilities: {
      list: authed.capabilities.list.handler(async ({ context }) => {
        const managedId = await managedOrganizationId(deps.prisma, context.actor);
        const rows = await deps.prisma.capabilityInstall.findMany({
          // A bot's official package ("bot-official") is no install kind the list can carry.
          where: { ...personalOrOrganizationItemIn(context.actor), botId: null },
          include: { availableIn: AVAILABILITY_SELECT },
        });
        return rows.map((row) => ({
          id: row.id,
          kind: row.kind as "skill" | "plugin" | "mcp" | "api" | "connection",
          name: row.name,
          source: row.source,
          version: row.version,
          digest: row.digest,
          secretConfigured: Boolean(row.secretId),
          config: installConfig(row),
          ...(row.organizationId
            ? { organization: true, manageable: row.organizationId === managedId }
            : { availability: spaceAvailability(row) }),
          createdAt: row.createdAt.toISOString(),
        }));
      }),
      sourcePresets: authed.capabilities.sourcePresets.handler(() => availableSourcePresets()),
      deviceFlow: {
        begin: authed.capabilities.deviceFlow.begin.handler(async ({ context, input }) => {
          await assertPersonalToolAllowed(deps.prisma, context.actor.spaceId, "mcp");
          await assertToolAllowed(deps.prisma, context.actor);
          const presets = await availableSourcePresets();
          const preset = presets.find(
            (entry): entry is DeviceFlowPreset =>
              entry.id === input.presetId && Boolean(entry.url) && Boolean(entry.deviceFlow),
          );
          if (!preset) {
            throw new ClientError("NOT_FOUND", "Device sign-in is not available for this app.");
          }
          if (!deps.env.deviceFlowKey) {
            throw new ClientError("SERVICE_UNAVAILABLE", "Device sign-in is not configured.");
          }
          return await beginMcpDeviceFlow(preset, context.actor, deps.env.deviceFlowKey, {
            signal: context.signal,
            fetch: deps.remoteConnectors?.fetch,
          });
        }),
        poll: authed.capabilities.deviceFlow.poll.handler(async ({ context, input }) => {
          await assertPersonalToolAllowed(deps.prisma, context.actor.spaceId, "mcp");
          await assertToolAllowed(deps.prisma, context.actor);
          if (!deps.env.deviceFlowKey) {
            throw new ClientError("SERVICE_UNAVAILABLE", "Device sign-in is not configured.");
          }
          const presets = await availableSourcePresets();
          const outcome = await pollMcpDeviceFlow(
            input.sessionToken,
            presets,
            context.actor,
            deps.env.deviceFlowKey,
            {
              signal: context.signal,
              fetch: deps.remoteConnectors?.fetch,
            },
          );
          if (outcome.status !== "authorized") return outcome;
          const { source, config: presetConfig } = applyMcpSourcePreset(outcome.preset.url, {
            preset: outcome.preset.id,
          });
          const verified = await verifyMcpInstall({
            source,
            config: presetConfig,
            credential: outcome.accessToken,
            signal: context.signal,
            remote: deps.remoteConnectors,
            allowPrivateEndpoint: privateEndpoints,
          });
          const install = await persistCapabilityInstall(context.actor, {
            kind: "mcp",
            name: outcome.preset.name,
            source,
            config: verified.config,
            credential: outcome.accessToken,
            operationId: "capabilities.deviceFlow.poll",
            signal: context.signal,
          });
          return { status: "connected" as const, install };
        }),
      },
      catalogSearch: authed.capabilities.catalogSearch.handler(async ({ context, input }) => {
        const baseUrl =
          deps.env.integrationsCatalogUrl ??
          (input.usePublicCatalog ? PUBLIC_INTEGRATION_CATALOG_URL : undefined);
        if (!baseUrl) return { enabled: false, results: [] };
        const results = filterCatalogResultsForOrigin(
          await searchIntegrationCatalog({
            baseUrl,
            query: input.query,
            signal: context.signal ?? new AbortController().signal,
            fetch: deps.remoteConnectors?.fetch,
          }),
          deps.env.webOrigin,
        );
        return { enabled: true, results };
      }),
      install: authed.capabilities.install.handler(async ({ context, input }) => {
        if (input.kind === "plugin") {
          const installed = await installPlugin(pluginDeps, context.actor, input, context.signal);
          if (!input.organization) signalPersonalCapabilities(deps.events, context.actor.userId);
          return installed;
        }
        if (input.organization)
          throw new ClientError("BAD_REQUEST", "Only plugins can be shared here.");
        if (input.kind !== "skill") {
          await assertPersonalToolAllowed(deps.prisma, context.actor.spaceId, input.kind);
          await assertToolAllowed(deps.prisma, context.actor);
        }
        let source = input.source.trim();
        let config = input.config;
        const credential = input.credential?.trim() || undefined;
        if (
          credential &&
          credential.length >= 8 &&
          (source.includes(credential) || containsSecret(config, [credential]))
        ) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Put credentials only in the encrypted credential field",
          });
        }
        if (JSON.stringify(config).length > 2_000_000) {
          throw new ORPCError("BAD_REQUEST", { message: "Capability configuration is too large" });
        }
        if (
          credential &&
          input.kind !== "mcp" &&
          input.kind !== "api" &&
          input.kind !== "graphql"
        ) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Credentials are only accepted for MCP, API, and GraphQL tool sources",
          });
        }
        if (input.kind === "mcp") {
          ({ source, config } = applyMcpSourcePreset(source, config));
          const verified = await verifyMcpInstall({
            source,
            config,
            credential,
            signal: context.signal,
            remote: deps.remoteConnectors,
            allowPrivateEndpoint: privateEndpoints,
          });
          config = verified.config;
        }
        if (input.kind === "api") {
          const prepared = await prepareApiInstall({
            source,
            config,
            credential,
            signal: context.signal,
            remote: deps.remoteConnectors,
            allowPrivateEndpoint: privateEndpoints,
          });
          source = prepared.source;
          config = prepared.config;
        }
        if (input.kind === "graphql") {
          const prepared = await prepareGraphqlInstall({
            source,
            config,
            credential,
            signal: context.signal,
            remote: deps.remoteConnectors,
            allowPrivateEndpoint: privateEndpoints,
          });
          source = prepared.source;
          config = prepared.config;
        }
        return await persistCapabilityInstall(context.actor, {
          kind: input.kind,
          name: input.name,
          source,
          config,
          credential,
          operationId: "capabilities.install",
          signal: context.signal,
        });
      }),
      pluginPreview: authed.capabilities.pluginPreview.handler(async ({ context, input }) => {
        try {
          const preview = await previewPluginInstall({
            source: input.source,
            signal: context.signal,
            fetcher: deps.pluginRepoFetcher,
            previewOnly: true,
          });
          const policy = await pluginDeps.previewPolicy?.(preview);
          for (const server of preview.mcpServers) {
            await pluginDeps.assertEndpoint(server.endpoint);
          }
          // Browse lists only plugins that install everything they run; one that turns out partial leaves it.
          if (installsInPart(preview)) pluginMarketplace.markUnreadable(input.source);
          else pluginMarketplace.clearUnreadable(input.source);
          const dto = pluginPreviewDto(preview);
          // A server whose plugin sends its own headers already authenticates without OAuth.
          const mcpServers = await mapConcurrent(dto.mcpServers, 4, async (server) => {
            if (server.staticHeaderKeys.length) return server;
            const inspected = await inspectOAuth(server.endpoint, context.signal);
            return {
              ...server,
              ...(inspected.oauthClientRequired ? { oauthClientRequired: true } : {}),
              ...(inspected.authorizationServer
                ? { oauthAuthorizationServer: inspected.authorizationServer }
                : {}),
            };
          });
          return {
            ...dto,
            ...policy,
            mcpServers,
            pinnedSource: `${preview.source.gitUrl}@${preview.resolvedSha}${preview.source.subdir ? `#${preview.source.subdir}` : ""}`,
            installedSource: `${preview.source.gitUrl}${preview.source.subdir ? `#${preview.source.subdir}` : ""}`,
          };
        } catch (error) {
          if (error instanceof ClientError) throw error;
          // An endpoint the plugin names that is refused is about the plugin too.
          if (!(error instanceof ConnectionSetupError))
            rethrowUnlessPluginSourceFailed(error, context.signal);
          // Only content we can't support leaves browse; a slow or failing host is retried.
          if (!isTransientFetchError(error)) pluginMarketplace.markUnreadable(input.source);
          throw new ClientError(
            "BAD_REQUEST",
            error instanceof ConnectionSetupError
              ? error.message
              : pluginSourceErrorMessage(
                  error,
                  "Could not preview a supported plugin from this repository",
                ),
          );
        }
      }),
      checkPluginUpdates: authed.capabilities.checkPluginUpdates.handler(({ context, input }) =>
        checkPluginUpdates(
          pluginDeps,
          context.actor,
          input.id,
          async (source, registry) => {
            const entry = await pluginMarketplace.externalEntry(source, true);
            if (entry) return entry.source;
            if (registry === "AIKING")
              throw new ClientError(
                "BAD_REQUEST",
                "Could not check the AIKING registry for this plugin",
              );
            return (await approvedPluginEntries(deps.prisma)).find(
              (item) => item.installedSource === source,
            )?.source;
          },
          context.signal,
        ),
      ),
      updatePlugin: authed.capabilities.updatePlugin.handler(async ({ context, input }) => {
        const updated = await updatePlugin(pluginDeps, context.actor, input, context.signal);
        if (updated.version !== input.currentVersion || updated.digest !== input.currentDigest)
          signalPersonalCapabilities(deps.events, context.actor.userId);
        return updated;
      }),
      remove: authed.capabilities.remove.handler(async ({ context, input }) => {
        await removeInstall(context.actor, input.id);
        return { ok: true as const };
      }),
      pluginParts: authed.capabilities.pluginParts.handler(async ({ context, input }) => {
        let notify: Awaited<ReturnType<typeof removeMcpServersInTransaction>> = [];
        const install = await setPluginParts(
          {
            ...pluginDeps,
            removeServers: async (tx, servers) => {
              notify = await removeMcpServersInTransaction(tx, context.actor, servers);
            },
          },
          context.actor,
          input,
          context.signal,
        );
        await notifyMcpDismissals(deps.events, notify);
        if (!install) await removeInstall(context.actor, input.id);
        else if (!install.organization)
          signalPersonalCapabilities(deps.events, context.actor.userId);
        return { install };
      }),
    },
  };
}
