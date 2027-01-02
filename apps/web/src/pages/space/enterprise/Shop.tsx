// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { Trans, useLingui } from "@lingui/react/macro";
import type { CustomerCare } from "@rakazo/contracts";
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
  Field,
  FieldLabel,
  SectionHeading,
  Spinner,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, Store } from "lucide-react";
import { useId, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { Notice } from "../../../components/Notice";
import { WindowChrome } from "../../../components/WindowChrome";
import { useQueryUserId, useSave, useSpaceQueries } from "../../../lib/query/query";
import { useAppRail } from "../../shell/app-rail";
import { BotChanged } from "./shop/bot-changed";
import { ShopCare } from "./shop/care";
import { useChannelNames } from "./shop/channel-names";
import type { ReplyDraft } from "./shop/customer-chats";
import { CustomerChats } from "./shop/customer-chats";
import { ShopPages } from "./shop/pages";
import { shopAnswering, waitingCount } from "./shop/shop-status";
import { ShopTour, shopTourSeen } from "./shop/shop-tour";
import type { Answer } from "./shop/today";
import { ShopToday } from "./shop/today";

const TABS = ["today", "chats", "care", "pages"] as const;
type Tab = (typeof TABS)[number];

/** The owner's shop: what waits for them, their customers, and what each bot may do for one. */
export function ShopPage() {
  const { t } = useLingui();
  const location = useLocation();
  const userId = useQueryUserId();
  const [toured, setToured] = useState(() => !location.state?.tour && shopTourSeen(userId));
  const switchId = useId();
  const rail = useAppRail();
  const queries = useSpaceQueries();
  const [params, setParams] = useSearchParams();
  const channels = useQuery(queries.messaging.customers.channels.queryOptions());
  const actions = useQuery({
    ...queries.messaging.customers.actions.queryOptions(),
    refetchOnWindowFocus: "always",
  });
  const bots = useQuery(queries.bots.list.queryOptions());
  // Kept here so that looking at another tab loses nothing.
  const [edits, setEdits] = useState<Record<string, Partial<CustomerCare>>>({});
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [drafts, setDrafts] = useState<Record<string, ReplyDraft>>({});
  const nameOf = useChannelNames(channels.data ?? []);
  const { editable, silent, answering, allOff } = shopAnswering(channels.data ?? []);
  const off = silent.filter(({ botChanged }) => !botChanged);
  const answer = useSave({
    save: (on: boolean, client) => client.messaging.customers.setAnswering({ on }),
    write: (saved, _, set) => set(queries.messaging.customers.channels.queryKey(), () => saved),
    stale: [queries.messaging.customers.key()],
    // An unsaved choice of who the bot answers was made for how it was before.
    onSaved: () =>
      setEdits((now) =>
        Object.fromEntries(Object.entries(now).map(([id, { replies: _, ...rest }]) => [id, rest])),
      ),
    failed: t`Could not save`,
  });
  const waiting = waitingCount(actions.data ?? []);
  const chatId = params.get("chat");
  const asked = TABS.find(
    (name) => name === params.get("tab") && (name !== "care" || editable.length > 0),
  );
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
        <Tabs
          // On a phone the tabs take a row of their own, under the title and the switch.
          className="max-md:order-last max-md:w-full"
          value={tab}
          onValueChange={(next) => setParams({ tab: next as Tab })}
        >
          <TabsList
            aria-label={t`Shop`}
            data-testid="shop-tabs"
            className="max-md:w-full max-md:group-data-horizontal/tabs:h-auto max-md:[&_[role=tab]]:flex-auto max-md:[&_[role=tab]]:px-1 max-md:[&_[role=tab]]:text-body-sm"
          >
            <TabsTrigger value="today" data-tab="today">
              <Trans>Today</Trans>
              {waiting ? <Badge>{waiting}</Badge> : null}
            </TabsTrigger>
            <TabsTrigger value="chats" data-tab="chats">
              <Trans>Customers</Trans>
            </TabsTrigger>
            {editable.length ? (
              <TabsTrigger value="care" data-tab="care">
                <Trans>Care</Trans>
              </TabsTrigger>
            ) : null}
            <TabsTrigger value="pages" data-tab="pages">
              <Trans>Pages</Trans>
            </TabsTrigger>
          </TabsList>
        </Tabs>
        {editable.length ? (
          <Field
            orientation="horizontal"
            className="ms-auto w-fit gap-2"
            data-testid="shop-answering"
          >
            <FieldLabel htmlFor={switchId} className="font-normal">
              <Trans>Bot answers customers</Trans>
            </FieldLabel>
            <Switch
              id={switchId}
              checked={answering}
              disabled={answer.pending}
              onCheckedChange={(on) => answer.run(on)}
            />
          </Field>
        ) : null}
      </header>
      {silent
        .filter(({ botChanged, connected }) => botChanged && connected)
        .map((channel) => (
          <BotChanged key={channel.id} channel={channel} name={nameOf(channel)} />
        ))}
      {off.length ? (
        <Notice tone="warning" className="mx-4 mt-4">
          {!allOff ? (
            <Trans>The bot is off only on: {off.map(nameOf).join(", ")}.</Trans>
          ) : (
            <Trans>The bot is off and answers no customers. You answer them yourself.</Trans>
          )}{" "}
          <Button
            variant="link"
            size="xs"
            disabled={answer.pending}
            onClick={() => answer.run(true)}
          >
            <Trans>Switch it on</Trans>
          </Button>
        </Notice>
      ) : null}
      {channels.isPending ? (
        <div className="grid flex-1 place-items-center">
          <Spinner className="size-5" aria-label={t`Loading your shop…`} />
        </div>
      ) : channels.isLoadingError ? (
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
          channels={channels.data}
          openId={chatId}
          onOpen={openChat}
          drafts={drafts}
          onDraft={(id, update) => setDrafts((now) => ({ ...now, [id]: update(now[id]) }))}
        />
      ) : tab === "pages" ? (
        <main className="min-h-0 flex-1">
          <ShopPages channels={channels.data} />
        </main>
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
            ) : (
              <ShopCare
                channels={editable}
                chosen={params.get("channel")}
                onChoose={(channel) => setParams({ tab: "care", channel }, { replace: true })}
                edits={edits}
                onEdit={(id, update) =>
                  setEdits((now) => ({ ...now, [id]: update(now[id] ?? {}) }))
                }
              />
            )}
          </div>
        </main>
      )}
      {channels.data?.length && !chatId && !toured ? (
        <ShopTour
          canEditCare={editable.length > 0}
          guide={bots.data?.find(({ id }) => id === channels.data[0]?.botId)}
          onTab={(next) => setParams({ tab: next }, { replace: true })}
          onClose={() => {
            shopTourSeen(userId, true);
            setToured(true);
            setParams({ tab: "today" }, { replace: true });
          }}
        />
      ) : null}
    </div>
  );
}
