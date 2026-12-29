import { Trans, useLingui } from "@lingui/react/macro";
import { ChatMarkdown } from "@rakazo/chat-ui/web";
import type { CustomerChat, CustomerMessage, MessageBlock } from "@rakazo/contracts";
import { CUSTOMER_REPLY_MAX } from "@rakazo/contracts";
import { copyableMessageText, messagingProviderName } from "@rakazo/core";
import {
  Badge,
  BotAvatar,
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
  Textarea,
} from "@rakazo/ui-web";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ChevronLeft, Hand, Store } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArtifactFileCard } from "../../components/messages/ArtifactFileCard";
import { Notice } from "../../components/Notice";
import { WindowChrome } from "../../components/WindowChrome";
import { formatRelativeTime } from "../../lib/locale/relative-time";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { ZaloIcon } from "../plugins/zalo-view";
import { useAppRail } from "../shell/app-rail";

/** Every customer who wrote to a bot from outside, and who answers each of them. */
export function CustomersPage() {
  const { t } = useLingui();
  const rail = useAppRail();
  const queries = useSpaceQueries();
  const [params, setParams] = useSearchParams();
  const chats = useQuery({
    ...queries.messaging.customers.list.queryOptions(),
    refetchOnWindowFocus: "always",
  });
  const open = chats.data?.find(({ id }) => id === params.get("chat"));
  const show = (id?: string) => setParams(id ? { chat: id } : {}, { replace: !id });

  return (
    <div
      data-testid="customers-page"
      className="flex h-dvh min-w-0 flex-col overflow-hidden bg-background text-foreground"
    >
      {!rail ? <WindowChrome /> : null}
      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[320px_minmax(0,1fr)]">
        <section
          className={cn(
            "min-h-0 flex-col border-e border-border bg-sidebar",
            open ? "hidden md:flex" : "flex",
          )}
        >
          <header className="flex items-center gap-2 px-3 py-3">
            <Link
              to="/app"
              className={buttonVariants({ variant: "ghost", size: "icon" })}
              aria-label={t`Back to chats`}
            >
              <ChevronLeft />
            </Link>
            <SectionHeading as="h1" variant="heading">
              <Trans>Customers</Trans>
            </SectionHeading>
          </header>
          <div className="rk-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            {chats.isPending ? (
              <div className="grid place-items-center py-10">
                <Spinner className="size-5" aria-label={t`Loading customers…`} />
              </div>
            ) : chats.isError ? (
              <p role="alert" className="p-3 text-body text-muted-foreground">
                <Trans>Could not load your customers right now.</Trans>
              </p>
            ) : chats.data.length === 0 ? (
              <Empty className="py-10">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Store />
                  </EmptyMedia>
                  <EmptyTitle>
                    <Trans>No customers yet</Trans>
                  </EmptyTitle>
                  <EmptyDescription>
                    <Trans>When someone writes to your shop on Zalo, the chat shows here.</Trans>
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ul className="flex flex-col gap-0.5" aria-label={t`Customers`}>
                {chats.data.map((chat) => (
                  <li key={chat.id}>
                    <CustomerRow
                      chat={chat}
                      active={chat.id === open?.id}
                      onOpen={() => show(chat.id)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
        <section className={cn("min-h-0 min-w-0 flex-col", open ? "flex" : "hidden md:flex")}>
          {open ? (
            <CustomerThread key={open.id} chat={open} onBack={() => show()} />
          ) : (
            <div className="grid flex-1 place-items-center p-6 text-body text-muted-foreground">
              <Trans>Choose a customer to read the chat.</Trans>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

const isZalo = (chat: CustomerChat) => chat.provider.startsWith("zalo");

function useCustomerName() {
  const { t } = useLingui();
  return (chat: CustomerChat) => chat.name || t`Customer`;
}

function CustomerRow({
  chat,
  active,
  onOpen,
}: {
  chat: CustomerChat;
  active: boolean;
  onOpen: () => void;
}) {
  const nameOf = useCustomerName();
  return (
    <button
      type="button"
      aria-current={active ? "true" : undefined}
      data-testid="customer-row"
      onClick={onOpen}
      className={cn(
        "flex w-full min-w-0 items-center gap-3 rounded-xl px-2.5 py-2.5 text-start transition-colors",
        active ? "bg-accent" : "hover:bg-accent/50",
      )}
    >
      {isZalo(chat) ? (
        <ZaloIcon className="size-9 rounded-xl text-label" />
      ) : (
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent">
          <Store className="size-4" aria-hidden="true" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className={cn("truncate text-body", chat.unread ? "font-semibold" : "font-medium")}>
            {nameOf(chat)}
          </span>
          <span className="shrink-0 text-label text-muted-foreground">
            {formatRelativeTime(chat.updatedAt)}
          </span>
        </span>
        <span className="flex items-center gap-1.5 text-body-sm text-muted-foreground">
          {chat.paused ? (
            <Badge variant="secondary" className="shrink-0">
              <Trans>You answer</Trans>
            </Badge>
          ) : null}
          <span className="truncate">{chat.preview}</span>
          {chat.unread ? (
            <span className="ms-auto size-2 shrink-0 rounded-full bg-primary">
              <span className="sr-only">
                <Trans>Unread</Trans>
              </span>
            </span>
          ) : null}
        </span>
      </span>
    </button>
  );
}

function CustomerThread({ chat, onBack }: { chat: CustomerChat; onBack: () => void }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const nameOf = useCustomerName();
  const { botName } = chat;
  const bot = useQuery(queries.bots.list.queryOptions()).data?.find(({ id }) => id === chat.botId);
  const pages = useInfiniteQuery(
    queries.messaging.customers.messages.infiniteOptions({
      input: (before: number | undefined) => ({
        chatId: chat.id,
        ...(before === undefined ? {} : { before }),
      }),
      initialPageParam: undefined as number | undefined,
      getNextPageParam: (page) => page.olderCursor ?? undefined,
      // A slow send settles without a new message to announce it.
      refetchInterval: ({ state }) =>
        state.data?.pages[0]?.messages.some(({ delivery }) => delivery === "sending")
          ? 5_000
          : false,
    }),
  );
  const pause = useSave({
    save: (paused: boolean, client) =>
      client.messaging.customers.setPaused({ chatId: chat.id, paused }),
    stale: [queries.messaging.customers.list.key()],
    failed: t`Could not change who answers`,
  });
  const messages = (pages.data?.pages ?? []).toReversed().flatMap((page) => page.messages);
  const newest = messages.at(-1)?.id;
  const end = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (newest) end.current?.scrollIntoView({ block: "end" });
  }, [newest]);
  // A new message re-reads the open page, which also marks it read.
  const { refetch, isPending } = pages;
  const seen = useRef(chat.updatedAt);
  useLayoutEffect(() => {
    if (isPending || seen.current === chat.updatedAt) return;
    seen.current = chat.updatedAt;
    void refetch();
  }, [chat.updatedAt, isPending, refetch]);

  return (
    <>
      <header className="flex items-center gap-3 border-b border-border px-4 py-3">
        <Button
          variant="ghost"
          size="icon"
          className="-ms-2 md:hidden"
          aria-label={t`Back to customers`}
          onClick={onBack}
        >
          <ChevronLeft />
        </Button>
        <div className="min-w-0 flex-1">
          <SectionHeading as="h2" className="truncate">
            {nameOf(chat)}
          </SectionHeading>
          <p className="truncate text-body-sm text-muted-foreground">
            {isZalo(chat) ? "Zalo" : messagingProviderName(chat.provider)}
          </p>
        </div>
      </header>
      <div
        data-testid="customer-messages"
        className="rk-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4"
      >
        {pages.isPending ? (
          <div className="grid place-items-center py-10">
            <Spinner className="size-5" aria-label={t`Loading messages…`} />
          </div>
        ) : pages.isError ? (
          <p role="alert" className="text-body text-muted-foreground">
            <Trans>Could not load this chat.</Trans>{" "}
            <Button variant="link" size="xs" onClick={() => void refetch()}>
              <Trans>Retry</Trans>
            </Button>
          </p>
        ) : (
          <div className="mx-auto flex max-w-2xl flex-col gap-2.5">
            {pages.hasNextPage ? (
              <Button
                variant="secondary"
                size="sm"
                className="self-center"
                disabled={pages.isFetchingNextPage}
                onClick={() => void pages.fetchNextPage()}
              >
                <Trans>Load earlier messages</Trans>
              </Button>
            ) : null}
            {messages.map((message) => (
              <MessageBubble key={message.id} message={message} botId={chat.botId} />
            ))}
            <div ref={end} />
          </div>
        )}
      </div>
      <footer
        data-testid="customer-answering"
        className="flex flex-wrap items-center gap-3 border-t border-border bg-sidebar px-4 py-3"
      >
        {chat.paused ? <ReplyBox chat={chat} /> : null}
        {chat.paused ? (
          <Hand className="size-5 shrink-0 text-warning" aria-hidden="true" />
        ) : (
          <BotAvatar
            color={bot?.color ?? ""}
            avatarSet={bot?.avatarSet}
            identity={chat.botId}
            size={28}
          />
        )}
        <p role="status" className="min-w-0 flex-1 text-body">
          {chat.paused ? (
            <Trans>You are answering this customer. {botName} is resting.</Trans>
          ) : (
            <Trans>{botName} is answering this customer.</Trans>
          )}
        </p>
        <Button
          variant={chat.paused ? "default" : "secondary"}
          disabled={pause.pending}
          onClick={() => pause.run(!chat.paused)}
        >
          {chat.paused ? <Trans>Let the bot answer again</Trans> : <Trans>I will answer</Trans>}
        </Button>
      </footer>
    </>
  );
}

/** The person's own words to the customer. A lost answer is sent again under the same nonce. */
function ReplyBox({ chat }: { chat: CustomerChat }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [text, setText] = useState("");
  const nonce = useRef(crypto.randomUUID());
  const name = useCustomerName()(chat);
  const send = useSave({
    save: (words: string, client) =>
      client.messaging.customers.reply({ chatId: chat.id, text: words, nonce: nonce.current }),
    stale: [queries.messaging.customers.key()],
    onSaved: () => {
      nonce.current = crypto.randomUUID();
      setText("");
    },
    failed: t`Could not send. Try again.`,
  });
  const words = text.trim();
  const submit = () => {
    if (words && !send.pending) send.run(words);
  };
  return (
    <form
      className="flex w-full items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Textarea
        aria-label={t`Write to ${name}`}
        placeholder={t`Write to ${name}`}
        className="max-h-40 min-h-11 flex-1 resize-none bg-background"
        rows={1}
        maxLength={CUSTOMER_REPLY_MAX}
        value={text}
        disabled={send.pending}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          submit();
        }}
      />
      <Button type="submit" size="lg" disabled={!words || send.pending}>
        {send.pending ? <Trans>Sending…</Trans> : <Trans>Send</Trans>}
      </Button>
    </form>
  );
}

function MessageBubble({ message, botId }: { message: CustomerMessage; botId: string }) {
  const fromBot = message.from === "bot";
  const own = message.from !== "customer";
  const files = message.blocks.filter(
    (block): block is Extract<MessageBlock, { kind: "file" }> => block.kind === "file",
  );
  const text = message.blocks
    .map((block) =>
      block.kind === "channel_message" || block.kind === "text" ? block.text : undefined,
    )
    .filter(Boolean)
    .join("\n\n");
  const other = text || files.length ? "" : copyableMessageText(message);
  if (!text && !files.length && !other) return null;
  return (
    <div
      data-from={message.from}
      className={cn("flex flex-col gap-1", own ? "items-end" : "items-start")}
    >
      {message.from === "shop" || message.sender ? (
        <span className="px-1 text-label text-muted-foreground">
          {message.from === "shop" ? <Trans>You</Trans> : message.sender}
        </span>
      ) : null}
      {text || other ? (
        <div
          className={cn(
            "max-w-[85%] break-words rounded-2xl px-3.5 py-2 text-body",
            own ? "rounded-ee-sm" : "rounded-es-sm border border-border bg-card",
            fromBot && "bg-accent",
            message.from === "shop" && "bg-primary text-primary-foreground",
          )}
        >
          {fromBot && text ? (
            <ChatMarkdown>{text}</ChatMarkdown>
          ) : (
            <span className="whitespace-pre-wrap">{text || other}</span>
          )}
        </div>
      ) : null}
      <DeliveryNote delivery={message.delivery} />
      {files.map((file) => (
        <ArtifactFileCard
          key={file.artifactId}
          target={{ botId }}
          artifactId={file.artifactId}
          name={file.name}
          mimeType={file.mimeType}
          size={file.size}
        />
      ))}
    </div>
  );
}

/** Says when words did not reach the customer; words that did need no mark. */
function DeliveryNote({ delivery }: { delivery: CustomerMessage["delivery"] }) {
  if (delivery === undefined || delivery === "sent") return null;
  if (delivery === "sending")
    return (
      <span role="status" className="px-1 text-label text-muted-foreground">
        <Trans>Sending…</Trans>
      </span>
    );
  return (
    <Notice tone={delivery === "failed" ? "error" : "warning"}>
      {delivery === "failed" ? (
        <Trans>Not sent. The customer has not seen this.</Trans>
      ) : (
        <Trans>May not have arrived. Check the chat in its own app.</Trans>
      )}
    </Notice>
  );
}
