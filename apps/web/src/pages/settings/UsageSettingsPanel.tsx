import { Trans, useLingui } from "@lingui/react/macro";
import type { UsageBreakdown, UsageBreakdownBot, UsageDateRange } from "@rakazo/contracts";
import { OPENAI_COMPATIBLE_PROVIDER_ID } from "@rakazo/contracts";
import {
  customUsageNames,
  usageBotLabel,
  usageFormatters,
  usageHistoryBars,
  usageModelCatalog,
  usageModelKey,
  usageModelLabels,
} from "@rakazo/core/usage-model-labels";
import { customUsageNote, usageBillingLabel } from "@rakazo/i18n/billing";
import {
  Disclosure,
  Field,
  FieldLabel,
  OptionSelect,
  SectionHeading,
  Spinner,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@rakazo/ui-web";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rakazo/ui-web/components/ui/table";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { RefObject } from "react";
import { useEffect, useMemo, useState } from "react";
import { useOwnSpaces } from "../../components/integrations/space-availability";
import { Notice } from "../../components/Notice";
import { SettingsCard } from "../../components/settings/SettingsRows";
import { useSpaceQueries } from "../../lib/query/query";

export function UsageSettingsPanel({ panelRef }: { panelRef?: RefObject<HTMLDivElement | null> }) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const [range, setRange] = useState<UsageDateRange>("30d");
  // Usage is the account's; a Space is picked only to break it down.
  const spaces = useOwnSpaces();
  const [selectedSpace, setSelectedSpace] = useState<string | null>(null);
  // A Space left while this is open goes back to all of them.
  const spaceId =
    spaces.length > 1 && spaces.some((space) => space.id === selectedSpace) ? selectedSpace : null;
  const [selectedBot, setSelectedBot] = useState<UsageBreakdownBot | null>(null);
  const [selectedModel, setSelectedModel] = useState<{ key: string; label: string } | null>(null);
  const botId = selectedBot?.id ?? "all";
  const modelKey = selectedModel?.key ?? "all";

  const input = {
    range,
    ...(spaceId ? { spaceId } : {}),
    ...(botId !== "all" ? { botId } : {}),
    ...(modelKey !== "all"
      ? (([provider, model]) => ({ provider, model }))(JSON.parse(modelKey) as [string, string])
      : {}),
  };

  const { data, isError, isPlaceholderData } = useQuery({
    ...queries.usage.breakdown.queryOptions({ input }),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

  const { data: credentials } = useQuery({
    ...queries.models.credentials.queryOptions(),
    enabled:
      data?.modelOptions.some((row) => row.provider === OPENAI_COMPATIBLE_PROVIDER_ID) ?? false,
  });
  const catalogQuery = useQuery(queries.models.list.queryOptions());
  const { data: media } = useQuery(queries.models.media.queryOptions({ input: {} }));
  const catalog = useMemo(
    () => usageModelCatalog(catalogQuery.data, media),
    [catalogQuery.data, media],
  );
  const fallbackLabel =
    catalogQuery.data !== undefined
      ? t`Unlisted model`
      : catalogQuery.isError
        ? t`Model name unavailable`
        : t`Loading model name…`;

  const {
    count: number,
    figure,
    date: dayLabel,
  } = usageFormatters(i18n.locale, data?.overTimeUnit ?? "day");

  const ranges: { id: UsageDateRange; label: string }[] = [
    { id: "today", label: t`Today` },
    { id: "7d", label: t`7 days` },
    { id: "30d", label: t`30 days` },
    { id: "all", label: t`All time` },
  ];

  // The lists keep the previous result while the next one loads; the numbers never do, nor after a failed read.
  const fresh = isPlaceholderData || isError ? undefined : data;
  const bots = data?.bots ?? (selectedBot ? [selectedBot] : []);
  const models = fresh?.models ?? [];
  const byModel = new Map<string, UsageBreakdown["models"]>();
  for (const row of models) {
    const key = usageModelKey(row);
    const group = byModel.get(key);
    if (group) group.push(row);
    else byModel.set(key, [row]);
  }
  const routines = fresh?.routines?.some((row) => row.id) ? fresh.routines : [];
  const overTime = fresh?.overTime ?? [];
  const totals = fresh?.totals;
  const allModelsLabel = t`All models`;
  const customNames = useMemo(() => customUsageNames(credentials), [credentials]);
  const usageNote = customUsageNote(models, customNames);
  const modelLabels = usageModelLabels(
    data?.modelOptions ?? [],
    catalog,
    fallbackLabel,
    customNames,
    allModelsLabel,
  );
  const modelOptions = data ? modelLabels.options : selectedModel ? [selectedModel] : [];

  // A new date range can drop the selected bot or model from the lists: go back to all.
  useEffect(() => {
    if (!data || isPlaceholderData) return;
    if (botId !== "all" && !data.bots.some((b) => b.id === botId)) setSelectedBot(null);
    if (modelKey !== "all" && !modelOptions.some((m) => m.key === modelKey)) setSelectedModel(null);
  }, [data, isPlaceholderData, botId, modelKey, modelOptions]);

  const every = overTime.length <= 8;
  const axisPoints = every ? overTime : [overTime.at(0), overTime.at(-1)].filter((p) => p != null);

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      data-testid="usage-settings"
      className="space-y-4 outline-none"
    >
      <div className="flex flex-wrap items-end gap-3">
        {spaces.length > 1 ? (
          <Field className="min-w-[180px] flex-1">
            <FieldLabel>
              <Trans>Space</Trans>
            </FieldLabel>
            <OptionSelect
              value={spaceId ?? "all"}
              onValueChange={(id) => {
                setSelectedSpace(id === "all" ? null : id);
                setSelectedBot(null);
              }}
              aria-label={t`Space`}
              className="w-fit"
              options={[
                { value: "all", label: t`All Spaces` },
                ...spaces.map((space) => ({ value: space.id, label: space.name })),
              ]}
            />
          </Field>
        ) : null}
        <Field className="min-w-[180px] flex-1">
          <FieldLabel>
            <Trans>Bot</Trans>
          </FieldLabel>
          <OptionSelect
            value={botId}
            onValueChange={(id) => setSelectedBot(bots.find((bot) => bot.id === id) ?? null)}
            aria-label={t`Bot`}
            className="w-fit"
            options={[
              { value: "all", label: t`All bots` },
              ...bots.map((bot) => ({
                value: bot.id,
                label: usageBotLabel(bot, t`Deleted bot`, (name) => t`${name} (deleted)`),
              })),
            ]}
          />
        </Field>
        <Field className="min-w-[180px] flex-1">
          <FieldLabel>
            <Trans>Model</Trans>
          </FieldLabel>
          <OptionSelect
            value={modelKey}
            onValueChange={(key) =>
              setSelectedModel(modelOptions.find((model) => model.key === key) ?? null)
            }
            aria-label={t`Model`}
            className="w-fit"
            options={[
              { value: "all", label: allModelsLabel },
              ...modelOptions.map((m) => ({ value: m.key, label: m.label })),
            ]}
          />
        </Field>
        <Field className="min-w-[220px]">
          <FieldLabel>
            <Trans>Date range</Trans>
          </FieldLabel>
          <ToggleGroup
            aria-label={t`Date range`}
            value={[range]}
            onValueChange={([next]) => {
              if (next) setRange(next as UsageDateRange);
            }}
            spacing={1}
            variant="segmented"
            className="grid grid-cols-2 sm:grid-cols-4"
          >
            {ranges.map((r) => (
              <ToggleGroupItem key={r.id} value={r.id}>
                {r.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
      </div>

      <dl data-testid="usage-totals" className="grid grid-cols-3 gap-3">
        {[
          { label: t`Model cost`, value: figure(totals, "costUsd") },
          { label: t`Runs`, value: number(totals?.runs) },
          { label: t`Text processed`, value: figure(totals, "totalTokens") },
        ].map((stat) => (
          <SettingsCard key={stat.label} className="px-2 py-3 sm:px-4">
            <dt className="text-body-sm text-muted-foreground">{stat.label}</dt>
            <dd className="mt-1 text-heading3 font-medium tabular-nums text-foreground">
              {stat.value}
            </dd>
          </SettingsCard>
        ))}
      </dl>

      {[totals, ...models].some((row) => row?.partial?.length) ? (
        <p className="text-caption text-muted-foreground">
          <Trans>+ means some model requests did not report this figure.</Trans>
        </p>
      ) : null}

      {overTime.length > 0 ? (
        <SettingsCard className="py-3">
          <SectionHeading variant="label" className="mb-3">
            <Trans>Usage over time</Trans>
          </SectionHeading>
          <div data-testid="usage-bars" className="flex h-24 items-end gap-1">
            {usageHistoryBars(overTime).map((point) => {
              const day = dayLabel(point.date);
              const text = figure(point, "totalTokens");
              const cost = figure(point, "costUsd");
              const label = t`${day} · Text processed ${text} · Cost ${cost}`;
              return (
                <Tooltip key={point.date}>
                  <TooltipTrigger
                    aria-label={label}
                    className="flex h-full min-w-0 flex-1 items-end rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span
                      className={`w-full rounded-sm ${point.unknownTokens ? "bg-muted" : "bg-link"}`}
                      style={{ height: `${point.barHeight}%` }}
                    />
                  </TooltipTrigger>
                  <TooltipContent>{label}</TooltipContent>
                </Tooltip>
              );
            })}
          </div>
          <div
            data-testid="usage-axis"
            aria-hidden="true"
            className={`mt-1 flex text-caption text-muted-foreground ${every ? "gap-1" : "justify-between"}`}
          >
            {axisPoints.map((point, index) => (
              <span
                key={point.date}
                className={
                  every
                    ? "min-w-0 flex-1 truncate text-center"
                    : `whitespace-nowrap ${index === 0 ? "text-start" : "text-end"}`
                }
              >
                {dayLabel(point.date)}
              </span>
            ))}
          </div>
        </SettingsCard>
      ) : null}

      {models.length > 0 ? (
        <SettingsCard className="divide-y divide-border py-0">
          {usageNote ? (
            <p className="py-3 text-body-sm text-muted-foreground">{usageNote}</p>
          ) : null}
          {[...byModel].map(([key, rows]) => {
            const display = modelLabels.byKey.get(key);
            const { modelLabel, providerLabel } = modelLabels.labelsFor(rows[0]!);
            const providerName = display ? display.providerLabel : providerLabel;
            return (
              <section key={key} data-testid="usage-model" className="space-y-1 py-3">
                <header>
                  <SectionHeading variant="label" className="wrap-anywhere">
                    {display?.label ?? modelLabel}
                  </SectionHeading>
                  {providerName ? (
                    <p className="text-label text-muted-foreground">{providerName}</p>
                  ) : null}
                </header>
                {rows.map((row) => (
                  <Disclosure
                    key={row.billing ?? ""}
                    summaryClassName="min-h-10 w-full gap-2 text-body"
                    summary={
                      <>
                        <span className="flex-1">
                          {usageBillingLabel(row.billing) ?? t`Payment source unknown`}
                        </span>
                        <span className="shrink-0 tabular-nums">
                          <span className="sr-only">
                            <Trans>Cost</Trans>{" "}
                          </span>
                          {figure(row, "costUsd")}
                        </span>
                      </>
                    }
                  >
                    <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg bg-muted px-3 py-2 text-body-sm lg:grid-cols-4">
                      {[
                        { label: t`Model requests`, value: number(row.modelCalls) },
                        { label: t`Input volume`, value: figure(row, "inputTokens") },
                        { label: t`Reused input`, value: figure(row, "cachedTokens") },
                        { label: t`Output volume`, value: figure(row, "outputTokens") },
                      ].map(({ label, value }) => (
                        <div key={label}>
                          <dt className="text-muted-foreground">{label}</dt>
                          <dd className="tabular-nums">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  </Disclosure>
                ))}
              </section>
            );
          })}
        </SettingsCard>
      ) : isError ? (
        <Notice tone="error">
          <Trans>Could not load usage.</Trans>
        </Notice>
      ) : !fresh ? (
        <Spinner aria-label={t`Loading usage…`} />
      ) : (
        <p className="text-body-sm text-muted-foreground">
          <Trans>No usage for this selection.</Trans>
        </p>
      )}

      {routines.length > 0 ? (
        <SettingsCard className="px-2 py-0">
          <Table className="text-body">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="text-muted-foreground">
                  <Trans>Routine</Trans>
                </TableHead>
                <TableHead className="text-right text-muted-foreground">
                  <Trans>Cost</Trans>
                </TableHead>
                <TableHead className="text-right text-muted-foreground">
                  <Trans>Runs</Trans>
                </TableHead>
                <TableHead className="text-right text-muted-foreground">
                  <Trans>Text processed</Trans>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {routines.map((row) => (
                <TableRow key={row.id ?? "none"} className="hover:bg-transparent">
                  <TableCell>
                    <div className="text-foreground">
                      {row.id ? row.name : <Trans>Chats and other work</Trans>}
                    </div>
                    {row.botName ? (
                      <div className="text-label text-muted-foreground">{row.botName}</div>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {figure(row, "costUsd")}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{number(row.runs)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {figure(row, "totalTokens")}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SettingsCard>
      ) : null}
    </div>
  );
}
