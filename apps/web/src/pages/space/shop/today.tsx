import { Trans, useLingui } from "@lingui/react/macro";
import type { CustomerAction, CustomerChannel } from "@rakazo/contracts";
import { CUSTOMER_TEXT_MAX } from "@rakazo/contracts";
import {
  Button,
  Checkbox,
  Field,
  FieldLabel,
  Input,
  SectionHeading,
  Spinner,
  Textarea,
} from "@rakazo/ui-web";
import { CircleCheck, CircleSlash, CircleX, Clock } from "lucide-react";
import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { Notice } from "../../../components/Notice";
import { formatRelativeTime } from "../../../lib/locale/relative-time";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { useChannelNames } from "./channel-names";
import { ChatPicture } from "./chat-picture";

/** What the owner is writing for one waiting customer. */
export type Answer = { text: string; remember: boolean };

/** What the shop's bots want a yes for, then what they did. */
export function ShopToday({
  actions,
  failed,
  onRetry,
  channels,
  onOpenChat,
  onOpenCare,
  answers,
  onAnswer,
}: {
  actions: CustomerAction[] | undefined;
  failed: boolean;
  onRetry: () => void;
  channels: CustomerChannel[];
  onOpenChat: (id: string) => void;
  onOpenCare: (channelId: string) => void;
  answers: Record<string, Answer>;
  onAnswer: (id: string, answer: Answer) => void;
}) {
  const { t } = useLingui();
  const nameOf = useChannelNames(channels);
  if (failed)
    return (
      <p role="alert" className="text-body text-muted-foreground">
        <Trans>Could not load your shop right now.</Trans>{" "}
        <Button variant="link" size="xs" onClick={onRetry}>
          <Trans>Retry</Trans>
        </Button>
      </p>
    );
  if (!actions) return <Spinner className="mx-auto size-5" aria-label={t`Loading your shop…`} />;
  const accountOf = (action: CustomerAction) =>
    nameOf({ id: action.channelId, provider: action.provider });
  const waiting = actions.filter(({ status }) => status === "pending");
  const recent = actions.filter(({ status }) => status !== "pending");
  const offline = channels.find(({ connected }) => !connected);
  const untold = channels.find(
    ({ connected, care, canEditCare }) =>
      canEditCare && connected && !care.guide.trim() && care.answers.length === 0,
  );
  return (
    <div className="space-y-8">
      {offline ? (
        <Notice tone="warning">
          <Trans>
            {nameOf(offline)} is not connected, so {offline.botName} answers nobody there.
          </Trans>{" "}
          <Link
            to={offline.provider === "zalo" ? "/app?integrations=zalo" : "/app?settings=messaging"}
            className="underline underline-offset-4"
          >
            <Trans>Connect it</Trans>
          </Link>
        </Notice>
      ) : untold ? (
        <Notice tone="warning">
          <Trans>
            {untold.botName} knows nothing about your shop yet, so it asks you about everything.
          </Trans>{" "}
          <Button variant="link" size="xs" onClick={() => onOpenCare(untold.id)}>
            <Trans>Tell it about your shop</Trans>
          </Button>
        </Notice>
      ) : null}
      <section className="space-y-3">
        <SectionHeading as="h2">
          <Trans>Waiting for you</Trans>
        </SectionHeading>
        {waiting.length ? (
          waiting.map((action) =>
            action.kind === "new_customer" ? (
              <NewCustomerCard
                key={action.id}
                action={action}
                account={accountOf(action)}
                off={channels.some(
                  ({ id, care }) => id === action.channelId && care.replies === "off",
                )}
                onOpenChat={onOpenChat}
              />
            ) : (
              <WaitingCard
                canTransfer={channels.some(
                  (c) => c.id === action.channelId && Boolean(c.care.receivingAccount),
                )}
                canEditCare={channels.some(
                  (channel) => channel.id === action.channelId && channel.canEditCare,
                )}
                key={action.id}
                action={action}
                account={accountOf(action)}
                answer={answers[action.id] ?? { text: action.text ?? "", remember: false }}
                onAnswer={(answer) => onAnswer(action.id, answer)}
                onOpenChat={onOpenChat}
              />
            ),
          )
        ) : (
          <p className="text-body text-muted-foreground">
            <Trans>Nothing right now.</Trans>
          </p>
        )}
      </section>
      {recent.length ? (
        <section className="space-y-1">
          <SectionHeading as="h2">
            <Trans>Lately</Trans>
          </SectionHeading>
          <ul>
            {recent.map((action) => (
              <li key={action.id}>
                <JournalRow action={action} onOpenChat={onOpenChat} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function useCustomer() {
  const { t } = useLingui();
  return (action: CustomerAction) => action.customer || t`Customer`;
}

/** Why this one waits, in the owner's terms. */
function useAsk(): (action: CustomerAction) => string {
  const { t } = useLingui();
  return (action) => {
    if (action.reason === "bot_failed")
      return t`The bot ran into a problem and could not answer. Write to them yourself`;
    if (action.reason === "says_paid")
      return t`Says they have paid. Check your account, then mark the order in their chat`;
    if (action.reason === "review_replies") return t`The bot wrote this reply for you to send`;
    switch (action.kind) {
      case "discount":
        return t`Asks for a discount`;
      case "delivery":
        return t`Asks about delivery`;
      case "file":
        return t`Wants a file`;
      case "image":
        return t`The bot made this picture for them`;
      case "follow_up":
        return t`The bot suggests writing to them later`;
      default:
        return t`Asks something the bot does not know`;
    }
  };
}

/** Who answers someone who wrote for the first time. */
function WhoAnswers({
  chatId,
  botName,
  off,
}: {
  chatId: string;
  botName: string;
  /** The bot is switched off for everyone there, so it cannot answer this one either. */
  off: boolean;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const choose = useSave({
    save: (paused: boolean, client) => client.messaging.customers.setPaused({ chatId, paused }),
    stale: [queries.messaging.customers.key()],
    failed: t`Could not change who answers`,
  });
  return (
    <>
      <Button variant="secondary" disabled={choose.pending} onClick={() => choose.run(true)}>
        <Trans>I will answer</Trans>
      </Button>
      <Button disabled={choose.pending || off} onClick={() => choose.run(false)}>
        <Trans>Let {botName} answer</Trans>
      </Button>
    </>
  );
}

function CardHead({ action, account }: { action: CustomerAction; account: string }) {
  const customer = useCustomer()(action);
  return (
    <div className="flex items-baseline justify-between gap-3">
      <p className="min-w-0 truncate text-body font-medium">
        {customer}
        <span className="ms-2 text-body-sm font-normal text-muted-foreground">{account}</span>
      </p>
      <span className="shrink-0 text-label text-muted-foreground">
        {formatRelativeTime(action.createdAt)}
      </span>
    </div>
  );
}

function NewCustomerCard({
  action,
  account,
  off,
  onOpenChat,
}: {
  action: CustomerAction;
  account: string;
  off: boolean;
  onOpenChat: (id: string) => void;
}) {
  return (
    <article
      data-testid="shop-new-customer"
      className="space-y-3 rounded-2xl border border-border bg-card p-4"
    >
      <CardHead action={action} account={account} />
      <div className="space-y-1">
        <p className="text-body-sm text-muted-foreground">
          <Trans>New customer. Who answers?</Trans>
        </p>
        <p className="line-clamp-4 whitespace-pre-wrap break-words text-body" dir="auto">
          {action.summary}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="link"
          size="sm"
          className="me-auto px-0"
          onClick={() => onOpenChat(action.chatId)}
        >
          <Trans>See the chat</Trans>
        </Button>
        <WhoAnswers chatId={action.chatId} botName={action.botName} off={off} />
      </div>
    </article>
  );
}

function WaitingCard({
  action,
  account,
  canEditCare,
  canTransfer,
  answer: { text, remember },
  onAnswer,
  onOpenChat,
}: {
  action: CustomerAction;
  account: string;
  canEditCare: boolean;
  canTransfer: boolean;
  answer: Answer;
  onAnswer: (answer: Answer) => void;
  onOpenChat: (id: string) => void;
}) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const id = useId();
  const customer = useCustomer()(action);
  const ask = useAsk()(action);
  const [amount, setAmount] = useState("");
  const qr = canTransfer && Boolean(amount);
  const decide = useSave({
    save: (send: boolean, client) =>
      client.messaging.customers.decide({
        actionId: action.id,
        send,
        ...(send && qr && { transferVnd: Number(amount) }),
        ...(send && !qr && !action.orderCode && text.trim() && { text: text.trim() }),
        ...(send && !qr && canEditCare && remember && { remember }),
      }),
    stale: [queries.messaging.customers.key()],
    failed: t`Could not send. Try again.`,
  });
  const [question, ...details] = action.summary.split("\n");
  const wordless = action.kind === "file" || action.kind === "image";
  const teaches = canEditCare && !wordless && action.kind !== "follow_up";
  const asked = action.dueAt ? new Date(action.dueAt) : null;
  // A time that has passed while it waited means now.
  const due = asked && asked.getTime() > Date.now() ? asked : null;
  return (
    <article
      data-testid="shop-waiting"
      className="space-y-3 rounded-2xl border border-border bg-card p-4"
    >
      <CardHead action={action} account={account} />
      <div className="space-y-1">
        <p className="text-body-sm text-muted-foreground">{ask}</p>
        {action.pictureId ? (
          <ChatPicture botId={action.botId} artifactId={action.pictureId} />
        ) : (
          <p className="whitespace-pre-wrap break-words text-body" dir="auto">
            {action.fileName ?? question}
          </p>
        )}
        {details.length ? (
          <p
            className="whitespace-pre-wrap break-words text-body-sm text-muted-foreground"
            dir="auto"
          >
            {details.join("\n")}
          </p>
        ) : null}
        {due ? (
          <p className="text-body-sm text-muted-foreground">
            <Trans>
              Goes out{" "}
              {due.toLocaleString(i18n.locale, { dateStyle: "medium", timeStyle: "short" })}, unless
              they write first
            </Trans>
          </p>
        ) : null}
      </div>
      {action.orderCode ? <p className="whitespace-pre-wrap text-body">{action.text}</p> : null}
      {canTransfer && ["question", "discount", "delivery", "other"].includes(action.kind) ? (
        <Input
          aria-label={t`Transfer amount`}
          inputMode="numeric"
          maxLength={12}
          placeholder={t`Send a QR instead (amount in VND)`}
          value={amount}
          disabled={decide.pending}
          // People write 500.000 as readily as 500000.
          onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))}
        />
      ) : null}
      {wordless || qr ? null : (
        <Textarea
          aria-label={t`What ${customer} gets`}
          placeholder={t`Write your answer to ${customer}`}
          className="max-h-60 min-h-20 resize-none bg-background"
          maxLength={CUSTOMER_TEXT_MAX}
          value={text}
          disabled={decide.pending}
          onChange={(event) => onAnswer({ text: event.target.value, remember })}
        />
      )}
      {teaches && !qr ? (
        <Field orientation="horizontal" className="w-fit gap-2">
          <Checkbox
            id={id}
            checked={remember}
            disabled={decide.pending}
            onCheckedChange={(checked) => onAnswer({ text, remember: checked === true })}
          />
          <FieldLabel htmlFor={id} className="font-normal">
            <Trans>Remember this answer for other customers</Trans>
          </FieldLabel>
        </Field>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="link"
          size="sm"
          className="me-auto px-0"
          onClick={() => onOpenChat(action.chatId)}
        >
          <Trans>See the chat</Trans>
        </Button>
        <Button variant="secondary" disabled={decide.pending} onClick={() => decide.run(false)}>
          <Trans>Don't send</Trans>
        </Button>
        <Button
          disabled={
            decide.pending || (qr ? !/^[1-9]\d{0,8}$/.test(amount) : !wordless && !text.trim())
          }
          onClick={() => decide.run(true)}
        >
          {due ? <Trans>Schedule it</Trans> : <Trans>Send to customer</Trans>}
        </Button>
      </div>
    </article>
  );
}

function JournalRow({
  action,
  onOpenChat,
}: {
  action: CustomerAction;
  onOpenChat: (id: string) => void;
}) {
  const { t } = useLingui();
  const customer = useCustomer()(action);
  const thing = action.pictureId
    ? t`an AI picture`
    : (action.fileName ?? action.text ?? action.summary.split("\n")[0]);
  const broken = action.delivery === "failed" || action.delivery === "unknown";
  const [Icon, what] =
    action.reason === "daily_limit"
      ? [CircleSlash, t`Reached today's ${action.summary} replies. ${customer} waits for you.`]
      : action.status === "refused"
        ? [CircleSlash, t`Did not send ${customer} “${thing}”: not on your list`]
        : action.status === "declined"
          ? [CircleX, t`You said no to ${customer}: ${thing}`]
          : action.status === "scheduled"
            ? [Clock, t`Will write to ${customer}: ${thing}`]
            : action.status === "skipped"
              ? [CircleSlash, t`Left out for ${customer}: ${thing}`]
              : action.delivery === "sending"
                ? [Clock, t`Sending to ${customer}: ${thing}`]
                : action.delivery === "failed"
                  ? [CircleX, t`Did not reach ${customer}: ${thing}`]
                  : broken
                    ? [CircleX, t`May not have reached ${customer}: ${thing}`]
                    : [CircleCheck, t`Sent to ${customer}: ${thing}`];
  return (
    <button
      type="button"
      data-testid="shop-journal"
      onClick={() => onOpenChat(action.chatId)}
      className="flex w-full items-start gap-2.5 rounded-xl px-2 py-2 text-start text-body hover:bg-accent/50"
    >
      <Icon
        className={
          broken
            ? "mt-0.5 size-4 shrink-0 text-destructive"
            : "mt-0.5 size-4 shrink-0 text-muted-foreground"
        }
        aria-hidden="true"
      />
      <span className="line-clamp-2 min-w-0 flex-1 break-words">{what}</span>
      <span className="shrink-0 text-label text-muted-foreground">
        {formatRelativeTime(action.createdAt)}
      </span>
    </button>
  );
}
