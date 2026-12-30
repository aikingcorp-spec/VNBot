// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { Trans, useLingui } from "@lingui/react/macro";
import type { CloudOperationsGrantRole, CloudOperationsRole, RpcOutput } from "@rakazo/contracts";
import { vatBreakdown } from "@rakazo/contracts";
import { followStream } from "@rakazo/core";
import { formatBillingAmount } from "@rakazo/i18n/billing";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Badge,
  Button,
  buttonVariants,
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Disclosure,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Field,
  FieldLabel,
  Input,
  OptionSelect,
  SectionHeading,
  Spinner,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, Ellipsis } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { Link, Navigate, NavLink, useParams } from "react-router-dom";
import { ErrorNotice } from "../../../../components/ErrorNotice";
import { PageLoading } from "../../../../components/PageLoading";
import { WindowChrome } from "../../../../components/WindowChrome";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";
import { spaceChanged } from "../../../../lib/query/space-changes";
import { errorDetails } from "../../../../lib/query/user-error";
import {
  CloudOperationsUnlock,
  useKeepOpen,
  useOperationsConfirmation,
} from "./CloudOperationsUnlock";

const cloudQuery = { gcTime: 0, staleTime: 0, refetchOnWindowFocus: true } as const;

function useSections(role: CloudOperationsRole) {
  const { t } = useLingui();
  const orders = { id: "orders", label: t`Orders and invoices` } as const;
  if (role === "accounting") return [orders];
  return [
    { id: "summary", label: t`Overview` },
    { id: "customers", label: t`Customers` },
    orders,
    { id: "computers", label: t`Running computers` },
    { id: "audit", label: t`Operations log` },
    { id: "grants", label: t`People with access` },
  ] as const;
}

export function CloudOperationsPage() {
  const access = useQuery(useSpaceQueries().me.queryOptions());
  if (access.isPending) return <PageLoading />;
  if (access.isError) return <ReadState error={access.error} />;
  if (!access.data.cloudOperationsRole) return <Navigate to="/admin" replace />;
  return <CloudOperationsGate role={access.data.cloudOperationsRole} />;
}

function CloudOperationsGate({ role }: { role: CloudOperationsRole }) {
  const status = useOperationsConfirmation();
  const confirmed =
    !status.isError &&
    Boolean(status.data?.expiresAt && Date.parse(status.data.expiresAt) > Date.now());
  const subscribe = useSpaceQueries().notifications.subscribe.call;
  useEffect(
    () =>
      confirmed
        ? followStream(
            (signal) => subscribe({ cloudOperations: true }, { signal }),
            (frame) => {
              if (frame.type === "cloudOperations") void spaceChanged("cloudOperations");
            },
          )
        : undefined,
    [confirmed, subscribe],
  );
  useKeepOpen(confirmed);
  const { t } = useLingui();
  if (status.isPending) return <PageLoading />;
  if (!confirmed) {
    return (
      <main className="h-full overflow-y-auto bg-background p-4 text-foreground">
        <WindowChrome />
        <div className="mx-auto max-w-lg space-y-4">
          <Link
            to={role === "admin" ? "/admin" : "/app"}
            aria-label={t`Back`}
            className={buttonVariants({ variant: "ghost", size: "icon" })}
          >
            <ChevronLeft className="rtl:rotate-180" />
          </Link>
          {status.isError ? (
            <ReadState error={status.error} />
          ) : (
            <CloudOperationsUnlock hasDevice={status.data?.hasDevice ?? false} />
          )}
        </div>
      </main>
    );
  }
  return <CloudOperationsShell role={role} />;
}

export function CloudOperationsShell({ role }: { role: CloudOperationsRole }) {
  const { t } = useLingui();
  const { section: routeSection } = useParams();
  const sections = useSections(role);
  const section = routeSection ?? (role === "accounting" ? "orders" : "summary");
  const selected = sections.find((candidate) => candidate.id === section);
  if (!selected)
    return <Navigate to={role === "accounting" ? "/admin/cloud/orders" : "/admin/cloud"} replace />;
  const back = role === "admin" ? "/admin" : "/app";
  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden bg-background text-foreground">
      <WindowChrome />
      <header className="flex items-center gap-3 border-b px-4 py-3">
        <Link
          to={back}
          className={buttonVariants({ variant: "ghost", size: "icon" })}
          aria-label={t`Back`}
        >
          <ChevronLeft className="rtl:rotate-180" />
        </Link>
        <h1>
          <Trans>Cloud operations</Trans>
        </h1>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-4xl space-y-5 px-4 py-5">
          <nav className="flex flex-wrap gap-1" aria-label={t`Cloud operations`}>
            {sections.map(({ id, label }) => (
              <NavLink
                key={id}
                to={id === "summary" ? "/admin/cloud" : `/admin/cloud/${id}`}
                end
                className={buttonVariants({
                  variant: section === id ? "secondary" : "ghost",
                  size: "sm",
                })}
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <section aria-label={selected.label}>
            {section === "summary" && <Summary />}
            {section === "customers" && <Customers />}
            {section === "orders" && <Orders canIssue={role !== "viewer"} />}
            {section === "computers" && <Computers />}
            {section === "grants" && <Grants canManage={role === "admin"} />}
            {section === "audit" && <Audit />}
          </section>
          <Disclosure summary={<Trans>Passkey devices</Trans>}>
            <CloudOperationsUnlock hasDevice confirmed />
          </Disclosure>
        </div>
      </main>
    </div>
  );
}

function ReadState({
  pending,
  error,
  empty,
}: {
  pending?: boolean;
  error?: Error | null;
  empty?: ReactNode;
}) {
  const { t } = useLingui();
  if (pending)
    return (
      <p role="status" className="flex items-center gap-2 text-muted-foreground">
        <Spinner />
        <Trans>Loading…</Trans>
      </p>
    );
  if (error) return <ErrorNotice error={errorDetails(error, t`Could not load data`)} />;
  return <p className="text-muted-foreground">{empty}</p>;
}

function useFormats() {
  const { t, i18n } = useLingui();
  const dateTime = new Intl.DateTimeFormat(i18n.locale || "vi", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Ho_Chi_Minh",
  });
  const number = new Intl.NumberFormat(i18n.locale || "vi", { maximumFractionDigits: 2 });
  const labels: Record<string, string> = {
    trial: t`Trial`,
    standard: t`Standard`,
    pro: "Pro",
    max: "Max",
    ultra: "Ultra",
    active: t`Active`,
    trialing: t`Trial`,
    canceled: t`Ended`,
    expired: t`Expired`,
    running: t`Running`,
    stopped: t`Stopped`,
    suspended: t`Sleeping`,
    booting: t`Starting`,
    suspending: t`Pausing`,
    quarantined: t`Needs attention`,
    error: t`Needs attention`,
    small: t`Small`,
    large: t`Large`,
    xlarge: t`Extra large`,
    pending: t`Awaiting payment`,
    underpaid: t`Partially paid`,
    paid: t`Paid`,
    refunded: t`Refunded`,
    accounting: t`Accounting`,
    viewer: t`Viewer`,
    roleAdded: t`Access added`,
    roleChanged: t`Role changed`,
    roleRemoved: t`Access removed`,
    invoiceIssued: t`Invoice marked as issued`,
    passkeyEnrolled: t`Device enrolled`,
    passkeyFailed: t`Passkey confirmation failed`,
    operationsClosed: t`Cloud operations closed`,
    "server-cli": t`Server command`,
  };
  return {
    date: (value: string | null) => (value ? dateTime.format(new Date(value)) : "—"),
    num: (value: number | null) => (value === null ? "—" : number.format(value)),
    /** Leaves nothing to show for zero, so a row holds only what there is. */
    some: (value: number | null) => (value ? number.format(value) : null),
    label: (value: string | null) => (value ? (labels[value] ?? "—") : "—"),
  };
}

function Detail({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

function Details({ children }: { children: ReactNode }) {
  return (
    <dl className="grid grid-cols-1 gap-3 text-body sm:grid-cols-2 lg:grid-cols-3">{children}</dl>
  );
}

/** Short facts of a list row, side by side; an unknown one is left out. */
function Facts({ children }: { children: ReactNode }) {
  return <dl className="flex flex-wrap gap-x-4 gap-y-1 text-body">{children}</dl>;
}

function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
  if (children === null || children === "—") return null;
  return (
    <div className="flex min-w-0 gap-1.5">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words tabular-nums">{children}</dd>
    </div>
  );
}

function RowTitle({ title, badge, end }: { title: ReactNode; badge?: string; end?: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <p className="min-w-0 break-words font-medium">{title}</p>
      {badge && <Badge variant="secondary">{badge}</Badge>}
      {end && <p className="ms-auto shrink-0 font-medium tabular-nums">{end}</p>}
    </div>
  );
}

function Rows({ children }: { children: ReactNode }) {
  return <ul className="divide-y rounded-xl border">{children}</ul>;
}

function Row({ children }: { children: ReactNode }) {
  return <li className="min-w-0 space-y-2 px-4 py-3">{children}</li>;
}

function usePage() {
  const [cursors, setCursors] = useState<string[]>([]);
  return {
    after: cursors.at(-1),
    previous: cursors.length > 0 ? () => setCursors(cursors.slice(0, -1)) : undefined,
    advance: (next: string) => setCursors([...cursors, next]),
    reset: () => setCursors([]),
  };
}

function Paging({ page, next }: { page: ReturnType<typeof usePage>; next: string | null }) {
  if (!page.previous && !next) return null;
  return (
    <div className="flex justify-between gap-2">
      <Button variant="outline" size="sm" disabled={!page.previous} onClick={page.previous}>
        <Trans>Previous page</Trans>
      </Button>
      <Button
        variant="outline"
        size="sm"
        disabled={!next}
        onClick={() => next && page.advance(next)}
      >
        <Trans>Next page</Trans>
      </Button>
    </div>
  );
}

function Total({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-body text-muted-foreground">{label}</dt>
      <dd className="break-words text-heading2 font-medium tabular-nums">{children}</dd>
    </div>
  );
}

function Summary() {
  const { i18n } = useLingui();
  const fmt = useFormats();
  const summary = useQuery({
    ...useSpaceQueries().cloudOperations.summary.queryOptions(),
    ...cloudQuery,
  });
  if (summary.isError || !summary.data)
    return <ReadState pending={summary.isPending} error={summary.error} />;
  const { data } = summary;
  return (
    <div className="space-y-6">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3">
        <Total label={<Trans>New trials today</Trans>}>{fmt.num(data.newTrials)}</Total>
        {data.phoneCodes && (
          <Total label={<Trans>Phone codes used today</Trans>}>
            {`${fmt.num(data.phoneCodes.used)} / ${fmt.num(data.phoneCodes.limit)}`}
          </Total>
        )}
        <Total label={<Trans>Running computers</Trans>}>{fmt.num(data.runningComputers)}</Total>
        <Total label={<Trans>Estimated computer cost today</Trans>}>
          {formatBillingAmount(data.machineCostMicros / 10_000, "usd", i18n.locale)}
        </Total>
        <Total label={<Trans>Awaiting invoice</Trans>}>{fmt.num(data.waitingInvoices)}</Total>
      </dl>
      <SignupSources />
    </div>
  );
}

function SourceCountList({
  title,
  rows,
  fmt,
}: {
  title: ReactNode;
  rows: Array<{ label: string; last30Days: number; allTime: number }>;
  fmt: ReturnType<typeof useFormats>;
}) {
  if (!rows.length) return null;
  return (
    <div className="space-y-2">
      <SectionHeading variant="label">{title}</SectionHeading>
      <Rows>
        {rows.map((row) => (
          <li
            key={row.label}
            className="flex items-center justify-between gap-4 px-4 py-2.5 text-body"
          >
            <span className="min-w-0 truncate">{row.label}</span>
            <span className="flex shrink-0 gap-6 tabular-nums">
              <span>{fmt.num(row.last30Days)}</span>
              <span className="text-muted-foreground">{fmt.num(row.allTime)}</span>
            </span>
          </li>
        ))}
      </Rows>
    </div>
  );
}

function SignupSources() {
  const { t } = useLingui();
  const fmt = useFormats();
  const query = useQuery({
    ...useSpaceQueries().cloudOperations.signupSources.queryOptions(),
    ...cloudQuery,
  });
  if (query.isError || !query.data)
    return <ReadState pending={query.isPending} error={query.error} />;
  const { channels, referringDomains, utmSources } = query.data;
  const empty = !channels.length && !referringDomains.length && !utmSources.length;
  return (
    <div className="space-y-3" data-testid="cloud-signup-sources">
      <div className="flex items-baseline justify-between gap-4">
        <SectionHeading variant="heading">
          <Trans>Where customers heard about VNBot</Trans>
        </SectionHeading>
        {!empty && (
          <span className="flex shrink-0 gap-4 text-label text-muted-foreground">
            <span>
              <Trans>Last 30 days</Trans>
            </span>
            <span>
              <Trans>All time</Trans>
            </span>
          </span>
        )}
      </div>
      {empty ? (
        <p className="text-body text-muted-foreground">{t`No signup source data yet.`}</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          <SourceCountList title={<Trans>Answer</Trans>} rows={channels} fmt={fmt} />
          <SourceCountList
            title={<Trans>Referring site</Trans>}
            rows={referringDomains}
            fmt={fmt}
          />
          <SourceCountList title={<Trans>UTM source</Trans>} rows={utmSources} fmt={fmt} />
        </div>
      )}
    </div>
  );
}

function Customers() {
  const { t } = useLingui();
  const fmt = useFormats();
  const page = usePage();
  const [term, setTerm] = useState("");
  const [search, setSearch] = useState("");
  const query = useQuery({
    ...useSpaceQueries().cloudOperations.customers.queryOptions({
      input: { search, after: page.after },
    }),
    ...cloudQuery,
  });
  return (
    <div className="space-y-3">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          page.reset();
          setSearch(term);
        }}
      >
        <Input
          className="min-w-0 flex-1"
          aria-label={t`Email or name`}
          placeholder={t`Email or name`}
          value={term}
          maxLength={254}
          onChange={(event) => setTerm(event.target.value)}
        />
        <Button type="submit" variant="secondary">
          <Trans>Search</Trans>
        </Button>
      </form>
      {query.isError || !query.data?.rows.length ? (
        <ReadState
          pending={query.isPending}
          error={query.error}
          empty={<Trans>No customers found.</Trans>}
        />
      ) : (
        <Rows>
          {query.data.rows.map((row) => (
            <Row key={row.id}>
              <RowTitle title={row.name} badge={row.plan ? fmt.label(row.plan) : undefined} />
              <Facts>
                <Fact label={<Trans context="VAT invoice field">Email</Trans>}>{row.email}</Fact>
                <Fact label={<Trans>Phone</Trans>}>{row.phone}</Fact>
                {row.plan && row.plan !== "trial" && (
                  <Fact label={<Trans>Status</Trans>}>{fmt.label(row.status)}</Fact>
                )}
                <Fact label={<Trans>Ends on</Trans>}>{fmt.date(row.endsAt)}</Fact>
                <Fact label={<Trans>Plan credits left</Trans>}>{fmt.num(row.planCredits)}</Fact>
                <Fact label={<Trans>Gift credits left</Trans>}>{fmt.some(row.giftCredits)}</Fact>
                <Fact label={<Trans>Purchased credits left</Trans>}>
                  {fmt.some(row.boughtCredits)}
                </Fact>
                <Fact label={<Trans>Friends counted</Trans>}>{fmt.some(row.invitedFriends)}</Fact>
                {row.computer && (
                  <Fact label={<Trans>Computer</Trans>}>
                    {`${fmt.label(row.computer.size)}, ${fmt.label(row.computer.state)}`}
                  </Fact>
                )}
                <Fact label={<Trans>Last activity</Trans>}>{fmt.date(row.lastActivityAt)}</Fact>
              </Facts>
            </Row>
          ))}
        </Rows>
      )}
      <Paging page={page} next={query.data?.next ?? null} />
    </div>
  );
}

function Orders({ canIssue }: { canIssue: boolean }) {
  const page = usePage();
  const [waiting, setWaiting] = useState(false);
  const query = useQuery({
    ...useSpaceQueries().cloudOperations.orders.queryOptions({
      input: { waiting, after: page.after },
    }),
    ...cloudQuery,
  });
  return (
    <div className="space-y-3">
      <Button
        variant={waiting ? "secondary" : "outline"}
        aria-pressed={waiting}
        onClick={() => {
          page.reset();
          setWaiting(!waiting);
        }}
      >
        <Trans>Awaiting invoice</Trans>
      </Button>
      {query.isError || !query.data?.rows.length ? (
        <ReadState
          pending={query.isPending}
          error={query.error}
          empty={
            waiting ? (
              <Trans>No orders are awaiting an invoice.</Trans>
            ) : (
              <Trans>No orders yet.</Trans>
            )
          }
        />
      ) : (
        <Rows>
          {query.data.rows.map((row) => (
            <Order key={row.code} row={row} canIssue={canIssue} />
          ))}
        </Rows>
      )}
      <Paging page={page} next={query.data?.next ?? null} />
    </div>
  );
}

function Order({
  row,
  canIssue,
}: {
  row: RpcOutput<"cloudOperations/orders">["rows"][number];
  canIssue: boolean;
}) {
  const { t, i18n } = useLingui();
  const fmt = useFormats();
  const [details, showDetails] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const operations = useSpaceQueries().cloudOperations;
  const buyer = useQuery({
    ...operations.buyer.queryOptions({ input: { code: row.code } }),
    ...cloudQuery,
    enabled: details && row.hasBuyer && !row.erasedAt,
  });
  const issue = useSave({
    save: (_input: undefined, rpc) => rpc.cloudOperations.issueInvoice({ code: row.code }),
    stale: [
      operations.orders.key(),
      operations.buyer.key(),
      operations.summary.key(),
      operations.audit.key(),
    ],
    onSaved: () => setConfirm(false),
  });
  const vat =
    row.vatRatePercent === null ? null : vatBreakdown(row.amountMinor, row.vatRatePercent);
  const amount = (value: number) => formatBillingAmount(value, row.currency, i18n.locale);
  return (
    <Row>
      <RowTitle title={row.code} badge={fmt.label(row.status)} end={amount(row.amountMinor)} />
      <Facts>
        {vat && (
          <Fact label={<Trans>VAT</Trans>}>
            {`${amount(vat.vatMinor)} (${fmt.num(row.vatRatePercent)}%)`}
          </Fact>
        )}
        <Fact label={<Trans>Paid on</Trans>}>{fmt.date(row.paidAt)}</Fact>
        {row.issuedAt ? (
          <Fact label={<Trans>Invoice</Trans>}>
            <Trans>Issued</Trans>
          </Fact>
        ) : row.status === "paid" ? (
          <Fact label={<Trans>Invoice</Trans>}>
            <Trans>Awaiting invoice</Trans>
          </Fact>
        ) : null}
      </Facts>
      {row.erasedAt ? (
        <p className="text-body text-muted-foreground">
          <Trans>Buyer details were erased.</Trans>
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {row.hasBuyer && !row.erasedAt && (
          <Button
            variant="outline"
            size="sm"
            aria-expanded={details}
            onClick={() => showDetails(!details)}
          >
            <Trans>Buyer details</Trans>
          </Button>
        )}
        {canIssue && row.status === "paid" && !row.issuedAt && (
          <AlertDialog open={confirm} onOpenChange={setConfirm}>
            <AlertDialogTrigger render={<Button size="sm" />}>
              <Trans>Mark as issued</Trans>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  <Trans>Mark invoice as issued?</Trans>
                </AlertDialogTitle>
                <AlertDialogDescription>
                  <Trans>Confirm that the invoice for {row.code} has been issued.</Trans>
                </AlertDialogDescription>
              </AlertDialogHeader>
              {issue.error && <ReadState error={issue.error} />}
              <AlertDialogFooter>
                <AlertDialogCancel disabled={issue.pending}>
                  <Trans>Cancel</Trans>
                </AlertDialogCancel>
                <Button disabled={issue.pending} onClick={() => issue.run(undefined)}>
                  <Trans>Mark as issued</Trans>
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </div>
      {details &&
        !row.erasedAt &&
        (buyer.isError || !buyer.data?.buyer ? (
          <ReadState
            pending={buyer.isPending}
            error={buyer.error}
            empty={
              buyer.data?.erasedAt ? (
                <Trans>Buyer details were erased.</Trans>
              ) : (
                <Trans>No buyer details.</Trans>
              )
            }
          />
        ) : (
          <Details>
            <Detail label={<Trans>Buyer name</Trans>}>{buyer.data.buyer.buyerName ?? "—"}</Detail>
            <Detail label={<Trans>Company</Trans>}>{buyer.data.buyer.companyName ?? "—"}</Detail>
            <Detail label={<Trans>Tax ID</Trans>}>{buyer.data.buyer.taxId ?? "—"}</Detail>
            <Detail label={<Trans>Address</Trans>}>{buyer.data.buyer.address ?? "—"}</Detail>
            <Detail label={t`Phone`}>{buyer.data.buyer.phone ?? "—"}</Detail>
            <Detail label={<Trans>Email</Trans>}>{buyer.data.buyer.email ?? "—"}</Detail>
          </Details>
        ))}
    </Row>
  );
}

function Computers() {
  const page = usePage();
  const fmt = useFormats();
  const query = useQuery({
    ...useSpaceQueries().cloudOperations.computers.queryOptions({ input: { after: page.after } }),
    ...cloudQuery,
  });
  return (
    <div className="space-y-3">
      {query.isError || !query.data?.rows.length ? (
        <ReadState
          pending={query.isPending}
          error={query.error}
          empty={<Trans>No computers are running.</Trans>}
        />
      ) : (
        <Rows>
          {query.data.rows.map((row) => (
            <Row key={row.id}>
              <RowTitle title={row.name ?? row.email ?? "—"} badge={fmt.label(row.size)} />
              <Facts>
                <Fact label={<Trans context="VAT invoice field">Email</Trans>}>{row.email}</Fact>
                <Fact label={<Trans>Running since</Trans>}>{fmt.date(row.runningSince)}</Fact>
                <Fact label={<Trans>Credits used this run</Trans>}>{fmt.num(row.creditsUsed)}</Fact>
              </Facts>
            </Row>
          ))}
        </Rows>
      )}
      <Paging page={page} next={query.data?.next ?? null} />
    </div>
  );
}

type GrantAction =
  | { kind: "add" | "edit"; email: string; role: CloudOperationsGrantRole }
  | { kind: "renew" | "remove"; email: string };

function Grants({ canManage }: { canManage: boolean }) {
  const { t } = useLingui();
  const fmt = useFormats();
  const page = usePage();
  const operations = useSpaceQueries().cloudOperations;
  const query = useQuery({
    ...operations.grants.queryOptions({ input: { after: page.after } }),
    ...cloudQuery,
  });
  const [action, setAction] = useState<GrantAction | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const change = useSave({
    save: (input: { email: string; role: CloudOperationsGrantRole | null }, rpc) =>
      rpc.cloudOperations.setGrant(input),
    stale: [operations.grants.key(), operations.audit.key()],
    onSaved: (result) => {
      setAction(null);
      setCode(result.code);
    },
  });
  const renew = useSave({
    save: (email: string, rpc) => rpc.cloudOperations.renewEnrollment({ email }),
    onSaved: (result) => {
      setAction(null);
      setCode(result.code);
    },
  });
  const pending = change.pending || renew.pending;
  const start = (next: GrantAction) => {
    change.reset();
    renew.reset();
    setAction(next);
  };
  return (
    <div className="space-y-3">
      {canManage && (
        <Button size="sm" onClick={() => start({ kind: "add", email: "", role: "viewer" })}>
          <Trans>Add person</Trans>
        </Button>
      )}
      {canManage && action && "role" in action && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setAction(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {action.kind === "edit" ? <Trans>Edit access</Trans> : <Trans>Add person</Trans>}
              </DialogTitle>
            </DialogHeader>
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                change.run({ email: action.email, role: action.role });
              }}
            >
              <Field>
                <FieldLabel htmlFor="operations-email">
                  <Trans>Email</Trans>
                </FieldLabel>
                <Input
                  id="operations-email"
                  type="email"
                  required
                  maxLength={254}
                  value={action.email}
                  readOnly={action.kind === "edit"}
                  onChange={(event) => setAction({ ...action, email: event.target.value })}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="operations-role">
                  <Trans>Role</Trans>
                </FieldLabel>
                <OptionSelect
                  id="operations-role"
                  value={action.role}
                  options={[
                    { value: "viewer", label: t`Viewer` },
                    { value: "accounting", label: t`Accounting` },
                  ]}
                  onValueChange={(role) => setAction({ ...action, role })}
                />
              </Field>
              {change.error && <ReadState error={change.error} />}
              <DialogFooter>
                <DialogClose render={<Button type="button" variant="outline" disabled={pending} />}>
                  <Trans>Cancel</Trans>
                </DialogClose>
                <Button type="submit" disabled={pending}>
                  <Trans>Save access</Trans>
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
      {canManage && action && !("role" in action) && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) setAction(null);
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {action.kind === "renew" ? (
                  <Trans>Issue a new enrollment code?</Trans>
                ) : (
                  <Trans>Remove this person’s access?</Trans>
                )}
              </AlertDialogTitle>
              <AlertDialogDescription>
                <span className="break-all">{action.email}</span>
                <span className="block">
                  <Trans>This ends access from all devices already enrolled for this person.</Trans>
                </span>
              </AlertDialogDescription>
            </AlertDialogHeader>
            {(renew.error || change.error) && <ReadState error={renew.error ?? change.error} />}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={pending}>
                <Trans>Cancel</Trans>
              </AlertDialogCancel>
              {action.kind === "renew" ? (
                <Button disabled={pending} onClick={() => renew.run(action.email)}>
                  <Trans>Issue new code</Trans>
                </Button>
              ) : (
                <Button
                  variant="destructive"
                  disabled={pending}
                  onClick={() => change.run({ email: action.email, role: null })}
                >
                  <Trans>Remove access</Trans>
                </Button>
              )}
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      {code && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) setCode(null);
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                <Trans>Enrollment code</Trans>
              </AlertDialogTitle>
              <AlertDialogDescription>
                <Trans>
                  Share this code privately with the operator. It expires in 24 hours and can be
                  used once.
                </Trans>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <p className="break-all font-mono">{code}</p>
            <AlertDialogFooter>
              <AlertDialogCancel>
                <Trans>Close</Trans>
              </AlertDialogCancel>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      {query.isError || !query.data?.rows.length ? (
        <ReadState
          pending={query.isPending}
          error={query.error}
          empty={<Trans>No one has been granted access.</Trans>}
        />
      ) : (
        <Rows>
          {query.data.rows.map((row) => (
            <Row key={row.email}>
              <div className="flex items-center gap-2">
                <div className="min-w-0 grow">
                  <p className="break-words font-medium">{row.email}</p>
                  <p className="text-body text-muted-foreground">{fmt.label(row.role)}</p>
                </div>
                {canManage && (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={t`Manage access for ${row.email}`}
                        />
                      }
                    >
                      <Ellipsis aria-hidden="true" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onClick={() => start({ kind: "edit", email: row.email, role: row.role })}
                      >
                        <Trans>Edit access</Trans>
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => start({ kind: "renew", email: row.email })}>
                        <Trans>Issue new code</Trans>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => start({ kind: "remove", email: row.email })}
                      >
                        <Trans>Remove access</Trans>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            </Row>
          ))}
        </Rows>
      )}
      <Paging page={page} next={query.data?.next ?? null} />
    </div>
  );
}

function Audit() {
  const page = usePage();
  const fmt = useFormats();
  const query = useQuery({
    ...useSpaceQueries().cloudOperations.audit.queryOptions({ input: { after: page.after } }),
    ...cloudQuery,
  });
  return (
    <div className="space-y-3">
      {query.isError || !query.data?.rows.length ? (
        <ReadState
          pending={query.isPending}
          error={query.error}
          empty={<Trans>No activity yet.</Trans>}
        />
      ) : (
        <Rows>
          {query.data.rows.map((row) => (
            <Row key={row.id}>
              <RowTitle
                title={fmt.label(row.action)}
                badge={row.role ? fmt.label(row.role) : undefined}
              />
              <Facts>
                <Fact label={<Trans>By</Trans>}>
                  {row.actorEmail === "server-cli" ? fmt.label(row.actorEmail) : row.actorEmail}
                </Fact>
                <Fact label={<Trans>For</Trans>}>
                  {row.action === "operationsClosed" ? null : row.target}
                </Fact>
                <Fact label={<Trans>Time</Trans>}>{fmt.date(row.createdAt)}</Fact>
              </Facts>
            </Row>
          ))}
        </Rows>
      )}
      <Paging page={page} next={query.data?.next ?? null} />
    </div>
  );
}
