// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { Trans, useLingui } from "@lingui/react/macro";
import type {
  ZaloAudience,
  ZaloConnection,
  ZaloError,
  ZaloStatus,
  ZaloSubmit,
  ZaloWay,
} from "@rakazo/contracts";
import { ZALO_DEFAULT_AUDIENCE } from "@rakazo/contracts";
import {
  BotAvatar,
  Button,
  Field,
  FieldDescription,
  FieldLabel,
  Input,
  RadioGroup,
  RadioGroupItem,
  SectionHeading,
  Spinner,
  Switch,
} from "@rakazo/ui-web";
import { skipToken, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useId, useState } from "react";
import { CopyButton } from "../../../components/CopyButton";
import { Notice } from "../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { AppRow } from "../parts";

const CHECK_MS = 2_000;

type BotChoice = Pick<ZaloStatus["bots"][number], "id" | "name"> & {
  color?: string;
  avatarSet?: Parameters<typeof BotAvatar>[0]["avatarSet"];
};

/** Zalo's page: pick a way and the one bot that answers, then connect, or manage what is there. */
export function ZaloView({
  onBack,
  onOpenCustomers,
  onOpenRemote,
}: {
  onBack: () => void;
  onOpenCustomers?: () => void;
  /** Opens the setting that gives this computer an address, where there is one. */
  onOpenRemote?: () => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const statusQuery = useQuery({
    ...queries.messaging.zalo.list.queryOptions(),
    // A connection starts on its own after a form or a scan.
    refetchInterval: ({ state }) =>
      state.data?.connections.some((row) => row.status === "starting" || row.status === "scan")
        ? CHECK_MS
        : false,
  });
  const roster = useQuery(queries.bots.list.queryOptions()).data ?? [];
  const status = statusQuery.data;
  const [adding, setAdding] = useState(false);
  const bots: BotChoice[] = (status?.bots ?? []).map((bot) => {
    const known = roster.find((row) => row.id === bot.id);
    return { ...bot, color: known?.color, avatarSet: known?.avatarSet };
  });
  const connections = status?.connections ?? [];
  const unfinished = (row: ZaloConnection) => row.status === "setup" || row.status === "scan";
  const setup = connections.find(unfinished);
  const live = connections.filter((row) => !unfinished(row));

  return (
    <div data-testid="zalo-view" className="mx-auto w-full max-w-2xl space-y-6 px-2">
      <div className="flex items-center gap-3">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="-ms-2 text-muted-foreground"
          aria-label={t`Back`}
          onClick={onBack}
        >
          <ArrowLeft className="rtl:rotate-180" />
        </Button>
        <ZaloIcon className="size-12 rounded-2xl text-body" />
        <div className="min-w-0">
          <div className="text-heading3 font-medium text-foreground">Zalo</div>
          <p className="text-body-sm text-muted-foreground">
            <Trans>Customers write on Zalo, your bot answers for you.</Trans>
          </p>
        </div>
      </div>
      {statusQuery.isPending ? (
        <div className="grid place-items-center py-10">
          <Spinner className="size-5 text-muted-foreground" aria-label={t`Loading Zalo…`} />
        </div>
      ) : !status ? (
        <Notice tone="error">
          <Trans>Could not load Zalo.</Trans>{" "}
          <Button variant="link" size="xs" onClick={() => void statusQuery.refetch()}>
            <Trans>Retry</Trans>
          </Button>
        </Notice>
      ) : !status.canManage ? (
        <p className="text-body text-muted-foreground">
          <Trans>Only the owner of this Space can connect Zalo.</Trans>
        </p>
      ) : (
        <>
          {live.map((connection) => (
            <ConnectedZalo
              key={connection.id}
              connection={connection}
              bots={bots}
              onOpenCustomers={onOpenCustomers}
            />
          ))}
          {setup ? (
            <FinishSetup key={setup.id} connection={setup} />
          ) : live.length && !adding ? (
            <Button variant="secondary" onClick={() => setAdding(true)}>
              <Trans>Connect another Zalo</Trans>
            </Button>
          ) : (
            <ChooseWay
              status={status}
              bots={bots}
              onBegun={() => setAdding(false)}
              onOpenRemote={onOpenRemote}
            />
          )}
        </>
      )}
    </div>
  );
}

export function ZaloRow({ onOpen }: { onOpen: () => void }) {
  const name = "Zalo";
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const added = useQuery(queries.messaging.zalo.list.queryOptions()).data?.connections.some(
    ({ status }) => status !== "setup",
  );
  return (
    <AppRow
      icon={<ZaloIcon />}
      name={name}
      description={t`Answer customers right in Zalo`}
      label={added ? t`Added: ${name}` : t`Add ${name}`}
      added={added}
      onOpen={onOpen}
    />
  );
}

export function ZaloIcon({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center bg-(--vnbot-zalo) font-semibold tracking-tight text-white ${className ?? "size-10 rounded-xl text-body-sm"}`}
    >
      Zalo
    </span>
  );
}

function useWays(): Record<ZaloWay, { name: string; about: string; advice: string }> {
  const { t } = useLingui();
  return {
    bot: {
      name: "Zalo Bot",
      about: t`Make a bot of its own on Zalo. Easiest.`,
      advice: t`This is the quickest one. I suggest it.`,
    },
    oa: {
      name: "Zalo OA",
      about: t`Use your business's Official Account.`,
      advice: t`Best if your shop already has an OA. Zalo asks for a paid OA plan to let a bot answer.`,
    },
    personal: {
      name: t`Personal Zalo`,
      about: t`Use your own Zalo number. Community plugin.`,
      advice: t`Zalo did not make this one, and may lock the account. Use a spare number. It is your call.`,
    },
  };
}

function useZaloError(): (error: ZaloError) => string {
  const { t } = useLingui();
  const messages: Record<ZaloError, string> = {
    public_address_required: t`Zalo OA needs an address reachable from the internet. Turn on remote access for this computer first, or use Zalo Bot.`,
    invalid_credentials: t`Zalo did not accept this code. Copy it again, or get a new one: a newer code may have replaced it.`,
    webhook_in_use: t`This Zalo Bot is already connected to another service. Disconnect it there, then reconnect.`,
    login_required: t`Zalo signed this account out. Connect it again.`,
    account_in_use: t`This Zalo account differs from the saved account or is already connected. Sign in with the original account or choose Connect another Zalo.`,
    rate_limited: t`Zalo is asking the bot to slow down. It goes on by itself in a while.`,
    quota_exceeded: t`This month's Zalo messages are used up.`,
    outside_free_window: t`The customer last wrote more than 48 hours ago. The bot stopped, because Zalo would charge for this message.`,
    window_closed: t`The customer last wrote more than 7 days ago, so Zalo no longer lets the bot write first.`,
    unsupported_attachment: t`Zalo does not accept this kind of file.`,
    bot_archived: t`The bot that answered here was archived. Choose another bot below or restore it.`,
    plan_ended: t`Your plan has ended, so the bot no longer answers on Zalo. It goes on by itself when you renew.`,
    plan_limit: t`Your plan does not include another personal Zalo. Disconnect one, change your plan, or use Zalo Bot.`,
    idle: t`No customer wrote for a few days, so your trial's Zalo was signed out. Connect it again whenever you need it.`,
    server_full: t`The server is full right now, so the bot cannot answer on this Zalo yet. It connects by itself as soon as there is room.`,
    unavailable: t`Zalo is not answering right now. The bot keeps trying.`,
  };
  return (error) => messages[error];
}

function ChooseWay({
  status,
  bots,
  onBegun,
  onOpenRemote,
}: {
  status: ZaloStatus;
  bots: BotChoice[];
  onBegun: () => void;
  onOpenRemote?: () => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const ways = useWays();
  const explain = useZaloError();
  const [way, setWay] = useState<ZaloWay>("bot");
  const [botId, setBotId] = useState(bots[0]?.id ?? "");
  const [audience, setAudience] = useState<ZaloAudience>(ZALO_DEFAULT_AUDIENCE);
  const begin = useSave({
    save: (input: { way: ZaloWay; botId: string; audience?: ZaloAudience }, client) =>
      client.messaging.zalo.begin(input),
    stale: [queries.messaging.zalo.key()],
    onSaved: onBegun,
    failed: t`Could not start the Zalo connection`,
  });
  const blocked = status.ways.find((row) => row.way === way)?.unavailableReason;
  const speaker = bots.find((bot) => bot.id === botId) ?? bots[0];
  return (
    <div className="space-y-6">
      <RadioGroup
        value={way}
        onValueChange={(value) => setWay(value as ZaloWay)}
        aria-label={t`How to connect`}
      >
        {status.ways.map((row) => (
          <Choice key={row.way} value={row.way} checked={way === row.way}>
            <span className="block font-medium text-foreground">{ways[row.way].name}</span>
            <span className="block text-body-sm text-muted-foreground">{ways[row.way].about}</span>
          </Choice>
        ))}
      </RadioGroup>
      {speaker ? (
        <div className="flex items-center gap-3" aria-live="polite">
          <BotAvatar
            color={speaker.color ?? ""}
            avatarSet={speaker.avatarSet}
            identity={speaker.id}
            size={52}
          />
          <p
            data-testid="zalo-advice"
            className="rounded-2xl rounded-es-sm border border-border bg-background px-4 py-2.5 text-body text-foreground"
          >
            {ways[way].advice}
          </p>
        </div>
      ) : null}
      <BotPicker bots={bots} value={botId} onChange={setBotId} />
      {way === "personal" ? <AudiencePicker value={audience} onChange={setAudience} /> : null}
      {blocked ? (
        <Notice tone="warning">
          {explain(blocked)}
          {blocked === "public_address_required" && onOpenRemote ? (
            <>
              {" "}
              <Button variant="link" size="xs" onClick={onOpenRemote}>
                <Trans>Turn on remote access</Trans>
              </Button>
            </>
          ) : null}
        </Notice>
      ) : null}
      <Button
        size="xl"
        className="w-full"
        disabled={!botId || begin.pending || Boolean(blocked)}
        onClick={() => begin.run({ way, botId, ...(way === "personal" && { audience }) })}
      >
        {begin.pending ? <Trans>Connecting…</Trans> : <Trans>Continue</Trans>}
      </Button>
    </div>
  );
}

/** Whom a personal account answers. Friends and groups stay private unless chosen here. */
function AudiencePicker({
  value,
  onChange,
  disabled,
}: {
  value: ZaloAudience;
  onChange: (next: ZaloAudience) => void;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const id = useId();
  const groupsId = useId();
  return (
    <section className="space-y-2.5" data-testid="zalo-audience">
      <SectionHeading as="h3" id={id}>
        <Trans>Whom should it answer?</Trans>
      </SectionHeading>
      <RadioGroup
        value={value.people}
        onValueChange={(people) => onChange({ ...value, people: people as ZaloAudience["people"] })}
        aria-labelledby={id}
        disabled={disabled}
      >
        <Choice value="strangers" checked={value.people === "strangers"}>
          <span className="block text-foreground">
            <Trans>Only people who are not my Zalo friends</Trans>
          </span>
          <span className="block text-body-sm text-muted-foreground">
            <Trans>Friends and family are never read, saved or answered.</Trans>
          </span>
        </Choice>
        <Choice value="everyone" checked={value.people === "everyone"}>
          <span className="block text-foreground">
            <Trans>Everyone who writes to this number</Trans>
          </span>
          <span className="block text-body-sm text-muted-foreground">
            <Trans>For a number only the shop uses.</Trans>
          </span>
        </Choice>
      </RadioGroup>
      <Field orientation="horizontal" className="justify-between gap-3 px-1">
        <FieldLabel htmlFor={groupsId} className="font-normal text-foreground">
          <Trans>Answer in groups when someone calls its name</Trans>
        </FieldLabel>
        <Switch
          id={groupsId}
          aria-label={t`Answer in groups when someone calls its name`}
          checked={value.groups}
          disabled={disabled}
          onCheckedChange={(groups) => onChange({ ...value, groups })}
        />
      </Field>
    </section>
  );
}

/** Customers get one voice: exactly one bot answers on a connection. */
function BotPicker({
  bots,
  value,
  onChange,
  disabled,
}: {
  bots: BotChoice[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  if (!bots.length)
    return (
      <p className="text-body text-muted-foreground">
        <Trans>Create a bot first, then come back here.</Trans>
      </p>
    );
  return (
    <section className="space-y-2.5">
      <SectionHeading as="h3" id={id}>
        <Trans>Which bot answers customers?</Trans>
      </SectionHeading>
      <RadioGroup
        value={value}
        onValueChange={(next) => onChange(next as string)}
        aria-labelledby={id}
        disabled={disabled}
        className="grid-cols-1 sm:grid-cols-3"
      >
        {bots.map((bot) => (
          <Choice key={bot.id} value={bot.id} checked={value === bot.id} compact>
            <span className="flex min-w-0 items-center gap-2.5">
              <BotAvatar
                color={bot.color ?? ""}
                avatarSet={bot.avatarSet}
                identity={bot.id}
                size={30}
              />
              <span className="truncate text-foreground">{bot.name}</span>
            </span>
          </Choice>
        ))}
      </RadioGroup>
    </section>
  );
}

function Choice({
  value,
  checked,
  compact = false,
  children,
}: {
  value: string;
  checked: boolean;
  compact?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <FieldLabel
      htmlFor={id}
      className={`flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-2xl border bg-background text-body transition-colors ${
        compact ? "px-3 py-2" : "px-4 py-3"
      } ${checked ? "border-primary ring-1 ring-primary" : "border-border hover:border-foreground/30"}`}
    >
      <RadioGroupItem id={id} value={value} />
      <span className="min-w-0 flex-1">{children}</span>
    </FieldLabel>
  );
}

function FinishSetup({ connection }: { connection: ZaloConnection }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const ways = useWays();
  const cancel = useSave({
    save: (connectionId: string, client) => client.messaging.zalo.disconnect({ connectionId }),
    stale: [queries.messaging.zalo.key()],
    failed: t`Could not cancel`,
  });
  return (
    <section className="space-y-5" data-testid="zalo-setup">
      <SectionHeading as="h3">{ways[connection.way].name}</SectionHeading>
      {connection.way === "personal" ? (
        <ScanQr connection={connection} />
      ) : (
        <SetupForm connection={connection} />
      )}
      <Button
        variant="ghost"
        size="sm"
        disabled={cancel.pending}
        onClick={() => cancel.run(connection.id)}
      >
        <Trans>Choose another way</Trans>
      </Button>
    </section>
  );
}

function SetupForm({ connection }: { connection: ZaloConnection }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const explain = useZaloError();
  const [values, setValues] = useState({ token: "", appId: "", appSecret: "", oaSecret: "" });
  const submit = useSave({
    sensitive: true,
    save: (input: ZaloSubmit, client) => client.messaging.zalo.submit(input),
    stale: [queries.messaging.zalo.key()],
    failed: t`Could not connect Zalo`,
  });
  const field = (name: keyof typeof values, label: string, hint?: string, plain = false) => (
    <Field>
      <FieldLabel htmlFor={`zalo-${name}`}>{label}</FieldLabel>
      <Input
        id={`zalo-${name}`}
        size="lg"
        type={plain ? "text" : "password"}
        inputMode={plain ? "numeric" : undefined}
        autoComplete="off"
        spellCheck={false}
        value={values[name]}
        onChange={(event) => setValues({ ...values, [name]: event.target.value })}
      />
      {hint ? <FieldDescription>{hint}</FieldDescription> : null}
    </Field>
  );
  const isBot = connection.way === "bot";
  const ready = isBot
    ? values.token.trim()
    : /^\d+$/.test(values.appId.trim()) && values.appSecret.trim() && values.oaSecret.trim();
  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready || submit.pending) return;
        submit.run(
          isBot
            ? { way: "bot", connectionId: connection.id, token: values.token }
            : {
                way: "oa",
                connectionId: connection.id,
                appId: values.appId,
                appSecret: values.appSecret,
                oaSecret: values.oaSecret,
              },
        );
      }}
    >
      {isBot ? (
        <>
          <Steps>
            <li>
              <Trans>Open Zalo on your phone and search for “Zalo Bot Manager”.</Trans>
            </li>
            <li>
              <Trans>
                Press Create bot. The name must start with “Bot”, for example “Bot Lan Coffee”.
              </Trans>
            </li>
            <li>
              <Trans>Zalo sends you a code. Copy all of it and paste it here.</Trans>
            </li>
          </Steps>
          {field("token", t`Code from Zalo`)}
        </>
      ) : (
        <>
          <Steps>
            <li>
              <Trans>
                Open{" "}
                <a
                  href="https://developers.zalo.me/apps"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 underline underline-offset-4"
                >
                  developers.zalo.me
                  <ExternalLink className="size-3" aria-hidden />
                </a>
                , create an app and link your OA to it.
              </Trans>
            </li>
            <li>
              <Trans>Paste the two addresses below into that app.</Trans>
            </li>
            <li>
              <Trans>Copy the three codes from the app back here.</Trans>
            </li>
          </Steps>
          {connection.webhookUrl ? (
            <Address label={t`Webhook address`} url={connection.webhookUrl} />
          ) : null}
          {connection.callbackUrl ? (
            <Address label={t`Callback address`} url={connection.callbackUrl} />
          ) : null}
          {field("appId", t`App ID`, undefined, true)}
          {field("appSecret", t`App secret key`)}
          {field("oaSecret", t`OA secret key`)}
        </>
      )}
      {connection.lastError ? <Notice tone="error">{explain(connection.lastError)}</Notice> : null}
      {connection.authorizationUrl ? (
        <Button
          type="button"
          size="xl"
          className="w-full"
          onClick={() => window.open(connection.authorizationUrl, "_blank", "noopener,noreferrer")}
        >
          <Trans>Sign in to Zalo OA</Trans>
        </Button>
      ) : (
        <Button type="submit" size="xl" className="w-full" disabled={!ready || submit.pending}>
          {submit.pending ? <Trans>Connecting…</Trans> : <Trans>Connect Zalo</Trans>}
        </Button>
      )}
    </form>
  );
}

const Steps = ({ children }: { children: ReactNode }) => (
  <ol className="list-decimal space-y-1.5 ps-5 text-body text-foreground">{children}</ol>
);

function Address({ label, url }: { label: string; url: string }) {
  return (
    <div className="space-y-1">
      <div className="text-body-sm text-muted-foreground">{label}</div>
      <div className="flex items-center gap-2 rounded-xl border border-border bg-background py-1 ps-3 pe-1">
        <code className="min-w-0 flex-1 truncate text-body-sm">{url}</code>
        <CopyButton text={url} />
      </div>
    </div>
  );
}

function ScanQr({ connection }: { connection: ZaloConnection }) {
  const { t } = useLingui();
  const explain = useZaloError();
  const queries = useSpaceQueries();
  const [finished, setFinished] = useState(false);
  const qr = useQuery({
    ...queries.messaging.zalo.pollQr.queryOptions({
      input: finished ? skipToken : { connectionId: connection.id },
    }),
    refetchInterval: CHECK_MS,
    gcTime: 0,
  });
  const state = qr.data?.state;
  const done = useSave({
    save: async () => true,
    stale: [queries.messaging.zalo.list.key()],
  });
  const again = useSave({
    save: (connectionId: string, client) => client.messaging.zalo.reconnect({ connectionId }),
    stale: [queries.messaging.zalo.key()],
    failed: t`Could not make a new code`,
  });
  useEffect(() => {
    if (state !== "done") return;
    setFinished(true);
    done.run();
  }, [state]);
  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <div className="grid size-60 place-items-center rounded-3xl border border-border bg-white p-3">
        {qr.data?.image && state === "waiting" ? (
          <img src={qr.data.image} alt={t`Zalo sign-in code`} className="size-full" />
        ) : state === "expired" ? (
          <Button
            variant="secondary"
            disabled={again.pending}
            onClick={() => again.run(connection.id)}
          >
            <Trans>Make a new code</Trans>
          </Button>
        ) : (
          <Spinner className="size-6 text-neutral-500" aria-label={t`Waiting for Zalo`} />
        )}
      </div>
      <p className="max-w-sm text-body text-foreground" role="status">
        {state === "scanned" ? (
          <Trans>Scanned. Now press Sign in on your phone.</Trans>
        ) : state === "expired" ? (
          <Trans>This code has expired.</Trans>
        ) : state === "done" ? (
          <Trans>Connecting…</Trans>
        ) : (
          <Trans>Open Zalo on the phone with this number, tap the code scanner and scan.</Trans>
        )}
      </p>
      {connection.lastError === "server_full" ? (
        <Notice tone="warning">{explain(connection.lastError)}</Notice>
      ) : null}
      {qr.isError ? (
        <Notice tone="error">
          <Trans>Could not reach Zalo. Trying again.</Trans>
        </Notice>
      ) : null}
    </div>
  );
}

function ConnectedZalo({
  connection,
  bots,
  onOpenCustomers,
}: {
  connection: ZaloConnection;
  bots: BotChoice[];
  onOpenCustomers?: () => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const ways = useWays();
  const explain = useZaloError();
  const [confirming, setConfirming] = useState(false);
  const stale = [queries.messaging.zalo.key()];
  const connectionId = connection.id;
  const changeBot = useSave({
    save: (botId: string, client) => client.messaging.zalo.changeBot({ connectionId, botId }),
    stale,
    failed: t`Could not change the bot`,
  });
  const changeAudience = useSave({
    save: (audience: ZaloAudience, client) =>
      client.messaging.zalo.setAudience({ connectionId, audience }),
    stale,
    failed: t`Could not save whom it answers`,
  });
  const reconnect = useSave({
    save: (_: undefined, client) => client.messaging.zalo.reconnect({ connectionId }),
    stale,
    failed: t`Could not reconnect Zalo`,
  });
  const disconnect = useSave({
    save: (_: undefined, client) => client.messaging.zalo.disconnect({ connectionId }),
    stale,
    failed: t`Could not disconnect Zalo`,
  });
  const busy =
    changeBot.pending || changeAudience.pending || reconnect.pending || disconnect.pending;
  return (
    <section
      data-testid="zalo-connection"
      className="space-y-5 rounded-2xl border border-border bg-background p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-foreground">{ways[connection.way].name}</span>
        {connection.status === "error" ? (
          <Notice tone="error">
            <Trans>Needs you</Trans>
          </Notice>
        ) : (
          <span
            role="status"
            className={
              connection.status === "connected"
                ? "text-body-sm text-success"
                : "text-body-sm text-muted-foreground"
            }
          >
            {connection.status === "connected" ? (
              <Trans>Ready to answer</Trans>
            ) : connection.status === "paused" ? (
              <Trans>Paused</Trans>
            ) : (
              <Trans>Connecting…</Trans>
            )}
          </span>
        )}
        <div className="ms-auto flex gap-1">
          {connection.status === "error" ? (
            <Button size="sm" disabled={busy} onClick={() => reconnect.run(undefined)}>
              <Trans>Reconnect</Trans>
            </Button>
          ) : null}
          <Button
            variant={confirming ? "destructive" : "ghost"}
            size="sm"
            disabled={busy}
            onBlur={() => setConfirming(false)}
            onClick={() => (confirming ? disconnect.run(undefined) : setConfirming(true))}
          >
            {confirming ? <Trans>Disconnect now</Trans> : <Trans>Disconnect</Trans>}
          </Button>
        </div>
      </div>
      {connection.lastError ? (
        <Notice tone={connection.status === "error" ? "error" : "warning"}>
          {explain(connection.lastError)}
        </Notice>
      ) : null}
      <BotPicker
        bots={bots}
        value={connection.botId}
        disabled={busy}
        onChange={(botId) => botId !== connection.botId && changeBot.run(botId)}
      />
      {connection.way === "personal" ? (
        <AudiencePicker
          value={
            (changeAudience.pending ? changeAudience.input : connection.audience) ??
            ZALO_DEFAULT_AUDIENCE
          }
          disabled={busy}
          onChange={(audience) => changeAudience.run(audience)}
        />
      ) : null}
      {connection.status === "connected" ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-body-sm text-muted-foreground">
            <Trans>Try it: write to it from another Zalo account.</Trans>
          </p>
          {onOpenCustomers ? (
            <Button variant="secondary" onClick={onOpenCustomers}>
              <Trans>Open customer chats</Trans>
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
