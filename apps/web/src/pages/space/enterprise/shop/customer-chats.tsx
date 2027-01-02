// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { Trans, useLingui } from "@lingui/react/macro";
import { ChatMarkdown } from "@rakazo/chat-ui/web";
import type {
  CustomerChannel,
  CustomerChat,
  CustomerMessage,
  MessageBlock,
} from "@rakazo/contracts";
import {
  CUSTOMER_ABOUT_MAX,
  CUSTOMER_REPLY_FILES_MAX,
  CUSTOMER_REPLY_MAX,
} from "@rakazo/contracts";
import { copyableMessageText, formatFileSize, refreshQueriesAfterInFlight } from "@rakazo/core";
import {
  Badge,
  BotAvatar,
  Button,
  Checkbox,
  cn,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  OptionSelect,
  SectionHeading,
  Spinner,
  Textarea,
  ToggleGroup,
  ToggleGroupItem,
  toast,
} from "@rakazo/ui-web";
import type { QueryFilters } from "@tanstack/react-query";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, Hand, Paperclip, Store, Users, X } from "lucide-react";
import type { ReactNode } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArtifactFileCard } from "../../../../components/messages/ArtifactFileCard";
import { Notice } from "../../../../components/Notice";
import { pageInUse } from "../../../../lib/chat/auto-read";
import { formatRelativeTime } from "../../../../lib/locale/relative-time";
import { uploadArtifactFile } from "../../../../lib/pages/artifact-open";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";
import { selectedSpaceId } from "../../../../lib/query/rpc";
import { useBoundSpaceId } from "../../../../lib/query/space-rpc";
import { useEventListener } from "../../../../lib/use-event-listener";
import { ZaloIcon } from "../../../plugins/enterprise/zalo-view";
import { useChannelNames } from "./channel-names";
import { ChatPicture } from "./chat-picture";
import { customerUploadMaxBytes } from "./customer-attachment-limit";
import { decideCustomers, whoAnswers } from "./shop-status";

/** What the owner is writing to one customer; the same nonce never sends twice. */
export type ReplyDraft = { text: string; files: { id: string; name: string }[]; nonce: string };
const emptyDraft = (): ReplyDraft => ({ text: "", files: [], nonce: crypto.randomUUID() });
type ReplyDraftProps = {
  draft: ReplyDraft | undefined;
  onDraft: (update: (draft: ReplyDraft | undefined) => ReplyDraft) => void;
};

/** Every customer who wrote to a bot from outside, and who answers each of them. */
export function CustomerChats({
  channels,
  openId,
  onOpen,
  drafts,
  onDraft,
}: {
  channels: CustomerChannel[];
  openId: string | null;
  onOpen: (id?: string) => void;
  drafts: Record<string, ReplyDraft>;
  onDraft: (id: string, update: (draft: ReplyDraft | undefined) => ReplyDraft) => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const chats = useQuery({
    ...queries.messaging.customers.list.queryOptions(),
    refetchOnWindowFocus: "always",
  });
  const recent = chats.data?.find(({ id }) => id === openId);
  const lookup = useQuery({
    ...queries.messaging.customers.list.queryOptions({
      input: openId ? { chatId: openId } : undefined,
    }),
    enabled: Boolean(openId && chats.isSuccess && !recent),
    refetchOnWindowFocus: "always",
  });
  const open = recent ?? lookup.data?.find(({ id }) => id === openId);
  // A chat already on screen stays there when reading the list again fails.
  const inChat = Boolean(open || (openId && !chats.isError));
  const nameOf = useChannelNames(channels);
  const all = chats.data ?? [];
  const people = new Map(
    all.map(({ accountOwner }) => [accountOwner.id, accountOwner.name || t`Shop`]),
  );
  const [person, setPerson] = useState("");
  const [only, setOnly] = useState("");
  const accountOf = (chat: CustomerChat) => nameOf({ id: chat.channelId, provider: chat.provider });
  const accountLabel = (chat: CustomerChat) =>
    people.size > 1 ? (
      <span className="flex min-w-0 gap-2">
        <span className="truncate font-medium">{chat.accountOwner.name || t`Shop`}</span>
        <span className="truncate">{accountOf(chat)}</span>
      </span>
    ) : (
      accountOf(chat)
    );
  const scoped = people.has(person) ? all.filter((chat) => chat.accountOwner.id === person) : all;
  const accounts = new Map(scoped.map((chat) => [chat.channelId, accountOf(chat)]));
  const ofAccount = accounts.has(only) ? scoped.filter((chat) => chat.channelId === only) : scoped;
  const fresh = ofAccount.filter(({ isNew }) => isNew);
  const [view, setView] = useState<View>("all");
  // The last new person decided about leaves nothing to look at there.
  const shownView = view === "new" && fresh.length === 0 ? "all" : view;
  const shown = ofAccount.filter((chat) => inView(chat, shownView));
  // Everyone new is meant until the person takes someone out.
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const picked = fresh.filter(({ id, shopOff }) => !left.has(id) && !shopOff);
  const decide = useSave({
    save: (paused: boolean, client) =>
      decideCustomers(picked, (chatId) => client.messaging.customers.setPaused({ chatId, paused })),
    stale: [queries.messaging.customers.key()],
    onSaved: ({ changed, total }) => {
      if (changed === total) setLeft(new Set());
      else
        toast.error(
          t`Confirmed changes for ${changed} of ${total} customers. Check who still needs an answer.`,
        );
    },
  });
  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[320px_minmax(0,1fr)]">
      <section
        className={cn(
          "rk-scroll min-h-0 overflow-y-auto border-e border-border bg-sidebar px-2 py-3",
          inChat && "hidden md:block",
        )}
      >
        {openId && !inChat ? (
          <Button variant="ghost" size="sm" className="mb-2 md:hidden" onClick={() => onOpen()}>
            <ChevronLeft />
            <Trans>Back to customers</Trans>
          </Button>
        ) : null}
        {chats.isPending ? (
          <div className="grid place-items-center py-10">
            <Spinner className="size-5" aria-label={t`Loading customers…`} />
          </div>
        ) : chats.isError ? (
          <p role="alert" className="p-3 text-body text-muted-foreground">
            <Trans>Could not load your customers right now.</Trans>{" "}
            <Button variant="link" size="xs" onClick={() => void chats.refetch()}>
              <Trans>Retry</Trans>
            </Button>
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
                <Trans>When someone writes to your shop, the chat shows here.</Trans>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            {people.size > 1 ? (
              <div className="mb-2 px-1">
                <OptionSelect
                  aria-label={t`Person in charge`}
                  value={people.has(person) ? person : ""}
                  options={[
                    { value: "", label: t`Everyone` },
                    ...[...people].map(([value, label]) => ({ value, label })),
                  ]}
                  onValueChange={(value) => {
                    setPerson(value);
                    setOnly("");
                  }}
                />
              </div>
            ) : null}
            {accounts.size > 1 ? (
              <div className="mb-2 px-1">
                <OptionSelect
                  aria-label={t`Account`}
                  value={accounts.has(only) ? only : ""}
                  options={[
                    { value: "", label: t`Every account` },
                    ...[...accounts].map(([value, label]) => ({ value, label })),
                  ]}
                  onValueChange={setOnly}
                />
              </div>
            ) : null}
            <ToggleGroup
              size="sm"
              spacing={1}
              className="mb-2 flex-wrap px-1"
              aria-label={t`Show`}
              value={[shownView]}
              onValueChange={([next]) => {
                if (next) setView(next as View);
              }}
            >
              <ToggleGroupItem value="all">
                <Trans>All</Trans>
              </ToggleGroupItem>
              {fresh.length ? (
                <ToggleGroupItem value="new">
                  <Trans>New ({fresh.length})</Trans>
                </ToggleGroupItem>
              ) : null}
              <ToggleGroupItem value="bot">
                <Trans>Bot replies</Trans>
              </ToggleGroupItem>
              <ToggleGroupItem value="me">
                <Trans>I reply</Trans>
              </ToggleGroupItem>
            </ToggleGroup>
            {shownView === "new" ? (
              <div
                data-testid="customers-decide"
                className="mb-2 space-y-2 rounded-xl border border-border bg-card p-3"
              >
                <p className="text-body-sm">
                  <Trans>Who answers the people you picked?</Trans>
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={!picked.length || decide.pending}
                    onClick={() => decide.run(false)}
                  >
                    <Trans>Bot replies ({picked.length})</Trans>
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!picked.length || decide.pending}
                    onClick={() => decide.run(true)}
                  >
                    <Trans>I reply</Trans>
                  </Button>
                </div>
              </div>
            ) : null}
            {shown.length ? null : (
              <p className="p-3 text-body-sm text-muted-foreground">
                <Trans>Nobody here right now.</Trans>
              </p>
            )}
            <ul className="flex flex-col gap-0.5" aria-label={t`Customers`}>
              {shown.map((chat) => (
                <li key={chat.id} className="flex items-center gap-1">
                  {shownView === "new" ? (
                    <Checkbox
                      className="ms-1.5"
                      aria-label={t`Pick ${chat.name || chat.preview}`}
                      checked={!left.has(chat.id) && !chat.shopOff}
                      disabled={chat.shopOff || decide.pending}
                      onCheckedChange={(on) =>
                        setLeft((now) => {
                          const next = new Set(now);
                          if (on === true) next.delete(chat.id);
                          else next.add(chat.id);
                          return next;
                        })
                      }
                    />
                  ) : null}
                  <CustomerRow
                    chat={chat}
                    account={people.size > 1 || accounts.size > 1 ? accountLabel(chat) : null}
                    active={chat.id === open?.id}
                    onOpen={() => onOpen(chat.id)}
                  />
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <section className={cn("min-h-0 min-w-0 flex-col", inChat ? "flex" : "hidden md:flex")}>
        {open ? (
          <CustomerThread
            key={open.id}
            chat={open}
            channel={channels.find(({ id }) => id === open.channelId)}
            account={accountLabel(open)}
            onBack={() => onOpen()}
            draft={drafts[open.id]}
            onDraft={(update) => onDraft(open.id, update)}
          />
        ) : (
          <div className="grid flex-1 place-items-center p-6 text-body text-muted-foreground">
            {inChat ? (
              <div className="space-y-3">
                <Button variant="ghost" size="sm" className="md:hidden" onClick={() => onOpen()}>
                  <ChevronLeft />
                  <Trans>Back to customers</Trans>
                </Button>
                {chats.isPending || lookup.isPending ? (
                  <Spinner className="size-5" aria-label={t`Loading customers…`} />
                ) : lookup.isError ? (
                  <p role="alert">
                    <Trans>Could not load this chat.</Trans>{" "}
                    <Button variant="link" size="xs" onClick={() => void lookup.refetch()}>
                      <Trans>Retry</Trans>
                    </Button>
                  </p>
                ) : (
                  <p role="status">
                    <Trans>This customer chat is no longer available.</Trans>
                  </p>
                )}
              </div>
            ) : (
              <Trans>Choose a customer to read the chat.</Trans>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

type View = "all" | "new" | "bot" | "me";
function inView(chat: CustomerChat, view: View) {
  if (view === "all") return true;
  if (view === "new" || chat.isNew) return view === "new" && chat.isNew;
  return (view === "me") === (chat.paused || chat.shopOff);
}

const isZalo = (chat: CustomerChat) => chat.provider.startsWith("zalo");

function useCustomerName() {
  const { t } = useLingui();
  return (chat: CustomerChat) => chat.name || (chat.group ? t`Group chat` : t`Customer`);
}

function CustomerRow({
  chat,
  account,
  active,
  onOpen,
}: {
  chat: CustomerChat;
  account: ReactNode;
  active: boolean;
  onOpen: () => void;
}) {
  const { t } = useLingui();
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
        {account ? (
          <span className="block truncate text-label text-muted-foreground">{account}</span>
        ) : null}
        <span className="flex items-center gap-1.5 text-body-sm text-muted-foreground">
          {chat.group ? <Users className="size-3.5 shrink-0" aria-label={t`Group chat`} /> : null}
          {chat.isNew ? (
            <Badge className="shrink-0">
              <Trans>New</Trans>
            </Badge>
          ) : chat.paused ? (
            <Badge variant="secondary" className="shrink-0">
              <Trans>You answer</Trans>
            </Badge>
          ) : null}
          {chat.note ? (
            <Badge variant="outline" className="shrink-0">
              {chat.note.label}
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

function CustomerThread({
  chat,
  channel,
  account,
  onBack,
  draft,
  onDraft,
}: ReplyDraftProps & {
  chat: CustomerChat;
  channel: CustomerChannel | undefined;
  account: ReactNode;
  onBack: () => void;
}) {
  const answering = whoAnswers(chat, channel);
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
      refetchOnWindowFocus: "always",
      // A slow send settles without a new message to announce it.
      refetchInterval: ({ state }) =>
        pageInUse() && state.data?.pages[0]?.messages.some(({ delivery }) => delivery === "sending")
          ? 5_000
          : false,
    }),
  );
  // What arrived while another window had the focus was left unread.
  const queryClient = useQueryClient();
  useEventListener(
    window,
    "focus",
    () =>
      void refreshQueriesAfterInFlight<QueryFilters>(queryClient, {
        queryKey: queries.messaging.customers.messages.key(),
      }),
  );
  const pause = useSave({
    save: (paused: boolean, client) =>
      client.messaging.customers.setPaused({ chatId: chat.id, paused }),
    stale: [queries.messaging.customers.key()],
    failed: t`Could not change who answers`,
  });
  const messages = (pages.data?.pages ?? []).toReversed().flatMap((page) => page.messages);
  const newest = messages.at(-1)?.id;
  const end = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (newest) end.current?.scrollIntoView({ block: "end" });
  }, [newest]);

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
          <p className="truncate text-body-sm text-muted-foreground">{account}</p>
          {chat.group && answering === "auto" ? (
            <p className="truncate text-body-sm text-muted-foreground">
              <Trans>Group. The bot answers when someone calls its name.</Trans>
            </p>
          ) : null}
        </div>
        <ToggleGroup
          variant="segmented"
          size="sm"
          spacing={1}
          className="shrink-0"
          aria-label={t`Who answers ${nameOf(chat)}`}
          data-testid="customer-answers"
          value={chat.isNew ? [] : [chat.paused || chat.shopOff ? "me" : "bot"]}
          disabled={pause.pending || chat.shopOff}
          onValueChange={([next]) => {
            if (next) pause.run(next === "me");
          }}
        >
          <ToggleGroupItem value="bot">
            <Trans>Bot replies</Trans>
          </ToggleGroupItem>
          <ToggleGroupItem value="me">
            <Trans>I reply</Trans>
          </ToggleGroupItem>
        </ToggleGroup>
      </header>
      <About chat={chat} />
      {chat.note ? (
        <p
          data-testid="customer-note"
          className="border-b border-border bg-sidebar px-4 py-2 text-body-sm text-muted-foreground"
          dir="auto"
        >
          {chat.note.need}
          {chat.note.nextStep ? ` → ${chat.note.nextStep}` : ""}
        </p>
      ) : null}
      <div
        data-testid="customer-messages"
        className="rk-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4"
      >
        {pages.isPending ? (
          <div className="grid place-items-center py-10">
            <Spinner className="size-5" aria-label={t`Loading messages…`} />
          </div>
        ) : pages.isLoadingError ? (
          <p role="alert" className="text-body text-muted-foreground">
            <Trans>Could not load this chat.</Trans>{" "}
            <Button variant="link" size="xs" onClick={() => void pages.refetch()}>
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
              <MessageBubble key={message.id} message={message} chat={chat} />
            ))}
            <div ref={end} />
          </div>
        )}
      </div>
      {pages.isError && !pages.isLoadingError ? (
        <Notice tone="warning" className="mx-4 mb-3">
          <Trans>Some messages could not be loaded.</Trans>{" "}
          <Button variant="link" size="xs" onClick={() => void pages.refetch()}>
            <Trans>Retry</Trans>
          </Button>
        </Notice>
      ) : null}
      <footer
        data-testid="customer-answering"
        className="flex flex-wrap items-center gap-3 border-t border-border bg-sidebar px-4 py-3"
      >
        {chat.paused || chat.shopOff ? (
          <ReplyBox chat={chat} draft={draft} onDraft={onDraft} />
        ) : null}
        {chat.paused || chat.shopOff ? (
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
          {answering === "disconnected" ? (
            <>
              <Trans>This account is disconnected. Nobody can reply here.</Trans>{" "}
              <Link
                to={isZalo(chat) ? "/app?integrations=zalo" : "/app?settings=messaging"}
                className="underline underline-offset-4"
              >
                <Trans>Connect it</Trans>
              </Link>
            </>
          ) : answering === "changed" ? (
            <Trans>
              The bot or its connection was changed, so {botName} does not answer here until replies
              are turned on. You answer.
            </Trans>
          ) : answering === "off" ? (
            <Trans>{botName} is switched off for this account. You answer.</Trans>
          ) : answering === "new" ? (
            <Trans>New person. {botName} waits until you choose who answers.</Trans>
          ) : answering === "owner" ? (
            <Trans>You are answering. {botName} is resting.</Trans>
          ) : answering === "review" ? (
            <>
              <Trans>{botName} drafts replies. You review and send each one.</Trans>{" "}
              <Link to="?tab=today" className="underline underline-offset-4">
                <Trans>Today</Trans>
              </Link>
            </>
          ) : (
            <Trans>{botName} is answering.</Trans>
          )}
        </p>
      </footer>
    </>
  );
}

/** What the bot should know about this one customer, in the owner's words. */
function About({ chat }: { chat: CustomerChat }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [text, setText] = useState<string | null>(null);
  const { botName } = chat;
  const save = useSave({
    save: (about: string, client) =>
      client.messaging.customers.setAbout({ chatId: chat.id, about }),
    stale: [queries.messaging.customers.list.key()],
    onSaved: () => setText(null),
    failed: t`Could not save`,
  });
  if (text === null)
    return (
      <div className="flex items-start gap-3 border-b border-border px-4 py-2 text-body-sm">
        <p className="min-w-0 flex-1 whitespace-pre-wrap break-words" dir="auto">
          {chat.about ? (
            <>
              <span className="text-muted-foreground">
                <Trans>About this customer:</Trans>
              </span>{" "}
              {chat.about}
            </>
          ) : (
            <span className="text-muted-foreground">
              <Trans>Anything {botName} should know about this customer alone?</Trans>
            </span>
          )}
        </p>
        <Button variant="link" size="xs" onClick={() => setText(chat.about ?? "")}>
          {chat.about ? <Trans>Edit</Trans> : <Trans>Add</Trans>}
        </Button>
      </div>
    );
  return (
    <form
      className="space-y-2 border-b border-border px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        save.run(text.trim());
      }}
    >
      <Textarea
        autoFocus
        aria-label={t`About this customer`}
        placeholder={t`Example: wholesale customer, blue jacket 180.000 đ. Call her chị Lan.`}
        className="max-h-40 min-h-16 resize-none"
        maxLength={CUSTOMER_ABOUT_MAX}
        value={text}
        disabled={save.pending}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => setText(null)}>
          <Trans>Cancel</Trans>
        </Button>
        <Button type="submit" size="sm" disabled={save.pending}>
          <Trans>Save</Trans>
        </Button>
      </div>
    </form>
  );
}

/** The person's own words to the customer. A lost answer is sent again under the same nonce. */
function ReplyBox({
  chat,
  draft: kept,
  onDraft,
}: ReplyDraftProps & {
  chat: CustomerChat;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const { text, files } = kept ?? { text: "", files: [] };
  const change = (next: (draft: ReplyDraft) => Partial<ReplyDraft>) =>
    onDraft((now = emptyDraft()) => ({ ...now, ...next(now) }));
  const maxBytes = customerUploadMaxBytes();
  const boundSpaceId = useBoundSpaceId();
  const picker = useRef<HTMLInputElement>(null);
  const name = useCustomerName()(chat);
  const upload = useSave({
    save: async (file: File) => {
      const { id } = await uploadArtifactFile(
        { botId: chat.botId },
        file,
        {
          name: file.name,
          mimeType: file.type || "application/octet-stream",
          clientNonce: crypto.randomUUID(),
        },
        boundSpaceId === undefined ? selectedSpaceId() : boundSpaceId,
      );
      return { id, name: file.name };
    },
    onSaved: (file) => change((now) => ({ files: [...now.files, file] })),
    failed: t`Could not add this file`,
  });
  const send = useSave({
    save: ({ text: words, files: sent, nonce }: ReplyDraft, client) =>
      client.messaging.customers.reply({
        chatId: chat.id,
        text: words.trim(),
        ...(sent.length && { artifactIds: sent.map(({ id }) => id) }),
        nonce,
      }),
    stale: [queries.messaging.customers.key()],
    onSaved: () => onDraft(emptyDraft),
    failed: t`Could not send. Try again.`,
  });
  const words = text.trim();
  const ready = Boolean(words || files.length) && !send.pending && !upload.pending;
  const submit = () => {
    if (ready && kept) send.run(kept);
  };
  const full = files.length >= CUSTOMER_REPLY_FILES_MAX;
  return (
    <form
      className="w-full space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {files.length ? (
        <ul className="flex flex-wrap gap-2">
          {files.map((file) => (
            <li
              key={file.id}
              className="flex max-w-full items-center gap-1 rounded-xl border border-border bg-background ps-3 text-body-sm"
            >
              <span className="truncate">{file.name}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={send.pending}
                aria-label={t`Remove ${file.name}`}
                onClick={() =>
                  change((now) => ({ files: now.files.filter(({ id }) => id !== file.id) }))
                }
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex items-end gap-2">
        <input
          ref={picker}
          type="file"
          hidden
          data-testid="customer-file-input"
          onChange={(event) => {
            const [file] = event.target.files ?? [];
            event.target.value = "";
            if (file && file.size > maxBytes)
              toast.error(t`This file is too large. The most is ${formatFileSize(maxBytes)}.`);
            else if (file) upload.run(file);
          }}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-lg"
          disabled={full || send.pending || upload.pending}
          aria-label={t`Add a picture or file`}
          onClick={() => picker.current?.click()}
        >
          {upload.pending ? <Spinner /> : <Paperclip />}
        </Button>
        <Textarea
          aria-label={t`Write to ${name}`}
          placeholder={t`Write to ${name}`}
          className="max-h-40 min-h-11 flex-1 resize-none bg-background"
          rows={1}
          maxLength={CUSTOMER_REPLY_MAX}
          value={text}
          disabled={send.pending}
          onChange={(event) => {
            const { value } = event.target;
            change(() => ({ text: value }));
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            submit();
          }}
        />
        <Button type="submit" size="lg" disabled={!ready}>
          {send.pending ? <Trans>Sending…</Trans> : <Trans>Send</Trans>}
        </Button>
      </div>
    </form>
  );
}

function MessageBubble({ message, chat }: { message: CustomerMessage; chat: CustomerChat }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const { botId } = chat;
  const nonce = useRef(crypto.randomUUID());
  const [resent, setResent] = useState(false);
  const fromBot = message.from === "bot";
  const own = message.from !== "customer";
  const files = message.blocks.filter(
    (block): block is Extract<MessageBlock, { kind: "file" }> => block.kind === "file",
  );
  const pictures = message.blocks.flatMap((block) =>
    block.kind === "image" ? [block.artifactId] : [],
  );
  const text = message.blocks
    .map((block) =>
      block.kind === "channel_message" || block.kind === "text" ? block.text : undefined,
    )
    .filter(Boolean)
    .join("\n\n");
  const again = useSave({
    save: (_: undefined, client) =>
      client.messaging.customers.reply({
        chatId: chat.id,
        text,
        artifactIds: [...pictures, ...files.map(({ artifactId }) => artifactId)],
        nonce: nonce.current,
      }),
    stale: [queries.messaging.customers.key()],
    // It is a message of its own now, with its own way to try again.
    onSaved: () => setResent(true),
    failed: t`Could not send. Try again.`,
  });
  const other = text || files.length || pictures.length ? "" : copyableMessageText(message);
  if (!text && !files.length && !pictures.length && !other) return null;
  return (
    <div
      data-from={message.from}
      className={cn("flex flex-col gap-1", own ? "items-end" : "items-start")}
    >
      {message.from === "shop" || message.sender ? (
        <span className="px-1 text-label text-muted-foreground">
          {message.sender === undefined ? (
            <Trans>You</Trans>
          ) : (
            message.sender || <Trans>Shop</Trans>
          )}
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
      {pictures.map((artifactId) => (
        <ChatPicture key={artifactId} botId={botId} artifactId={artifactId} />
      ))}
      <DeliveryNote delivery={message.delivery} />
      {message.from === "shop" && message.delivery === "failed" && !resent ? (
        <Button
          variant="link"
          size="xs"
          disabled={again.pending}
          onClick={() => again.run(undefined)}
        >
          <Trans>Send again</Trans>
        </Button>
      ) : null}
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
