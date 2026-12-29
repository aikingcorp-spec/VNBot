import { Trans, useLingui } from "@lingui/react/macro";
import type { CustomerCare } from "@rakazo/contracts";
import { messagingProviderName } from "@rakazo/core";
import {
  Badge,
  Button,
  buttonVariants,
  cn,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  SectionHeading,
  Spinner,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, Store } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Notice } from "../../components/Notice";
import { WindowChrome } from "../../components/WindowChrome";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { useAppRail } from "../shell/app-rail";
import { ShopCare } from "./shop/care";
import type { ReplyDraft } from "./shop/customer-chats";
import { CustomerChats } from "./shop/customer-chats";
import { ShopPages } from "./shop/pages";
import type { Answer } from "./shop/today";
import { ShopToday } from "./shop/today";

const TABS = ["today", "chats", "care", "pages"] as const;
type Tab = (typeof TABS)[number];

/** The owner's shop: what waits for them, their customers, and what each bot may do for one. */
export function ShopPage() {
  const { t } = useLingui();
  const rail = useAppRail();
  const queries = useSpaceQueries();
  const [params, setParams] = useSearchParams();
  const channels = useQuery(queries.messaging.customers.channels.queryOptions());
  const actions = useQuery({
    ...queries.messaging.customers.actions.queryOptions(),
    refetchOnWindowFocus: "always",
  });
  // Kept here so that looking at another tab loses nothing.
  const [edits, setEdits] = useState<Record<string, Partial<CustomerCare>>>({});
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [drafts, setDrafts] = useState<Record<string, ReplyDraft>>({});
  const off = channels.data?.find(({ care }) => care.replies === "off");
  const switchOn = useSave({
    save: (channelId: string, client) =>
      client.messaging.customers.saveCare({ channelId, care: { replies: "auto" } }),
    stale: [queries.messaging.customers.key()],
    onSaved: (_, id) =>
      setEdits((now) => {
        const { replies: _replies, ...rest } = now[id] ?? {};
        return { ...now, [id]: rest };
      }),
    failed: t`Could not save`,
  });
  const waiting = actions.data?.filter(({ status }) => status === "pending").length ?? 0;
  const chatId = params.get("chat");
  const asked = TABS.find((name) => name === params.get("tab"));
  const tab: Tab = chatId ? "chats" : (asked ?? "today");
  const openChat = (id?: string) =>
    setParams(id ? { tab: "chats", chat: id } : { tab: "chats" }, { replace: !id });

  return (
    <div
      data-testid="customers-page"
      className="flex h-dvh min-w-0 flex-col overflow-hidden bg-background text-foreground"
    >
      {!rail ? <WindowChrome /> : null}
      <header
        className={cn(
          "flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-3 py-2.5",
          chatId && "max-md:hidden",
        )}
      >
        <div className="flex items-center gap-2">
          <Link
            to="/app"
            className={buttonVariants({ variant: "ghost", size: "icon" })}
            aria-label={t`Back to chats`}
          >
            <ChevronLeft />
          </Link>
          <SectionHeading as="h1" variant="heading">
            <Trans>Shop</Trans>
          </SectionHeading>
        </div>
        <Tabs value={tab} onValueChange={(next) => setParams({ tab: next as Tab })}>
          <TabsList aria-label={t`Shop`}>
            <TabsTrigger value="today">
              <Trans>Today</Trans>
              {waiting ? <Badge>{waiting}</Badge> : null}
            </TabsTrigger>
            <TabsTrigger value="chats">
              <Trans>Customers</Trans>
            </TabsTrigger>
            <TabsTrigger value="care">
              <Trans>Care</Trans>
            </TabsTrigger>
            <TabsTrigger value="pages">
              <Trans>Pages</Trans>
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </header>
      {off ? (
        <Notice tone="warning" className="mx-4 mt-4">
          <Trans>
            {off.botName} is switched off on {messagingProviderName(off.provider)} and answers no
            customers there.
          </Trans>{" "}
          <Button
            variant="link"
            size="xs"
            disabled={switchOn.pending}
            onClick={() => switchOn.run(off.id)}
          >
            <Trans>Switch it on</Trans>
          </Button>
        </Notice>
      ) : null}
      {channels.isPending ? (
        <div className="grid flex-1 place-items-center">
          <Spinner className="size-5" aria-label={t`Loading your shop…`} />
        </div>
      ) : channels.isError ? (
        <p role="alert" className="p-6 text-body text-muted-foreground">
          <Trans>Could not load your shop right now.</Trans>{" "}
          <Button variant="link" size="xs" onClick={() => void channels.refetch()}>
            <Trans>Retry</Trans>
          </Button>
        </p>
      ) : channels.data.length === 0 ? (
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Store />
            </EmptyMedia>
            <EmptyTitle>
              <Trans>No customer channel yet</Trans>
            </EmptyTitle>
            <EmptyDescription>
              <Trans>
                Connect your shop's Zalo. Customers who write there then show up here, and your bot
                answers them.
              </Trans>
            </EmptyDescription>
            <Link to="/app?integrations=zalo" className={buttonVariants()}>
              <Trans>Connect Zalo</Trans>
            </Link>
          </EmptyHeader>
        </Empty>
      ) : tab === "chats" ? (
        <CustomerChats
          openId={chatId}
          onOpen={openChat}
          drafts={drafts}
          onDraft={(id, update) => setDrafts((now) => ({ ...now, [id]: update(now[id]) }))}
        />
      ) : (
        <main className="rk-scroll min-h-0 flex-1 overflow-y-auto px-4 py-6">
          <div className="mx-auto max-w-2xl">
            {tab === "today" ? (
              <ShopToday
                actions={actions.data}
                failed={actions.isError}
                onRetry={() => void actions.refetch()}
                channels={channels.data}
                onOpenChat={openChat}
                onOpenCare={(channel) => setParams({ tab: "care", channel })}
                answers={answers}
                onAnswer={(id, answer) => setAnswers((now) => ({ ...now, [id]: answer }))}
              />
            ) : tab === "care" ? (
              <ShopCare
                channels={channels.data}
                chosen={params.get("channel")}
                onChoose={(channel) => setParams({ tab: "care", channel }, { replace: true })}
                edits={edits}
                onEdit={(id, update) =>
                  setEdits((now) => ({ ...now, [id]: update(now[id] ?? {}) }))
                }
              />
            ) : (
              <ShopPages channels={channels.data} />
            )}
          </div>
        </main>
      )}
    </div>
  );
}
