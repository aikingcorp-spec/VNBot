import { Trans, useLingui } from "@lingui/react/macro";
import type {
  CapabilityInstall,
  PluginMarketplaceEntry,
  PluginUpdateCheck,
} from "@rakazo/contracts";
import {
  PLUGIN_LOCAL_NOTICE,
  PLUGIN_LOCAL_SCOPE,
  PLUGIN_LOCAL_STATUS,
  PluginExamplesSchema,
} from "@rakazo/contracts";
import {
  installedPluginSelection,
  matchesPluginQuery,
  matchesWordPrefixes,
  selectPluginInstall,
} from "@rakazo/core";
import { Button, Input, SectionHeading, Spinner } from "@rakazo/ui-web";
import { useMutation } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import type { ComponentProps } from "react";
import { useState } from "react";
import { useBilling } from "../../components/billing/SubscriptionGate";
import type { PluginSelection } from "../../components/integrations/plugin-marketplace";
import {
  PluginDetail,
  PluginRow,
  pluginSelection,
} from "../../components/integrations/plugin-marketplace";
import { isForeignProductName } from "../../lib/catalog-text";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { ViewTitle } from "./parts";
import { advancedPlugin, lockedPlugin, UnavailablePlugin } from "./plugin-availability";

export function PluginLibrary({
  entries,
  installs,
  loading,
  unavailable,
  onBack,
  onOpen,
}: {
  entries: PluginMarketplaceEntry[];
  installs: CapabilityInstall[];
  loading: boolean;
  unavailable: boolean;
  onBack: () => void;
  onOpen: (selection: PluginSelection) => void;
}) {
  const { t, i18n } = useLingui();
  const vi = i18n.locale === "vi";
  const { status } = useBilling();
  const subscribed =
    status?.access &&
    status.state === "active" &&
    (status.funding === "byok" || (status.funding === "credits" && !!status.monthlyAmountCents));
  const [query, setQuery] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [installedOnly, setInstalledOnly] = useState(false);
  const [limit, setLimit] = useState(18);
  // Discover opens a personal install by default. Shared copies are listed under Installed.
  const installedSources = new Set(
    installs.filter((install) => !install.organization).map((install) => install.source),
  );
  const matches = entries.filter(
    (entry) =>
      !isForeignProductName(entry.displayName) && matchesPluginQuery(entry, query, "", i18n.locale),
  );
  const included = (entry: PluginMarketplaceEntry) =>
    subscribed &&
    entry.registry === "AIKING" &&
    entry.official &&
    entry.includedWithSubscription &&
    entry.supportedHere !== false &&
    !entry.runtimeNotice;
  const advancedEntries = matches.filter(advancedPlugin);
  const searching = Boolean(query.trim());
  const groups = [
    {
      label: vi ? "Có trong gói của bạn" : t`Included in your plan`,
      entries: matches.filter(included),
    },
    {
      label: vi ? "Kho plugin" : "Plugins",
      entries: matches.filter((entry) => !included(entry) && !advancedPlugin(entry)),
    },
    {
      label: vi ? "Nâng cao" : t`Advanced`,
      collapsible: !searching && advancedEntries.length > 0,
      entries: searching || showAdvanced ? advancedEntries : [],
    },
  ];
  const installed = installs.flatMap((install) => {
    const selection = installedPluginSelection(install, entries);
    if (isForeignProductName(selection.name)) return [];
    const entry = entries.find((row) => row.installedSource === install.source);
    const examples =
      query && install.config.examples
        ? (PluginExamplesSchema.safeParse(install.config.examples).data ?? [])
        : [];
    const matches =
      !query ||
      matchesWordPrefixes([install.name, ...examples].join(" "), query, i18n.locale) ||
      (entry && matchesPluginQuery(entry, query, "", i18n.locale));
    return [{ selection, matches, notice: entry?.runtimeNotice ?? install.config.runtimeNotice }];
  });
  const visibleInstalls = installed.filter((row) => row.matches);
  const scope = {
    personal: vi ? "Cá nhân" : t`Personal`,
    organization: vi ? "Tổ chức" : t`Organization`,
  };
  const search = vi ? "Tìm plugin" : t`Search plugins`;
  return (
    <div className="space-y-4 py-4">
      <ViewTitle title={vi ? "Plugins" : t`Plugins`} onBack={onBack} />
      <p className="text-body-sm text-muted-foreground">
        {vi
          ? "Thêm quy trình và kết nối ứng dụng cho bot. Chọn một plugin để xem cách dùng và quyền cần cấp."
          : t`Give your bot workflows and app connections. Choose a plugin to see how it works and what access it needs.`}
      </p>
      <div className="flex flex-wrap items-center gap-1">
        <Input
          className="min-w-40 flex-1"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(18);
          }}
          aria-label={search}
          placeholder={search}
        />
        <Button
          variant={installedOnly ? "ghost" : "secondary"}
          size="sm"
          aria-pressed={!installedOnly}
          onClick={() => setInstalledOnly(false)}
        >
          {vi ? "Khám phá" : t`Discover`}
        </Button>
        <Button
          variant={installedOnly ? "secondary" : "ghost"}
          size="sm"
          aria-pressed={installedOnly}
          onClick={() => setInstalledOnly(true)}
        >
          {vi ? "Đã cài" : t`Installed`} ({installed.length})
        </Button>
      </div>
      {installedOnly ? (
        <div className="space-y-1">
          {visibleInstalls.map(({ selection, notice }) => (
            <div key={selection.installId}>
              <PluginRow
                name={selection.name}
                logo={selection.logo}
                site={selection.site}
                description={selection.organization ? scope.organization : scope.personal}
                installed
                onOpen={() => onOpen(selection)}
              />
              {typeof notice === "string" ? <RuntimeNotice notice={notice} /> : null}
            </div>
          ))}
          {!visibleInstalls.length ? (
            <p>{vi ? "Không có plugin đã cài phù hợp." : t`No matching installed plugins.`}</p>
          ) : null}
        </div>
      ) : (
        <>
          {loading ? <Spinner aria-label={vi ? "Đang tải plugin" : t`Loading plugins`} /> : null}
          {unavailable ? (
            <p role="status">
              {vi ? "Một số nguồn plugin chưa tải được." : t`Some plugin sources are unavailable.`}
            </p>
          ) : null}
          {groups.map((group) =>
            group.entries.length || group.collapsible ? (
              <section key={group.label} className="space-y-2">
                {group.collapsible ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-expanded={showAdvanced}
                    onClick={() => setShowAdvanced((open) => !open)}
                  >
                    <ChevronDown aria-hidden className={showAdvanced ? "" : "-rotate-90"} />
                    {group.label} ({advancedEntries.length})
                  </Button>
                ) : (
                  <SectionHeading as="h3">{group.label}</SectionHeading>
                )}
                {group.entries.slice(0, limit).map((entry) => (
                  <div key={entry.id}>
                    {lockedPlugin(entry, installedSources.has(entry.installedSource)) ? (
                      <UnavailablePlugin entry={entry} />
                    ) : (
                      <PluginRow
                        name={entry.displayName}
                        description={entry.description || entry.examples?.[0] || ""}
                        logo={entry.logo}
                        installed={installedSources.has(entry.installedSource)}
                        onOpen={() => onOpen(pluginSelection(entry))}
                      />
                    )}
                    {entry.runtimeNotice ? (
                      <div className="px-2.5">
                        <RuntimeNotice notice={entry.runtimeNotice} />
                      </div>
                    ) : null}
                  </div>
                ))}
              </section>
            ) : null,
          )}
          {groups.some((group) => group.entries.length > limit) ? (
            <Button variant="ghost" onClick={() => setLimit((count) => count + 18)}>
              {vi ? "Xem thêm" : t`Show more`}
            </Button>
          ) : null}
          {!loading && matches.length === 0 && !unavailable ? (
            <p>{vi ? "Không tìm thấy plugin." : t`No plugins found.`}</p>
          ) : null}
        </>
      )}
    </div>
  );
}

export function SettingsPluginDetail({
  entry,
  ...detail
}: ComponentProps<typeof PluginDetail> & { entry?: PluginMarketplaceEntry }) {
  const { t } = useLingui();
  const install = selectPluginInstall(
    detail.installs,
    [detail.selection.installedSource],
    detail.selection.installId,
    Boolean(detail.selection.organization),
  );
  const notice = entry?.runtimeNotice ?? install?.config.runtimeNotice;
  if (entry?.supportedHere === false && !install) {
    return (
      <div className="space-y-3 py-4">
        <ViewTitle title={entry.displayName} onBack={detail.onBack} />
        <RuntimeNotice
          notice={
            typeof notice === "string" ? notice : t`Plugin này không chạy trên bản VNBot hiện tại.`
          }
        />
      </div>
    );
  }
  return (
    <>
      <PluginDetail {...detail} />
      {typeof notice === "string" ? <RuntimeNotice notice={notice} /> : null}
      {install && !install.organization && install.manageable !== false ? (
        <PluginUpdate key={install.id} install={install} onChanged={detail.onChanged} />
      ) : null}
    </>
  );
}

function RuntimeNotice({ notice }: { notice: string }) {
  return notice === PLUGIN_LOCAL_NOTICE ? (
    <div className="text-body-sm text-muted-foreground">
      <p>{PLUGIN_LOCAL_STATUS}</p>
      <p>{PLUGIN_LOCAL_SCOPE}</p>
    </div>
  ) : (
    <p className="text-body-sm text-muted-foreground">{notice}</p>
  );
}

function PluginUpdate({
  install,
  onChanged,
}: {
  install: CapabilityInstall;
  onChanged: () => Promise<unknown>;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const check = useMutation(queries.capabilities.checkPluginUpdates.mutationOptions());
  const save = useSave({
    save: (candidate: Extract<PluginUpdateCheck, { status: "available" }>, client) =>
      client.capabilities.updatePlugin({
        id: install.id,
        source: candidate.preview.pinnedSource,
        digest: candidate.preview.digest,
        currentVersion: candidate.currentVersion,
        currentDigest: candidate.currentDigest,
      }),
    stale: [
      queries.mcp.servers.list.key(),
      queries.capabilities.list.key(),
      queries.agentSkills.list.key(),
    ],
    onSaved: async () => {
      await onChanged();
      check.reset();
    },
  });
  const candidate =
    check.data?.status === "available" &&
    check.data.currentVersion === install.version &&
    check.data.currentDigest === install.digest
      ? check.data
      : undefined;
  const error = check.error ?? save.error;

  return (
    <div className="space-y-2 border-t border-border py-4">
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={check.isPending || save.pending}
          onClick={() => {
            save.reset();
            check.mutate({ id: install.id });
          }}
        >
          <Trans>Kiểm tra cập nhật</Trans>
        </Button>
        {candidate ? (
          <Button disabled={save.pending || check.isPending} onClick={() => save.run(candidate)}>
            <Trans>Cập nhật</Trans>
          </Button>
        ) : null}
      </div>
      {check.data?.status === "current" ? (
        <p role="status">
          <Trans>Đang dùng bản mới nhất.</Trans>
        </p>
      ) : null}
      {candidate ? (
        <div role="status" className="space-y-1 text-body-sm text-muted-foreground">
          <p>
            <Trans>Bản mới</Trans>{" "}
            {candidate.preview.version ?? candidate.preview.resolvedSha.slice(0, 12)}
          </p>
          {candidate.preview.runtimeNotice ? (
            <RuntimeNotice notice={candidate.preview.runtimeNotice} />
          ) : null}
          {candidate.preview.mcpServers.map((server) => (
            <p key={server.name} className="break-all">
              {server.endpoint}
            </p>
          ))}
        </div>
      ) : null}
      {error ? <p role="alert">{errorText(error, t`Không thể cập nhật plugin.`)}</p> : null}
    </div>
  );
}
