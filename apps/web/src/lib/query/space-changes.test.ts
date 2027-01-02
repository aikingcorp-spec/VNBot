import { deferred } from "@rakazo/core/test-async";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";

vi.mock("./query", () => ({ queryClient: new QueryClient() }));

import { queryClient } from "./query";
import {
  isReadChangeKind,
  refreshOnboardingChecklist,
  spaceChanged,
  spaceSignalled,
} from "./space-changes";

const key = (...procedure: string[]) => [
  ["user:user-1", "space:space-1", ...procedure],
  { type: "query" },
];

it("refreshes only an open inventory when its counts change", async () => {
  const client = new QueryClient();
  const queryKey = key("organizations", "integrations");
  client.setQueryData(queryKey, []);
  const observer = new QueryObserver(client, {
    queryKey,
    staleTime: Infinity,
    queryFn: async () => [{ name: "Slack" }],
  });
  const unsubscribe = observer.subscribe(() => {});
  const billing = key("billing", "status");
  client.setQueryData(billing, {});
  await spaceChanged("integrationInventory", client);
  expect(client.getQueryState(billing)?.isInvalidated).toBe(false);
  expect(observer.getCurrentResult().data).toEqual([{ name: "Slack" }]);
  unsubscribe();
  client.clear();
});

it("marks only the reads a change kind covers as stale", async () => {
  const client = new QueryClient();
  const keys = {
    runs: key("runs", "list"),
    history: key("routines", "history"),
    usage: key("usage", "breakdown"),
    routines: key("routines", "list"),
    botShares: key("botShares", "list"),
    routineMentions: key("routines", "listForMentions"),
    bots: key("bots", "list"),
  };
  for (const queryKey of Object.values(keys)) client.setQueryData(queryKey, []);
  const invalidated = () =>
    Object.entries(keys)
      .filter(([, queryKey]) => client.getQueryState(queryKey)?.isInvalidated)
      .map(([name]) => name);

  await spaceChanged("runs", client);
  expect(invalidated()).toEqual(["runs", "history", "usage"]);
  await spaceChanged("routines", client);
  expect(invalidated()).toEqual(["runs", "history", "usage", "routines", "routineMentions"]);
  await spaceChanged("botShares", client);
  expect(invalidated()).toEqual([
    "runs",
    "history",
    "usage",
    "routines",
    "botShares",
    "routineMentions",
  ]);
});

it("marks applied main-role reads stale after a preferences signal, but not scoped ones", async () => {
  const client = new QueryClient();
  const role = (input: Record<string, unknown>) => [
    ["user:user-1", "space:space-1", "models", "role"],
    { type: "query", input },
  ];
  const trusted = key("trustedLinkSites", "list");
  const applied = role({ role: "main", expectedUserId: "user-1" });
  const scoped = role({ role: "main", expectedUserId: "user-1", scope: "account" });
  const bots = key("bots", "list");
  for (const queryKey of [applied, scoped, bots, trusted]) client.setQueryData(queryKey, {});

  await spaceChanged("preferences", client);

  expect(client.getQueryState(trusted)?.isInvalidated).toBe(true);
  expect(client.getQueryState(applied)?.isInvalidated).toBe(true);
  expect(client.getQueryState(scoped)?.isInvalidated).toBe(false);
  expect(client.getQueryState(bots)?.isInvalidated).toBe(false);
});

it("reads the backup offers again after a preferences signal", async () => {
  const client = new QueryClient();
  const backups = key("models", "backups");
  client.setQueryData(backups, []);
  await spaceChanged("preferences", client);
  expect(client.getQueryState(backups)?.isInvalidated).toBe(true);
});

it.each([
  ["spendingLimit", "get"],
  ["paymentWallet", "status"],
])("refreshes %s.%s after an account change", async (group, read) => {
  const client = new QueryClient();
  const query = key(group, read);
  client.setQueryData(query, {});
  await spaceChanged("preferences", client);
  expect(client.getQueryState(query)?.isInvalidated).toBe(true);
});

it("reads the account voice again in other tabs after a preferences signal", async () => {
  const client = new QueryClient();
  const voice = [
    ["user:user-1", "space:space-1", "voice", "realtime", "status"],
    { type: "query" },
  ];
  client.setQueryData(voice, {});

  await spaceChanged("preferences", client);

  expect(client.getQueryState(voice)?.isInvalidated).toBe(true);
});

it("marks the MCP server list and Space access stale after a capabilities signal", async () => {
  const client = new QueryClient();
  const servers = key("mcp", "servers", "list");
  const access = key("mcp", "servers", "spaceAccess");
  const assignments = [key("mcp", "assignments", "all"), key("mcp", "assignments", "list")];
  for (const read of assignments) client.setQueryData(read, []);
  client.setQueryData(access, {});
  const tools = key("mcp", "servers", "tools");
  client.setQueryData(servers, []);
  client.setQueryData(tools, []);

  await spaceChanged("capabilities", client);

  expect(client.getQueryState(servers)?.isInvalidated).toBe(true);
  for (const read of assignments) expect(client.getQueryState(read)?.isInvalidated).toBe(true);
  expect(client.getQueryState(access)?.isInvalidated).toBe(true);
  expect(client.getQueryState(tools)?.isInvalidated).toBe(false);
});

it("marks the vault and the credential provider reads stale after a vault signal", async () => {
  const client = new QueryClient();
  const vault = key("vault", "list");
  const providers = [["user:user-1", "space:space-1"], {}, "credential-providers", "status"];
  const bots = key("bots", "list");
  for (const queryKey of [vault, providers, bots]) client.setQueryData(queryKey, []);

  await spaceChanged("vault", client);

  expect(client.getQueryState(vault)?.isInvalidated).toBe(true);
  expect(client.getQueryState(providers)?.isInvalidated).toBe(true);
  expect(client.getQueryState(bots)?.isInvalidated).toBe(false);
});

it("invalidates memory settings, notes, budgets and suggestions after a memory change", async () => {
  const client = new QueryClient();
  const reads = [
    key("memory", "providerConfig"),
    key("memory", "list"),
    key("memory", "budget"),
    key("memory", "suggestions"),
  ];
  const unrelated = key("bots", "list");
  for (const queryKey of [...reads, unrelated]) client.setQueryData(queryKey, []);

  await spaceChanged("memory", client);

  expect(reads.every((queryKey) => client.getQueryState(queryKey)?.isInvalidated)).toBe(true);
  expect(client.getQueryState(unrelated)?.isInvalidated).toBe(false);
});

it("knows which frames are read changes", () => {
  expect(isReadChangeKind("runs")).toBe(true);
  expect(isReadChangeKind("routines")).toBe(true);
  expect(isReadChangeKind("botShares")).toBe(true);
  expect(isReadChangeKind("computerUpdates")).toBe(false);
  expect(isReadChangeKind("toString")).toBe(false);
});

it("re-reads a completed run when its signal arrives during the first Activity read", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const first = deferred<string[]>();
  const read = vi
    .fn()
    .mockImplementationOnce(() => first.promise)
    .mockResolvedValue(["completed"]);
  const queryKey = key("runs", "list");
  const observer = new QueryObserver(client, { queryKey, queryFn: read });
  const stop = observer.subscribe(() => {});
  try {
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    const changed = spaceChanged("runs", client);
    first.resolve(["running"]);
    await changed;
    await vi.waitFor(() => expect(client.getQueryData(queryKey)).toEqual(["completed"]));
  } finally {
    stop();
    client.clear();
  }
});

it("lets a Space policy read in flight finish, then reads the policy again", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const first = deferred<{ model: null }>();
  const read = vi
    .fn()
    .mockImplementationOnce(() => first.promise)
    .mockResolvedValue({ model: "locked" });
  const queryKey = key("spacePolicy", "get");
  const observer = new QueryObserver(client, { queryKey, queryFn: read });
  const stop = observer.subscribe(() => {});
  try {
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    const signal = read.mock.calls[0]?.[0]?.signal as AbortSignal;
    const changed = spaceChanged("capabilities", client);
    first.resolve({ model: null });
    await changed;
    await vi.waitFor(() => expect(client.getQueryData(queryKey)).toEqual({ model: "locked" }));
    expect(signal.aborted).toBe(false);
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    stop();
    client.clear();
  }
});

it("refreshes open reviews and the owner's access list when a Space grant changes", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const grants = key("pageReviews", "spaceAccess");
  client.setQueryData(grants, ["sales"]);
  const review = key("pageReviews", "get");
  const read = vi
    .fn()
    .mockResolvedValueOnce({ readOnly: false })
    .mockResolvedValueOnce({ readOnly: true })
    .mockRejectedValueOnce(new Error("NOT_FOUND"));
  const observer = new QueryObserver(client, { queryKey: review, queryFn: read });
  const stop = observer.subscribe(() => {});
  try {
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual({ readOnly: false }));
    await spaceChanged("pages", client);
    expect(client.getQueryState(grants)?.isInvalidated).toBe(true);
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual({ readOnly: true }));
    await spaceChanged("pages", client);
    await vi.waitFor(() => expect(observer.getCurrentResult().isError).toBe(true));
  } finally {
    stop();
    client.clear();
  }
});

it("keeps a saved page edit when cancelling an older read and the refresh fails", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const first = deferred<{ title: string }>();
  const read = vi
    .fn()
    .mockImplementationOnce(() => first.promise)
    .mockRejectedValue(new Error("offline"));
  const queryKey = key("pages", "get");
  const observer = new QueryObserver(client, {
    queryKey,
    queryFn: read,
    initialData: { title: "Before" },
  });
  const stop = observer.subscribe(() => {});
  try {
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    client.setQueriesData({ queryKey }, { title: "Saved edit" });
    const changed = spaceChanged("pages", client);
    first.resolve({ title: "Before" });
    await changed;
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(client.getQueryData(queryKey)).toEqual({ title: "Saved edit" });
  } finally {
    stop();
    client.clear();
  }
});

it("does not cancel an unobserved routine read owned by chat synchronization", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const first = deferred<string[]>();
  const read = client.fetchQuery({
    queryKey: key("routines", "list"),
    queryFn: () => first.promise,
  });
  const result = read.then(
    (data) => ({ data }),
    (error: unknown) => ({ error }),
  );
  await spaceChanged("routines", client);
  first.resolve(["updated routine"]);
  expect(await result).toEqual({ data: ["updated routine"] });
  client.clear();
});

it("invalidates an incomplete onboarding checklist on app, capability, and roster changes only", async () => {
  const client = new QueryClient();
  const incomplete = key("onboarding", "checklist");
  client.setQueryData(incomplete, {
    eligible: true,
    creditsEnabled: false,
    totalRewardCents: 0,
    earnedRewardCents: 0,
    steps: [
      { id: "first_message", completed: true, rewardCents: 0 },
      { id: "connect_app", completed: false, rewardCents: 0 },
    ],
  });

  await spaceChanged("capabilities", client);
  expect(client.getQueryState(incomplete)?.isInvalidated).toBe(true);

  client.setQueryData(incomplete, {
    eligible: true,
    creditsEnabled: false,
    totalRewardCents: 0,
    earnedRewardCents: 0,
    steps: [
      { id: "first_message", completed: true, rewardCents: 0 },
      { id: "connect_app", completed: true, rewardCents: 0 },
    ],
  });
  await spaceChanged("integrations", client);
  await refreshOnboardingChecklist(client);
  expect(client.getQueryState(incomplete)?.isInvalidated).toBe(false);
});

it("lets an in-flight onboarding checklist read finish without aborting on rapid signals", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const incomplete = {
    eligible: true,
    creditsEnabled: false,
    totalRewardCents: 0,
    earnedRewardCents: 0,
    steps: [{ id: "connect_app", completed: false, rewardCents: 0 }],
  };
  const complete = {
    ...incomplete,
    steps: [{ id: "connect_app", completed: true, rewardCents: 0 }],
  };
  const first = deferred<typeof incomplete>();
  const read = vi
    .fn()
    .mockImplementationOnce(() => first.promise)
    .mockResolvedValue(complete);
  const queryKey = key("onboarding", "checklist");
  const observer = new QueryObserver(client, { queryKey, queryFn: read });
  const stop = observer.subscribe(() => {});
  try {
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    const signal = read.mock.calls[0]?.[0]?.signal as AbortSignal;
    const changed = spaceChanged("runs", client);
    first.resolve(incomplete);
    await changed;
    await vi.waitFor(() => expect(client.getQueryData(queryKey)).toEqual(complete));
    expect(signal.aborted).toBe(false);
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    stop();
    client.clear();
  }
});

it("stops asking about the button guide once there is nothing to offer", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const guide = key("onboarding", "guideStatus");
  client.setQueryData(guide, { botId: "chief", firstDay: null });
  await spaceChanged("runs", client);
  expect(client.getQueryState(guide)?.isInvalidated).toBe(true);
  client.setQueryData(guide, null);
  await spaceChanged("runs", client);
  await spaceChanged("preferences", client);
  expect(client.getQueryState(guide)?.isInvalidated).toBe(false);
});

it.each(["runs", "integrations"] as const)(
  "shows a new message in an open customer chat after %s",
  async (kind) => {
    const client = new QueryClient();
    const messages = [
      ["user:u", "space:s", "messaging", "customers", "messages"],
      { type: "infinite", input: { chatId: "buyer" } },
    ];
    const open = new QueryObserver(client, {
      queryKey: messages,
      staleTime: Infinity,
      initialData: { pages: [{ messages: ["Hello"] }] },
      queryFn: async () => ({ pages: [{ messages: ["Hello", "Is it available?"] }] }),
    });
    const stop = open.subscribe(() => {});
    const list = key("messaging", "customers", "list");
    const actions = key("messaging", "customers", "actions");
    const channels = key("messaging", "customers", "channels");
    const zalo = key("messaging", "zalo", "list");
    const other = key("messaging", "identities", "list");
    for (const read of [list, actions, channels, zalo, other]) client.setQueryData(read, []);
    let focused = false;
    vi.stubGlobal("document", { visibilityState: "visible", hasFocus: () => focused });
    await spaceChanged(kind, client);
    // Nobody is looking, and reading the chat would mark it read.
    expect(open.getCurrentResult().data?.pages[0]?.messages).toEqual(["Hello"]);
    focused = true;
    await spaceChanged(kind, client);
    vi.unstubAllGlobals();
    expect(open.getCurrentResult().data?.pages[0]?.messages).toEqual(["Hello", "Is it available?"]);
    for (const read of [list, actions])
      expect(client.getQueryState(read)?.isInvalidated).toBe(true);
    for (const read of [channels, zalo])
      expect(client.getQueryState(read)?.isInvalidated).toBe(kind === "integrations");
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
    stop();
    client.clear();
  },
);

it("keeps reading a shop whose customers write faster than it can be read", async () => {
  vi.useFakeTimers();
  let written = 0;
  let cancelled = 0;
  const read = vi.fn(async ({ signal }: { signal: AbortSignal }) => {
    signal.addEventListener("abort", () => cancelled++);
    const seen = written;
    await new Promise((resolve) => setTimeout(resolve, 400));
    return seen;
  });
  const seen: unknown[] = [];
  const observer = new QueryObserver(queryClient, {
    queryKey: key("messaging", "customers", "list"),
    queryFn: read,
  });
  const stop = observer.subscribe(({ data }) => seen.push(data));
  try {
    // Fifty messages in five seconds, each over before the read that it starts could be.
    for (; written < 50; written++) {
      void spaceSignalled("integrations");
      await vi.advanceTimersByTimeAsync(100);
    }
    const during = Math.max(...seen.map(Number).filter(Number.isFinite));
    expect(during).toBeGreaterThan(20);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(observer.getCurrentResult().data).toBe(50);
    expect(cancelled).toBe(0);
    expect(read.mock.calls.length).toBeLessThan(10);
  } finally {
    stop();
    queryClient.clear();
    vi.useRealTimers();
  }
});

it("matches the whole procedure below the session and Space", async () => {
  const client = new QueryClient();
  const direct = key("connections", "list");
  const nested = key("messaging", "connections", "list");
  for (const read of [direct, nested]) client.setQueryData(read, []);
  await spaceChanged("integrations", client);
  expect(client.getQueryState(direct)?.isInvalidated).toBe(true);
  expect(client.getQueryState(nested)?.isInvalidated).toBe(false);
});

it("refreshes installed plugins without refreshing a plain catalog", async () => {
  const client = new QueryClient();
  const catalog = key("connections", "catalog"),
    plugins = [...catalog, "integrations"];
  for (const read of [catalog, plugins]) client.setQueryData(read, {});
  await spaceChanged("capabilities", client);
  expect(client.getQueryState(plugins)?.isInvalidated).toBe(true);
  expect(client.getQueryState(catalog)?.isInvalidated).toBe(false);
});

it("refreshes the waiting cards without rereading run history on connector removal", async () => {
  const client = new QueryClient();
  const dashboard = key("dashboard", "list");
  const runs = key("runs", "list");
  for (const queryKey of [dashboard, runs]) client.setQueryData(queryKey, []);
  await spaceChanged("dashboard", client);
  expect(client.getQueryState(dashboard)?.isInvalidated).toBe(true);
  expect(client.getQueryState(runs)?.isInvalidated).toBe(false);
});
