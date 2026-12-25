// @vitest-environment jsdom

import type { Deferred } from "@rakazo/core/test-async";
import { deferred, flush } from "@rakazo/core/test-async";
import type * as UiWeb from "@rakazo/ui-web";
import { toast } from "@rakazo/ui-web";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";

const language = vi.hoisted(() => ({ locale: "en" }));
const api = vi.hoisted(() => ({
  notifications: { subscribe: vi.fn() },
  bots: { list: vi.fn() },
  tickets: {
    list: vi.fn(),
    update: vi.fn(),
    create: vi.fn(),
    comment: vi.fn(),
    comments: vi.fn(),
  },
}));
vi.mock("../../lib/query/rpc", () => ({
  rpc: api,
  rpcForSpace: () => api,
  createSpaceRpc: () => api,
  selectedSpaceId: () => null,
}));
vi.mock("../../lib/locale/relative-time", () => ({ formatRelativeTime: () => "5m ago" }));
vi.mock("../../components/WindowChrome", () => ({ WindowChrome: () => null }));
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => text + part + String(values[index] ?? ""), "");
  return {
    useLingui: () => ({ t, i18n: language }),
    Trans: ({ children }: { children: ReactNode }) => children,
  };
});
vi.mock("@rakazo/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children?: ReactNode }) => (
    <div data-testid="chat-markdown">{children}</div>
  ),
}));
vi.mock("@rakazo/ui-web", async (importOriginal) => {
  const actual = await importOriginal<typeof UiWeb>();
  const Container = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    ...actual,
    Button: (props: ComponentProps<"button">) => <button {...props} />,
    Dialog: ({
      children,
      disablePointerDismissal,
      onOpenChange,
    }: {
      children?: ReactNode;
      disablePointerDismissal?: boolean;
      onOpenChange: (open: boolean) => void;
    }) => (
      <div>
        {children}
        <button
          type="button"
          aria-label="Dialog backdrop"
          onClick={() => {
            if (!disablePointerDismissal) onOpenChange(false);
          }}
        />
        <button type="button" aria-label="Close" onClick={() => onOpenChange(false)} />
      </div>
    ),
    DialogContent: Container,
    DialogHeader: Container,
    DialogTitle: Container,
    Input: (props: ComponentProps<"input">) => <input {...props} />,
    Textarea: (props: ComponentProps<"textarea">) => <textarea {...props} />,
    toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
  };
});

import { BoardPage } from "./Board";

/** Query results reach components on a timer, real or fake. */
async function settle() {
  await act(async () => {
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
    else await flush();
  });
}

function bot(id: string, name: string) {
  return { id, name };
}

function ticket(
  title: string,
  id: string,
  status = "todo",
  ref = "RAK-1",
  assigneeBotId: string | null = null,
  description: string | null = null,
) {
  return {
    id,
    boardId: "board-1",
    spaceId: "space-1",
    number: 1,
    ref,
    title,
    description,
    status,
    priority: "normal",
    assigneeBotId,
    createdByBotId: null,
    createdByUserId: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    completedAt: null,
    archivedAt: null,
  };
}

let client: QueryClient;
beforeEach(() => {
  language.locale = "en";
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.info).mockClear();
  // Retry and reconnect waits are jittered; pin them to their unjittered values.
  vi.spyOn(Math, "random").mockReturnValue(0);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

async function renderBoard(
  stream?: AsyncIterable<{ type: "board" }>,
  refusal?: unknown,
  entry = "/app/board",
) {
  api.notifications.subscribe.mockReset();
  api.notifications.subscribe.mockResolvedValue(
    stream ?? {
      [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }),
    },
  );
  if (refusal) api.notifications.subscribe.mockRejectedValueOnce(refusal);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <BoardPage />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  // Let query results reach the screen.
  await settle();
  return {
    container,
    async cleanup() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

it.each(["/app/board", "/app/board?view=table"])(
  "shows loading until the first ticket list confirms %s is empty",
  async (entry) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
    const firstList = deferred<{ tickets: ReturnType<typeof ticket>[] }>();
    api.tickets.list.mockReset().mockReturnValue(firstList.promise);
    const page = await renderBoard(undefined, undefined, entry);
    try {
      expect(page.container.textContent).not.toContain("Track work from start to finish here.");
      expect(page.container.querySelector('[role="status"][aria-label="Loading"]')).not.toBeNull();

      await act(async () => firstList.resolve({ tickets: [] }));
      await settle();
      expect(page.container.querySelector('[data-slot="spinner"]')).toBeNull();
      expect(page.container.textContent).toContain("Track work from start to finish here.");
    } finally {
      await page.cleanup();
      vi.unstubAllGlobals();
    }
  },
);

it("does not show loading or an empty board after the first ticket list fails", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockReset().mockRejectedValue(new Error("Tickets unavailable"));
  const page = await renderBoard();
  try {
    expect(page.container.querySelector('[role="alert"]')?.textContent).toContain(
      "Tickets unavailable",
    );
    expect(page.container.querySelector('[data-slot="spinner"]')).toBeNull();
    expect(page.container.textContent).not.toContain("Track work from start to finish here.");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("renders status columns and opens a ticket with comments", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockResolvedValue({
    tickets: [ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1", "Details")],
  });
  api.tickets.comments.mockResolvedValue([
    {
      id: "comment-1",
      body: "Ready",
      authorName: "Board tester",
      createdAt: "2026-10-10T10:00:00Z",
    },
    { id: "comment-2", body: "Reviewed", authorName: "Helper", createdAt: "2026-10-10T10:01:00Z" },
  ]);
  const page = await renderBoard();
  try {
    expect(
      Array.from(page.container.querySelectorAll("h2")).map((node) => node.textContent),
    ).toEqual(["To do", "In progress", "In review", "Blocked", "Done", "Won't do"]);
    await act(async () =>
      (
        page.container.querySelector('[data-testid="board-card-ticket-1"]') as HTMLButtonElement
      ).click(),
    );
    await settle();
    expect(page.container.querySelector('[data-testid="ticket-description"]')?.textContent).toBe(
      "Details",
    );
    expect(page.container.textContent).toContain(
      "Changing the bot or status does not stop a run. To stop it, open the bot's chat.",
    );
    expect(page.container.querySelector('[data-testid="ticket-comments"]')?.textContent).toContain(
      "Ready",
    );
    const comments = page.container.querySelector('[data-testid="ticket-comments"]')!;
    expect(comments.textContent).toContain("Board tester");
    expect(comments.textContent).toContain("Helper");
    expect(Array.from(comments.querySelectorAll("time")).map((node) => node.textContent)).toEqual([
      "5m ago",
      "5m ago",
    ]);
    const submitButtons = page.container.querySelectorAll('button[type="submit"]');
    expect(Array.from(submitButtons).map((node) => node.textContent)).toEqual(["Comment"]);
    expect(api.tickets.comments).toHaveBeenCalledWith({ ticketId: "ticket-1" }, expect.anything());
  } finally {
    await page.cleanup();
  }
});

it("rolls back a failed drag and distinguishes a saved status from stopping a run", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockResolvedValue({
    tickets: [ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1")],
  });
  const moving = deferred();
  api.tickets.comments.mockReset().mockResolvedValue([]);
  api.tickets.update.mockReset().mockReturnValue(moving.promise);
  const page = await renderBoard();
  try {
    const card = () => page.container.querySelector('[data-testid="board-card-ticket-1"]')!;
    const done = page.container.querySelector('[aria-labelledby="board-column-done"]')!;
    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (type: string, value: string) => data.set(type, value),
      getData: (type: string) => data.get(type),
    };
    const dragEvent = (type: string) =>
      Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer });

    await act(async () => card().dispatchEvent(dragEvent("dragstart")));
    await act(async () => done.dispatchEvent(dragEvent("drop")));
    expect(api.tickets.update).toHaveBeenCalledExactlyOnceWith({
      id: "ticket-1",
      status: "done",
    });
    expect(card().closest("section")).toBe(done);
    await act(async () => (card() as HTMLButtonElement).click());
    const status = page.container.querySelector<HTMLButtonElement>('[id$="-status"]')!;
    expect(status.textContent).toBe("Done");
    expect(status.disabled).toBe(true);

    await act(async () => moving.reject(new TypeError("Failed to fetch")));
    expect(card().closest("section")?.getAttribute("aria-labelledby")).toBe("board-column-todo");
    expect(status.textContent).toBe("To do");
    expect(status.disabled).toBe(false);
    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Could not reach the server");
    expect(page.container.querySelector('[role="alert"]')).toBeNull();

    const saved = ticket("Ship", "ticket-1", "done", "RAK-1", "bot-1");
    api.tickets.update.mockResolvedValue(saved);
    api.tickets.list.mockResolvedValue({ tickets: [saved] });
    await act(async () =>
      page.container.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click(),
    );
    await act(async () => card().dispatchEvent(dragEvent("dragstart")));
    await act(async () => done.dispatchEvent(dragEvent("drop")));
    await settle();
    expect(card().closest("section")).toBe(done);
    expect(toast.info).toHaveBeenCalledExactlyOnceWith(
      "Ticket status updated. To stop a run, open the bot's chat.",
    );
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("offers work in Vietnamese and separates assignment from running", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  language.locale = "vi";
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockResolvedValue({ tickets: [] });
  const page = await renderBoard();
  try {
    expect(page.container.textContent).toContain("Track work from start to finish here.");
    const button = [...page.container.querySelectorAll("button")].find(
      (node) => node.textContent === "Tạo phiếu việc",
    )!;
    await act(async () => button.click());
    expect(page.container.textContent).toContain("Giao cho bot");
    expect(page.container.textContent).toContain("Tạo và giao việc");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it.each(["/app/board", "/app/board?view=table"])(
  "distinguishes unassigned tickets from unavailable bots in %s",
  async (entry) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    api.bots.list.mockResolvedValue([]);
    api.tickets.list.mockResolvedValue({
      tickets: [ticket("Ship", "a"), ticket("Review", "b", "todo", "REF-2", "retired")],
    });
    const page = await renderBoard(undefined, undefined, entry);
    try {
      expect(page.container.textContent).toContain("Unassigned");
      expect(page.container.textContent).toContain("Bot unavailable");
      expect(page.container.textContent).not.toContain("retired");
    } finally {
      await page.cleanup();
      vi.unstubAllGlobals();
    }
  },
);

it("creates a ticket without a status picker", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockResolvedValue({ tickets: [] });
  api.tickets.create.mockResolvedValue({});
  const page = await renderBoard();
  try {
    expect(page.container.textContent).toContain("Track work from start to finish here.");
    await act(async () =>
      Array.from(page.container.querySelectorAll("button"))
        .find((button) => button.textContent === "New task")!
        .click(),
    );
    expect(
      Array.from(page.container.querySelectorAll("label")).map((label) => label.textContent),
    ).not.toContain("Status");
    const input = page.container.querySelector<HTMLInputElement>('input[id$="-title"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "Launch",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      page.container
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(api.tickets.create).toHaveBeenCalledWith({
      title: "Launch",
      description: "",
      assigneeBotId: "bot-1",
      priority: "normal",
    });
  } finally {
    await page.cleanup();
  }
});

function liveStream() {
  let pending: Deferred<IteratorResult<{ type: "board" }>> | undefined;
  return {
    stream: {
      [Symbol.asyncIterator]: () => ({
        next: () => {
          pending = deferred();
          return pending.promise;
        },
      }),
    },
    event: () => pending?.resolve({ done: false, value: { type: "board" } }),
    end: () => pending?.resolve({ done: true, value: undefined }),
    error: () => pending?.reject(new Error("Disconnected")),
  };
}

it("saves only edits and refreshes comments for the open ticket", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper"), bot("bot-2", "Other")]);
  api.tickets.list.mockResolvedValue({
    tickets: [ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1", "Details")],
  });
  api.tickets.comments.mockReset().mockResolvedValue([{ id: "comment-1", body: "Ready" }]);
  api.tickets.update.mockReset().mockResolvedValue({});
  const live = liveStream();
  const page = await renderBoard(live.stream);
  try {
    await act(async () =>
      (
        page.container.querySelector('[data-testid="board-card-ticket-1"]') as HTMLButtonElement
      ).click(),
    );
    await settle();
    const description = page.container.querySelector<HTMLTextAreaElement>(
      '[data-testid="ticket-description"]',
    )!;
    async function editDescription(value: string) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
          description,
          value,
        );
        description.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await editDescription("Draft details");
    api.tickets.comments.mockResolvedValue([{ id: "comment-2", body: "Bot progress" }]);
    api.tickets.list.mockResolvedValue({
      tickets: [ticket("Ship", "ticket-1", "doing", "RAK-1", "bot-2", "Bot updated the details")],
    });
    await act(async () => live.event());
    await settle();
    expect(page.container.querySelector('[data-testid="ticket-comments"]')?.textContent).toContain(
      "Bot progress",
    );
    expect(description.value).toBe("Draft details");
    await editDescription("Details");
    expect(description.value).toBe("Bot updated the details");

    const input = page.container.querySelector<HTMLInputElement>('input[id$="-title"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "Ship today",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      page.container
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(api.tickets.update).toHaveBeenCalledWith({ id: "ticket-1", title: "Ship today" });
  } finally {
    await page.cleanup();
  }
});

it.each(["end", "error"] as const)(
  "reconnects after subscription %s and stops on unmount",
  async (failure) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
    api.tickets.list.mockReset().mockResolvedValue({ tickets: [] });
    const live = liveStream();
    const page = await renderBoard(live.stream);
    try {
      const reconnected = liveStream();
      api.notifications.subscribe.mockResolvedValue(reconnected.stream);
      await act(async () => live[failure]());
      const calls = api.tickets.list.mock.calls.length;
      api.tickets.list.mockResolvedValue({ tickets: [ticket("After reconnect", "ticket-1")] });
      await act(async () => vi.advanceTimersByTimeAsync(1_000));
      expect(api.notifications.subscribe).toHaveBeenCalledTimes(2);
      await act(async () => reconnected.event());
      await settle();
      expect(api.tickets.list).toHaveBeenCalledTimes(calls + 1);
      await act(async () => {
        await vi.waitFor(() => expect(page.container.textContent).toContain("After reconnect"));
      });
      await act(async () => reconnected.end());
      await page.cleanup();
      await act(async () => vi.advanceTimersByTimeAsync(5_000));
      expect(api.notifications.subscribe).toHaveBeenCalledTimes(2);
      expect(api.notifications.subscribe.mock.calls[1]![1].signal.aborted).toBe(true);
    } finally {
      if (page.container.isConnected) await page.cleanup();
      vi.useRealTimers();
    }
  },
);

it.each([
  [403, 1],
  [404, 1],
  [503, 2],
])("after a %i subscribing, reconnect attempts total %i", async (status, attempts) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  api.bots.list.mockResolvedValue([]);
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [] });
  const page = await renderBoard(undefined, Object.assign(new Error("Refused"), { status }));
  try {
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(api.notifications.subscribe).toHaveBeenCalledTimes(attempts);
    const alert = page.container.querySelector('[role="alert"]');
    if (attempts === 1) expect(alert?.textContent).toContain("Live task updates are unavailable.");
    else expect(alert).toBeNull();
  } finally {
    await page.cleanup();
    vi.useRealTimers();
  }
});

it("renders the back control as a plain link", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([]);
  api.tickets.list.mockResolvedValue({ tickets: [] });
  const page = await renderBoard();
  try {
    const back = page.container.querySelector('a[href="/app"]');
    if (!back) throw new Error("Missing back link");
    expect(back.hasAttribute("type")).toBe(false);
    expect(back.hasAttribute("role")).toBe(false);
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("reopens with cached tickets and refreshes them in the background", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [ticket("Cached", "ticket-1")] });
  const first = await renderBoard();
  expect(first.container.textContent).toContain("Cached");
  await first.cleanup();
  await client.invalidateQueries();

  let finish: Deferred<{ tickets: ReturnType<typeof ticket>[] }> | undefined;
  api.tickets.list.mockImplementation(() => {
    finish = deferred();
    return finish.promise;
  });
  const page = await renderBoard();
  try {
    // Painted from the cache while the refresh is still out.
    expect(page.container.textContent).toContain("Cached");
    expect(page.container.querySelector('[data-slot="spinner"]')).toBeNull();
    expect(page.container.textContent).not.toContain("Track work from start to finish here.");
    await act(async () => finish?.resolve({ tickets: [ticket("Fresh", "ticket-1")] }));
    await act(async () => {
      await vi.waitFor(() => expect(page.container.textContent).toContain("Fresh"));
    });
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

async function openTicketAndTypeComment(page: { container: HTMLElement }, text: string) {
  await act(async () =>
    (
      page.container.querySelector('[data-testid="board-card-ticket-1"]') as HTMLButtonElement
    ).click(),
  );
  await settle();
  return typeComment(page, text);
}

async function typeComment(page: { container: HTMLElement }, text: string) {
  const box = page.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return box;
}

async function openTicketAndComment(page: { container: HTMLElement }, text: string) {
  const box = await openTicketAndTypeComment(page, text);
  const form = box.closest("form")!;
  await act(async () =>
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  return box;
}

function commentsText(page: { container: HTMLElement }) {
  return page.container.querySelector('[data-testid="ticket-comments"]')?.textContent ?? "";
}

it("shows every comment when one is posted before the first read lands", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockResolvedValue({
    tickets: [ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1")],
  });
  const posted = { id: "comment-2", body: "New note", createdAt: "2026-10-10T10:01:00Z" };
  const earlier = { id: "comment-1", body: "Ready", createdAt: "2026-10-10T10:00:00Z" };
  // The first read never answers; the read after posting has both.
  api.tickets.comments
    .mockReset()
    .mockImplementationOnce(() => new Promise(() => undefined))
    .mockResolvedValue([earlier, posted]);
  api.tickets.comment.mockReset().mockResolvedValue(posted);
  const page = await renderBoard();
  try {
    const box = await openTicketAndComment(page, "New note");
    await settle();
    expect(box.value).toBe("");
    await vi.waitFor(() => {
      expect(commentsText(page)).toContain("Ready");
      expect(commentsText(page)).toContain("New note");
    });
  } finally {
    await page.cleanup();
  }
});

it("keeps the next draft without repeating a comment already received live", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockResolvedValue({
    tickets: [ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1")],
  });
  const earlier = { id: "comment-1", body: "Ready", createdAt: "2026-10-10T10:00:00Z" };
  const posted = { id: "comment-2", body: "New note", createdAt: "2026-10-10T10:01:00Z" };
  api.tickets.comments.mockReset().mockResolvedValue([earlier]);
  let answerPost!: Deferred<typeof posted>;
  api.tickets.comment.mockReset().mockImplementation(() => {
    answerPost = deferred();
    return answerPost.promise;
  });
  const live = liveStream();
  const page = await renderBoard(live.stream);
  try {
    await openTicketAndComment(page, "New note");
    const draft = await typeComment(page, "Next comment");
    // A live refresh lands with the new comment before the post answers.
    api.tickets.comments.mockResolvedValue([earlier, posted]);
    await act(async () => live.event());
    await settle();
    expect(commentsText(page)).toContain("New note");
    // Every later read hangs, so only the post's own write can change the list now.
    api.tickets.comments.mockImplementation(() => new Promise(() => undefined));
    await act(async () => answerPost.resolve(posted));
    await settle();
    expect(commentsText(page).split("New note")).toHaveLength(2);
    expect(draft.value).toBe("Next comment");
    expect(api.tickets.comment).toHaveBeenCalledTimes(1);
  } finally {
    await page.cleanup();
  }
});

async function openNewTicket(page: { container: HTMLElement }, title: string) {
  await act(async () =>
    Array.from(page.container.querySelectorAll("button"))
      .find((button) => button.textContent === "New task")!
      .click(),
  );
  const input = page.container.querySelector<HTMLInputElement>('input[id$="-title"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, title);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const form = page.container.querySelector("form")!;
  return {
    submit: () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    create: () =>
      Array.from(page.container.querySelectorAll("button")).find(
        (button) => button.textContent === "Create and assign",
      ),
  };
}

it("keeps an unsaved title when the new ticket dialog backdrop is clicked", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockResolvedValue({ tickets: [] });
  const page = await renderBoard();
  try {
    await openNewTicket(page, "Launch");
    await act(async () =>
      page.container.querySelector<HTMLButtonElement>('[aria-label="Dialog backdrop"]')!.click(),
    );
    expect(page.container.querySelector<HTMLInputElement>('input[id$="-title"]')?.value).toBe(
      "Launch",
    );
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("keeps an unsaved comment when the existing ticket dialog backdrop is clicked", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockResolvedValue({
    tickets: [ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1")],
  });
  api.tickets.comments.mockReset().mockResolvedValue([]);
  const page = await renderBoard();
  try {
    await openTicketAndTypeComment(page, "A draft comment");
    await act(async () =>
      page.container.querySelector<HTMLButtonElement>('[aria-label="Dialog backdrop"]')!.click(),
    );
    expect(
      page.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]')?.value,
    ).toBe("A draft comment");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("creates one ticket when submitted twice, holds the form meanwhile, then lists it and closes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [] });
  const creating = deferred<object>();
  api.tickets.create.mockReset().mockReturnValue(creating.promise);
  const page = await renderBoard();
  try {
    const form = await openNewTicket(page, "Launch");
    await act(async () => {
      form.submit();
      form.submit();
    });
    expect(api.tickets.create).toHaveBeenCalledTimes(1);
    expect(form.create()?.disabled).toBe(true);
    expect(toast.success).not.toHaveBeenCalled();

    const reads = api.tickets.list.mock.calls.length;
    api.tickets.list.mockResolvedValue({ tickets: [ticket("Launch", "ticket-1")] });
    await act(async () => creating.resolve({}));
    await settle();
    expect(api.tickets.list).toHaveBeenCalledTimes(reads + 1);
    expect(form.create()).toBeUndefined();
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "Assignment saved. Check the bot's chat for activity.",
    );
    expect(page.container.querySelector('[data-testid="board-card-ticket-1"]')).not.toBeNull();
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it.each([
  ["queued", "Assignment saved. The bot's run was queued."],
  [
    "board_disabled",
    "Ticket saved. Automatic assignment from the board is off for this bot. Send the task in chat.",
  ],
  ["not_queued", "Ticket saved. No run was queued. Check the assignment and ticket status."],
])(
  "reports %s only when the server confirms the assignment outcome",
  async (assignment, message) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
    api.tickets.list.mockReset().mockResolvedValue({ tickets: [] });
    api.tickets.create
      .mockReset()
      .mockResolvedValue({ ...ticket("Review", "ticket-1"), assignment });
    const page = await renderBoard();
    try {
      const form = await openNewTicket(page, "Review");
      await act(async () => form.submit());
      await settle();
      expect(assignment === "queued" ? toast.success : toast.info).toHaveBeenCalledExactlyOnceWith(
        message,
      );
      expect(api.tickets.create).toHaveBeenCalledTimes(1);
    } finally {
      await page.cleanup();
      vi.unstubAllGlobals();
    }
  },
);

it("shows why a ticket was not saved and offers the form again", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [] });
  api.tickets.create.mockReset().mockRejectedValue(new TypeError("Failed to fetch"));
  const page = await renderBoard();
  try {
    const form = await openNewTicket(page, "Launch");
    await act(async () => form.submit());
    await settle();
    expect(page.container.querySelector('[role="alert"]')?.textContent).toBe(
      "Could not reach the server",
    );
    expect(form.create()?.disabled).toBe(false);
    expect(toast.success).not.toHaveBeenCalled();
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("closes a saved ticket even when the board cannot be read again", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [] });
  api.tickets.create.mockReset().mockResolvedValue({});
  const page = await renderBoard();
  try {
    const form = await openNewTicket(page, "Launch");
    api.tickets.list.mockRejectedValue(new TypeError("Failed to fetch"));
    await act(async () => form.submit());
    await settle();
    // Left open with an error, a second Create would add the ticket twice.
    expect(form.create()).toBeUndefined();
    expect(api.tickets.create).toHaveBeenCalledTimes(1);
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it.each([
  ["todo", "Assignment saved. Check the bot's chat for activity."],
  ["done", "Assignment saved. Finished tickets do not start a new run."],
])("reports one reassignment for a %s ticket only after saving", async (status, message) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper"), bot("bot-2", "Reviewer")]);
  const original = ticket("Ship", "ticket-1", status, "REF-1", "bot-1");
  const reassigned = { ...original, assigneeBotId: "bot-2" };
  const response = deferred<typeof reassigned>();
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [original] });
  api.tickets.comments.mockReset().mockResolvedValue([]);
  api.tickets.update.mockReset().mockReturnValue(response.promise);
  const page = await renderBoard();
  try {
    const card = page.container.querySelector<HTMLButtonElement>(
      '[data-testid="board-card-ticket-1"]',
    )!;
    await act(async () => card.click());
    const owner = page.container.querySelector<HTMLButtonElement>('[id$="-owner"]')!;
    await act(async () => owner.click());
    const reviewer = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (option) => option.textContent === "Reviewer",
    )!;
    await act(async () => reviewer.click());
    expect(owner.disabled).toBe(true);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
    api.tickets.list.mockResolvedValue({ tickets: [reassigned] });
    await act(async () => response.resolve(reassigned));
    await settle();
    expect(api.tickets.update).toHaveBeenCalledExactlyOnceWith({
      id: "ticket-1",
      assigneeBotId: "bot-2",
    });
    expect(status === "done" ? toast.info : toast.success).toHaveBeenCalledExactlyOnceWith(message);
    expect(owner.disabled).toBe(false);
    expect(card.textContent).toContain("Reviewer");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

async function selectHighPriority(container: HTMLElement) {
  const priority = container.querySelector<HTMLButtonElement>('[id$="-priority"]')!;
  await act(async () => priority.click());
  const high = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
    (option) => option.textContent === "High",
  )!;
  await act(async () => high.click());
  return priority;
}

it("keeps a live ticket update when an older save response has the same timestamp", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  const original = ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1");
  const saved = { ...original, priority: "high" };
  const liveTicket = { ...saved, title: "Ship today", status: "doing" };
  const response = deferred<typeof saved>();
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [original] });
  api.tickets.comments.mockReset().mockResolvedValue([]);
  api.tickets.update.mockReset().mockReturnValue(response.promise);
  const live = liveStream();
  const page = await renderBoard(live.stream);
  try {
    const card = () =>
      page.container.querySelector<HTMLButtonElement>('[data-testid="board-card-ticket-1"]')!;
    await act(async () => card().click());
    const priority = await selectHighPriority(page.container);

    api.tickets.list.mockResolvedValue({ tickets: [liveTicket] });
    await act(async () => live.event());
    await settle();
    expect(card().textContent).toContain("Ship today");

    api.tickets.list.mockRejectedValue(new TypeError("Failed to fetch"));
    await act(async () => response.resolve(saved));
    await settle();
    expect(priority.disabled).toBe(false);
    expect(card().textContent).toContain("Ship today");
    expect(card().closest("section")?.getAttribute("aria-labelledby")).toBe("board-column-doing");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("keeps the ticket dialog open when a status change moves it out of Open tasks", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  const original = ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1");
  const done = { ...original, status: "done" };
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [original] });
  api.tickets.comments.mockReset().mockResolvedValue([]);
  api.tickets.update.mockReset().mockImplementation(async () => {
    api.tickets.list.mockResolvedValue({ tickets: [] });
    return done;
  });
  const page = await renderBoard(undefined, undefined, "/app/board?tickets=open");
  try {
    await openTicketAndTypeComment(page, "A draft comment");
    const status = page.container.querySelector<HTMLButtonElement>('[id$="-status"]')!;
    await act(async () => status.click());
    const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
      (item) => item.textContent === "Done",
    )!;
    await act(async () => option.click());
    await settle();

    expect(api.tickets.update).toHaveBeenCalledExactlyOnceWith({ id: "ticket-1", status: "done" });
    expect(page.container.querySelector('[data-testid="board-card-ticket-1"]')).toBeNull();
    expect(page.container.querySelector('[id$="-status"]')?.textContent).toBe("Done");
    expect(
      page.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]')?.value,
    ).toBe("A draft comment");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("reports a failed dropdown save after the ticket dialog closes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(toast.error).mockClear();
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  const original = ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1");
  const response = deferred();
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [original] });
  api.tickets.comments.mockReset().mockResolvedValue([]);
  api.tickets.update.mockReset().mockReturnValue(response.promise);
  const page = await renderBoard();
  try {
    const card = page.container.querySelector<HTMLButtonElement>(
      '[data-testid="board-card-ticket-1"]',
    )!;
    await act(async () => card.click());
    await selectHighPriority(page.container);
    const close = page.container.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
    await act(async () => close.click());
    expect(page.container.querySelector('[id$="-priority"]')).toBeNull();

    await act(async () => response.reject(new TypeError("Failed to fetch")));
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Could not reach the server");
    expect(card.textContent).not.toContain("High");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("clears an earlier comment error before saving a dropdown choice", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  const original = ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1");
  const updated = { ...original, priority: "high" };
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [original] });
  api.tickets.comments.mockReset().mockResolvedValue([]);
  api.tickets.comment.mockReset().mockRejectedValue(new TypeError("Failed to fetch"));
  api.tickets.update.mockReset().mockImplementation(async () => {
    api.tickets.list.mockResolvedValue({ tickets: [updated] });
    return updated;
  });
  const page = await renderBoard();
  try {
    await openTicketAndComment(page, "A draft comment");
    expect(page.container.querySelector('[role="alert"]')?.textContent).toBe(
      "Could not reach the server",
    );

    const priority = await selectHighPriority(page.container);
    await settle();

    expect(api.tickets.update).toHaveBeenCalledExactlyOnceWith({
      id: "ticket-1",
      priority: "high",
    });
    expect(priority.textContent).toBe("High");
    expect(page.container.querySelector('[role="alert"]')).toBeNull();
    expect(
      page.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]')?.value,
    ).toBe("A draft comment");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("holds the comment box while a comment posts, and says when it fails", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockReset().mockResolvedValue({
    tickets: [ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1")],
  });
  api.tickets.comments.mockReset().mockResolvedValue([]);
  const posting = deferred<object>();
  api.tickets.comment.mockReset().mockReturnValue(posting.promise);
  const page = await renderBoard();
  try {
    await openTicketAndComment(page, "New note");
    const box = page.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]');
    const post = () =>
      Array.from(page.container.querySelectorAll("button")).find(
        (button) => button.textContent === "Comment",
      );
    expect(post()?.disabled).toBe(true);
    await act(async () =>
      box!.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(api.tickets.comment).toHaveBeenCalledTimes(1);

    await act(async () => posting.reject(new TypeError("Failed to fetch")));
    await settle();
    expect(page.container.querySelector('[role="alert"]')?.textContent).toBe(
      "Could not reach the server",
    );
    expect(post()?.disabled).toBe(false);
    expect(box?.value).toBe("New note");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("keeps a comment typed while the last one posts, then clears an unchanged box", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockReset().mockResolvedValue({
    tickets: [ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1")],
  });
  api.tickets.comments.mockReset().mockResolvedValue([]);
  const posted = { id: "comment-1", body: "", authorName: "Board tester", createdAt: "" };
  let posting!: Deferred<typeof posted>;
  api.tickets.comment.mockReset().mockImplementation(() => {
    posting = deferred();
    return posting.promise;
  });
  const page = await renderBoard();
  try {
    const box = await openTicketAndTypeComment(page, "First note");
    await act(async () =>
      box.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(api.tickets.comment).toHaveBeenCalledExactlyOnceWith({
      ticketId: "ticket-1",
      body: "First note",
    });

    // The next comment is typed while the first is still in flight.
    async function retype(value: string) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
          box,
          value,
        );
        box.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await retype("Second note, already here");
    api.tickets.comments.mockResolvedValue([{ ...posted, body: "First note" }]);
    await act(async () =>
      posting.resolve({ ...posted, body: "First note", createdAt: "2026-10-10T10:01:00Z" }),
    );
    await settle();
    expect(box.value).toBe("Second note, already here");

    // A box still holding exactly what was sent empties when the post lands.
    await act(async () =>
      box.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(api.tickets.comment).toHaveBeenCalledTimes(2);
    expect(api.tickets.comment).toHaveBeenLastCalledWith({
      ticketId: "ticket-1",
      body: "Second note, already here",
    });
    api.tickets.comments.mockResolvedValue([
      { ...posted, body: "First note" },
      { ...posted, id: "comment-2", body: "Second note, already here" },
    ]);
    await act(async () =>
      posting.resolve({
        ...posted,
        id: "comment-2",
        body: "Second note, already here",
        createdAt: "2026-10-10T10:02:00Z",
      }),
    );
    await settle();
    expect(commentsText(page)).toContain("Second note, already here");
    expect(box.value).toBe("");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it.each(["before", "during", "none"])(
  "respects the comment draft when saving a ticket (typed %s the save)",
  async (when) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const original = ticket("Ship", "ticket-1");
    const saved = { ...original, title: "Ship today" };
    const update = deferred<typeof saved>();
    api.tickets.list.mockReset().mockResolvedValue({ tickets: [original] });
    api.bots.list.mockResolvedValue([]);
    api.tickets.comments.mockReset().mockResolvedValue([]);
    api.tickets.comment.mockReset();
    api.tickets.update.mockReset().mockReturnValue(update.promise);
    const page = await renderBoard();
    try {
      const { container } = page;
      await act(async () =>
        container.querySelector<HTMLButtonElement>('[data-testid="board-card-ticket-1"]')!.click(),
      );
      await settle();
      const title = container.querySelector<HTMLInputElement>('input[id$="-title"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          title,
          saved.title,
        );
        title.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const draft = "Đừng quên báo giá ";
      if (when === "before") await typeComment(page, draft);
      await act(async () => title.form!.requestSubmit());
      if (when === "during") await typeComment(page, draft);
      api.tickets.list.mockResolvedValue({ tickets: [saved] });
      await act(async () => update.resolve(saved));
      await settle();
      expect(api.tickets.update).toHaveBeenCalledExactlyOnceWith({
        id: original.id,
        title: saved.title,
      });
      expect(api.tickets.comment).not.toHaveBeenCalled();
      const box = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]');
      if (when === "none") {
        expect(box).toBeNull();
      } else {
        expect(box?.value).toBe(draft);
        expect(box!.form!.querySelector<HTMLButtonElement>("button")!.disabled).toBe(false);
        expect(title.disabled).toBe(false);
      }
    } finally {
      await page.cleanup();
      vi.unstubAllGlobals();
    }
  },
);
