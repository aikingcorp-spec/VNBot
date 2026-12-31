// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { Trans, useLingui } from "@lingui/react/macro";
import { PageIcon } from "@rakazo/chat-ui/web";
import type { CustomerChannel, ShopPage } from "@rakazo/contracts";
import { pageWebAppUrl } from "@rakazo/contracts";
import { Button, SectionHeading, Spinner, ToggleGroup, ToggleGroupItem } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Pin, PinOff } from "lucide-react";
import { Suspense, useState } from "react";
import { AskBotButton } from "../../../../components/spaces/AskBotButton";
import { formatRelativeTime } from "../../../../lib/locale/relative-time";
import { lazyComponent } from "../../../../lib/platform/preload-recovery";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";
import { selectedSpaceId } from "../../../../lib/query/rpc";

const PageApp = lazyComponent(() =>
  import("../../../PageAppPage").then((module) => module.PageApp),
);

/** Pages a bot made for the shop, read right here; the pinned ones first. */
export function ShopPages({ channels }: { channels: CustomerChannel[] }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const pages = useQuery(queries.messaging.customers.pages.queryOptions());
  const pin = useSave({
    save: ({ id, pinned }: ShopPage, client) =>
      client.messaging.customers.pinPage({ pageId: id, pinned: !pinned }),
    write: (saved, _, set) => set(queries.messaging.customers.pages.queryKey(), () => saved),
    failed: t`Could not change this page`,
  });
  const { botId, botName } = channels.find(({ connected }) => connected) ?? channels[0]!;
  const bot = useQuery(queries.bots.list.queryOptions()).data?.find(({ id }) => id === botId);
  /** The page being read: the first pinned one until the person picks, "list" for all of them. */
  const [picked, setPicked] = useState<string>();
  const pinned = pages.data?.filter((page) => page.pinned) ?? [];
  const others = pages.data?.filter((page) => !page.pinned) ?? [];
  if (pages.isPending) return <Spinner className="mx-auto size-5" aria-label={t`Loading pages…`} />;
  if (pages.isError)
    return (
      <p role="alert" className="text-body text-muted-foreground">
        <Trans>Could not load your pages right now.</Trans>{" "}
        <Button variant="link" size="xs" onClick={() => void pages.refetch()}>
          <Trans>Retry</Trans>
        </Button>
      </p>
    );
  const row = (page: ShopPage) => (
    <li key={page.id} className="flex items-center gap-1 rounded-xl hover:bg-accent/50">
      <button
        type="button"
        onClick={() => setPicked(page.id)}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2.5 py-2.5 text-start text-body"
      >
        <PageIcon className="h-5 w-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate font-medium">{page.title}</span>
        <span className="shrink-0 text-label text-muted-foreground">
          {formatRelativeTime(page.updatedAt)}
        </span>
      </button>
      <Button
        variant="ghost"
        size="icon-sm"
        disabled={pin.pending}
        aria-label={page.pinned ? t`Take ${page.title} off your shop` : t`Pin ${page.title}`}
        onClick={() => pin.run(page)}
      >
        {page.pinned ? <PinOff /> : <Pin />}
      </Button>
    </li>
  );
  const open =
    picked === "list" ? undefined : (pages.data.find(({ id }) => id === picked) ?? pinned[0]);
  if (open) {
    const tabs = pinned.some(({ id }) => id === open.id) ? pinned : [...pinned, open];
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
          <ToggleGroup
            size="sm"
            spacing={1}
            className="min-w-0 flex-1 flex-wrap"
            aria-label={t`Pages`}
            value={[open.id]}
            onValueChange={([next]) => {
              if (next) setPicked(next);
            }}
          >
            {tabs.map((page) => (
              <ToggleGroupItem key={page.id} value={page.id} className="max-w-56">
                <span className="truncate">{page.title}</span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Button variant="ghost" size="sm" onClick={() => setPicked("list")}>
            <Trans>All pages</Trans>
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t`Open ${open.title} in a new tab`}
            onClick={() =>
              window.open(
                pageWebAppUrl(open.id, selectedSpaceId()),
                "_blank",
                "noopener,noreferrer",
              )
            }
          >
            <ExternalLink />
          </Button>
        </div>
        <div data-testid="shop-page" className="min-h-0 flex-1">
          <Suspense fallback={<Spinner className="mx-auto mt-10 size-5" />}>
            <PageApp key={open.id} pageId={open.id} spaceId={selectedSpaceId() ?? null} embedded />
          </Suspense>
        </div>
      </div>
    );
  }
  return (
    <div className="rk-scroll h-full overflow-y-auto px-4 py-6">
      <div className="mx-auto max-w-2xl space-y-8">
        {pinned.length ? (
          <section className="space-y-1">
            <SectionHeading as="h2">
              <Trans>On your shop</Trans>
            </SectionHeading>
            <ul>{pinned.map(row)}</ul>
          </section>
        ) : null}
        <section className="space-y-3">
          <SectionHeading as="h2">
            <Trans>Ask {botName} for a page</Trans>
          </SectionHeading>
          <p className="text-body-sm text-muted-foreground">
            <Trans>
              The bot makes it once. After that it counts your customers by itself, live, without
              using AI. The live customer lists show only to you, even if you share the page.
            </Trans>
          </p>
          {bot ? (
            <AskBotButton
              bots={[bot]}
              label={<Trans>Write the request with me</Trans>}
              prompt={t`Make a page about my customers from my live lists:
- How many wrote today, how many nobody has answered, how many are new
- Who has waited longest
- A table of everyone: name, status, who answers, what they need, last message
Change this to what you want to follow.`}
            />
          ) : null}
        </section>
        {others.length ? (
          <section className="space-y-1">
            <SectionHeading as="h2">
              <Trans>Your other pages</Trans>
            </SectionHeading>
            <ul>{others.map(row)}</ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
