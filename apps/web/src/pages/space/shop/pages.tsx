import { Trans, useLingui } from "@lingui/react/macro";
import { PageIcon } from "@rakazo/chat-ui/web";
import type { CustomerChannel, ShopPage } from "@rakazo/contracts";
import { pageWebAppUrl } from "@rakazo/contracts";
import { Button, SectionHeading, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Pin, PinOff } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { formatRelativeTime } from "../../../lib/locale/relative-time";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { selectedSpaceId } from "../../../lib/query/rpc";

/** Pages a bot made for the shop, kept where the owner looks every day. */
export function ShopPages({ channels }: { channels: CustomerChannel[] }) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const queries = useSpaceQueries();
  const pages = useQuery(queries.messaging.customers.pages.queryOptions());
  const pin = useSave({
    save: ({ id, pinned }: ShopPage, client) =>
      client.messaging.customers.pinPage({ pageId: id, pinned: !pinned }),
    write: (saved, _, set) => set(queries.messaging.customers.pages.queryKey(), () => saved),
    failed: t`Could not change this page`,
  });
  const { botId, botName } = channels.find(({ connected }) => connected) ?? channels[0]!;
  const ask = useSave({
    save: (text: string, client) =>
      client.threads.send({ botId, text, clientNonce: crypto.randomUUID() }),
    onSaved: () => void navigate(`/app/${botId}`),
    failed: t`Could not ask ${botName}`,
    closesScreen: true,
  });
  const ideas = [
    {
      name: t`Make a "Today at the shop" page`,
      text: t`Make a page "Today at the shop" from my live shop lists: customers waiting, what each needs, what you sent and what needs me.`,
    },
  ];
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
      <a
        href={pageWebAppUrl(page.id, selectedSpaceId())}
        target="_blank"
        rel="noreferrer"
        className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2.5 py-2.5 text-body"
      >
        <PageIcon className="h-5 w-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate font-medium">{page.title}</span>
        <span className="shrink-0 text-label text-muted-foreground">
          {formatRelativeTime(page.updatedAt)}
        </span>
      </a>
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
  return (
    <div className="space-y-8">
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
            It shows your shop live. When it is ready you find it here, to pin on your shop. The
            live customer lists show only to you, even if you share the page.
          </Trans>
        </p>
        <div className="flex flex-wrap gap-2">
          {ideas.map(({ name, text }) => (
            <Button
              key={name}
              variant="secondary"
              disabled={ask.pending}
              onClick={() => ask.run(text)}
            >
              {name}
            </Button>
          ))}
        </div>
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
  );
}
