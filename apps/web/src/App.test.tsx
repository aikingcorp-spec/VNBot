// @vitest-environment ctrl-dom
import type { AuthCapabilities } from "@rakazo/contracts";
import { deferred, flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { expect, it, vi } from "vitest";

interface SessionState {
  isPending: boolean;
  data: { user: { id: string } } | null;
  error: { status: number } | null;
}

const signedIn: SessionState = { isPending: false, data: { user: { id: "user-1" } }, error: null };
const capability = vi.hoisted(() => ({
  shellThrows: false,
  labs: [] as string[],
  listCards: vi.fn(async () => ({ items: [], bots: [], pendingCount: 0 })),
  logOut: vi.fn(),
  screen: vi.fn(async () => ({ ok: true })),
  session: null as SessionState | null,
  authMounts: 0,
  fetchAuthCapabilities: vi.fn<() => Promise<AuthCapabilities>>(),
  syncCallIdentity: vi.fn(),
  remoteEnter: vi.fn(),
}));
vi.mock("./lib/enterprise/remote-portal-capability", () => ({ useRemotePortal: () => false }));
vi.mock("./lib/bootstrap", () => ({
  getLabs: () => capability.labs,
  subscribeLabs: () => () => {},
}));
vi.mock("./lib/auth/auth", () => ({
  authClient: {
    useSession: () => ({ ...(capability.session ?? signedIn), refetch: vi.fn() }),
  },
}));
vi.mock("./pages/auth/Auth", async () => {
  const { useEffect } = await import("react");
  return {
    AuthPage: ({ mode }: { mode: string }) => {
      useEffect(() => {
        capability.authMounts += 1;
      }, []);
      return <div>Auth {mode}</div>;
    },
  };
});
vi.mock("./lib/auth/auth-capabilities", () => ({
  fetchAuthCapabilities: capability.fetchAuthCapabilities,
}));
vi.mock("./lib/calls/call-runtime-hooks", () => ({
  syncCallIdentity: capability.syncCallIdentity,
}));
vi.mock("./lib/preferences/remote-images-preference", () => ({
  remoteImagesPreference: { use: () => false },
}));
vi.mock("./lib/platform/performance", () => ({ markOnce: () => {}, markAfterPaint: () => {} }));
vi.mock("./lib/query/rpc", () => {
  const rpc = {
    analytics: { screen: capability.screen },
    remoteHosts: { enter: capability.remoteEnter },
    collections: { list: vi.fn(async () => []), records: { list: vi.fn(async () => []) } },
    messaging: { customers: { channels: vi.fn(async () => []) } },
    bots: { list: vi.fn(async () => []) },
    dashboard: { list: capability.listCards },
    notifications: {
      subscribe: async function* () {
        await new Promise(() => {});
      },
    },
  };
  return {
    createSpaceRpc: () => rpc,
    rpc,
    rpcForSpace: () => rpc,
    selectedSpaceId: () => null,
  };
});
vi.mock("./components/billing/SubscriptionGate", () => ({
  SubscriptionGate: ({ children }: { children: ReactNode }) => children,
  useCloudOffer: () => false,
}));
vi.mock("./pages/Shell", async () => {
  const { useState } = await import("react");
  const { readComposerDraft } = await import("./lib/composer/composer-draft");
  return {
    ShellPage: () => {
      const [draft] = useState(() => readComposerDraft("group:shared"));
      if (capability.shellThrows) throw new Error("Render failed");
      return <div>Shell{draft}</div>;
    },
  };
});
vi.mock("./lib/auth/sign-out", () => ({
  syncLogOutFailure: vi.fn(),
  useSignOut: () => ({ signingOut: false, logOut: capability.logOut }),
}));
vi.mock("./components/call/CallLayout", async () => {
  const { Outlet } = await import("react-router-dom");
  return { CallLayout: () => <Outlet /> };
});
vi.mock("./components/messages/markdown-link-prompt", () => ({
  MarkdownLinkPrompt: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./pages/integrations/IntegrationSetup", () => ({ IntegrationSetupPage: () => null }));
vi.mock("./pages/integrations/McpOAuthCallback", () => ({
  McpOAuthCallbackPage: () => <div>MCP callback</div>,
}));

vi.mock("./pages/PageAppPage", () => ({
  default: ({ printOnly }: { printOnly: boolean }) => (printOnly ? "Print view" : "Page view"),
}));

import { App as RawApp } from "./App";
import { writeComposerDraft } from "./lib/composer/composer-draft";

function App() {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  return (
    <QueryClientProvider client={client}>
      <RawApp />
    </QueryClientProvider>
  );
}

it.each([
  signedIn,
  { isPending: true, data: null, error: null },
  { isPending: false, data: null, error: null },
])(
  "closes the integration callback without loading the app or requiring a web session (%j)",
  async (session) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const close = vi.spyOn(window, "close").mockImplementation(() => {});
    window.history.replaceState(null, "", "/integrations/callback?status=success");
    capability.session = session;
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(async () =>
        root.render(
          <MemoryRouter>
            <App />
          </MemoryRouter>,
        ),
      );
      expect(close).toHaveBeenCalledOnce();
      expect(container.textContent).toBe("You can close this window.");
      expect(container.querySelector("[data-rakazo-app-state]")).toBeNull();
    } finally {
      await act(async () => root.unmount());
      close.mockRestore();
      capability.session = null;
      window.history.replaceState(null, "", "/");
      vi.unstubAllGlobals();
    }
  },
);

it.each([
  { isPending: false, data: null, error: null },
  { isPending: false, data: null, error: { status: 503 } },
])("offers installer links when the session is unavailable or anonymous (%j)", async (session) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  capability.session = session;
  const url = "https://downloads.example.test/VNBot.exe";
  const feed = vi.fn(async () =>
    Response.json({
      windows: { version: "1.0.0", url },
      mac: null,
      linuxDeb: null,
      linuxAppImage: null,
    }),
  );
  vi.stubGlobal("fetch", feed);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={["/tai-app"]}>
          <App />
        </MemoryRouter>,
      ),
    );
    await act(async () => vi.dynamicImportSettled());
    await vi.waitFor(() =>
      expect(container.querySelector("a[download]")?.getAttribute("href")).toBe(url),
    );
    expect(feed).toHaveBeenCalledWith("/api/desktop-downloads", { credentials: "omit" });
  } finally {
    await act(async () => root.unmount());
    capability.session = null;
    vi.unstubAllGlobals();
  }
});

it.each([false, true])(
  "opens the approval queue only when Dashboard is enabled in Labs (%s)",
  async (enabled) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    capability.labs = enabled ? ["dashboard"] : [];
    capability.listCards.mockClear();
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(async () =>
        root.render(
          <MemoryRouter initialEntries={["/app/dashboard"]}>
            <App />
          </MemoryRouter>,
        ),
      );
      await act(async () => vi.dynamicImportSettled());
      await vi.waitFor(() => {
        if (enabled)
          expect(container.querySelector('[data-testid="dashboard-page"]')).not.toBeNull();
        else expect(container.textContent).toContain("Shell");
      });
      expect(capability.listCards).toHaveBeenCalledTimes(enabled ? 1 : 0);
    } finally {
      await act(async () => root.unmount());
      capability.labs = [];
      vi.unstubAllGlobals();
    }
  },
);

it.each(["/app/board", "/board"])("redirects %s to Collections", async (entry) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  function CurrentUrl() {
    const { pathname } = useLocation();
    return <output>{pathname}</output>;
  }
  try {
    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={[entry]}>
          <CurrentUrl />
          <App />
        </MemoryRouter>,
      ),
    );
    await vi.waitFor(() =>
      expect(container.querySelector("output")?.textContent).toBe("/app/collections"),
    );
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
it.each([
  ["hands a mobile sign-in back to the app", "mobile-session-1", "MCP callback"],
  ["sends a signed-out browser sign-in to sign in first", "session-1", "Auth in"],
])("on the MCP OAuth callback, %s", async (_name, state, text) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  capability.session = { isPending: false, data: null, error: null };
  try {
    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={[`/mcp/oauth/callback?code=code-1&state=${state}`]}>
          <App />
        </MemoryRouter>,
      ),
    );
    await vi.waitFor(() => expect(container.textContent).toBe(text));
  } finally {
    capability.session = null;
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each([
  ["/?next=%2Fintegrations%2Fsetup", false, "/sign-in?next=%2Fintegrations%2Fsetup"],
  ["/redeem/example", false, "/sign-in?next=%2Fredeem%2Fexample"],
  ["/redeem/example", true, "/sign-up?next=%2Fredeem%2Fexample"],
  ["/app?plans=pro&interval=month", true, "/sign-up?next=%2Fapp%3Fplans%3Dpro%26interval%3Dmonth"],
  ["/app?plans=pro&interval=month", false, "/sign-in?next=%2Fapp%3Fplans%3Dpro%26interval%3Dmonth"],
  ["/", true, "/sign-in"],
])(
  "routes a first visit to %s with registration open=%s",
  async (entry, registrationOpen, target) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    localStorage.clear();
    capability.session = { isPending: false, data: null, error: null };
    const lookup = deferred<AuthCapabilities>();
    capability.fetchAuthCapabilities.mockReturnValue(lookup.promise);
    const container = document.createElement("div");
    const root = createRoot(container);
    function CurrentUrl() {
      const { pathname, search } = useLocation();
      return <output>{pathname + search}</output>;
    }
    try {
      await act(async () =>
        root.render(
          <MemoryRouter initialEntries={[entry]}>
            <CurrentUrl />
            <App />
          </MemoryRouter>,
        ),
      );
      expect(container.querySelector("output")?.textContent).toBe(entry);
      await act(async () =>
        lookup.resolve({
          sso: null,
          passwordAuth: true,
          passwordReset: false,
          resetUrl: null,
          registrationOpen,
        }),
      );
      if (entry === "/") {
        await act(async () => vi.dynamicImportSettled());
        const start = container.querySelector<HTMLButtonElement>(
          '[data-rakazo-surface="welcome"] main button',
        );
        expect(start?.textContent).toContain("Get started");
        await act(async () => start!.click());
      }
      expect(container.querySelector("output")?.textContent).toBe(target);
    } finally {
      await act(async () => root.unmount());
      capability.session = null;
      capability.fetchAuthCapabilities.mockReset();
      vi.unstubAllGlobals();
    }
  },
);

it("keeps the sign-in page mounted while a signed-out session refetches", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = async (session: SessionState) => {
    capability.session = session;
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/sign-in"]}>
          <App />
        </MemoryRouter>,
      );
      await flush();
    });
  };
  try {
    capability.authMounts = 0;
    await render({ isPending: false, data: null, error: null });
    expect(container.textContent).toBe("Auth in");
    // Better Auth refetches a null session when the tab regains focus.
    await render({ isPending: true, data: null, error: null });
    expect(container.textContent).toBe("Auth in");
    await render({ isPending: false, data: null, error: null });
    expect(container.textContent).toBe("Auth in");
    expect(capability.authMounts).toBe(1);
  } finally {
    capability.session = null;
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each(["throw", "reject"])(
  "keeps screen reporting failures out of the app error boundary (%s)",
  async (mode) => {
    if (mode === "throw")
      capability.screen.mockImplementationOnce(() => {
        throw new Error("analytics unavailable");
      });
    else capability.screen.mockRejectedValueOnce(new Error("analytics unavailable"));
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(async () =>
        root.render(
          <MemoryRouter initialEntries={["/app"]}>
            <App />
          </MemoryRouter>,
        ),
      );
      expect(container.textContent).toBe("Shell");
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);

it("tells the call session who is signed in, without counting an unreachable lookup", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = async (session: SessionState) => {
    capability.session = session;
    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={["/app"]}>
          <App />
        </MemoryRouter>,
      ),
    );
  };
  try {
    capability.syncCallIdentity.mockClear();
    await render(signedIn);
    expect(capability.syncCallIdentity).toHaveBeenLastCalledWith("user-1");
    await render({ isPending: false, data: null, error: { status: 503 } });
    expect(capability.syncCallIdentity).not.toHaveBeenCalledWith(null);
    await render({ isPending: false, data: { user: { id: "user-2" } }, error: null });
    expect(capability.syncCallIdentity).toHaveBeenLastCalledWith("user-2");
    await render({ isPending: false, data: null, error: null });
    expect(capability.syncCallIdentity).toHaveBeenLastCalledWith(null);
  } finally {
    capability.session = null;
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each(["unavailable", "failed"])("offers sign-out from the %s app fallback", async (kind) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  capability.logOut.mockClear();
  capability.shellThrows = kind === "failed";
  capability.session =
    kind === "unavailable" ? { isPending: false, data: null, error: { status: 503 } } : signedIn;
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={["/app"]}>
          <App />
        </MemoryRouter>,
      ),
    );
    const logout = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Log out",
    );
    expect(logout).toBeDefined();
    await act(async () => logout!.click());
    expect(capability.logOut).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    capability.shellThrows = false;
    capability.session = null;
    error.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("gives an unsent draft back after an expired session, but never to another account", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  // A page load per session, as a changed session reloads the page.
  const open = async (session: SessionState) => {
    capability.session = session;
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(async () =>
        root.render(
          <MemoryRouter initialEntries={["/app"]}>
            <App />
          </MemoryRouter>,
        ),
      );
      return container.textContent;
    } finally {
      await act(async () => root.unmount());
    }
  };
  const expired: SessionState = { isPending: false, data: null, error: null };
  try {
    // Saved by a release that did not record whose drafts these are.
    writeComposerDraft("group:shared", " unsent words");
    expect(await open(signedIn)).toBe("Shell unsent words");
    expect(await open(expired)).toBe("Auth in");
    expect(await open(signedIn)).toBe("Shell unsent words");
    expect(await open(expired)).toBe("Auth in");
    expect(await open({ ...signedIn, data: { user: { id: "user-2" } } })).toBe("Shell");
  } finally {
    capability.session = null;
    localStorage.clear();
    vi.unstubAllGlobals();
  }
});

it("drops a draft that could not be saved when another account signs in on the same page", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // Full or blocked storage: neither the draft nor its account can be recorded.
  vi.stubGlobal("localStorage", undefined);
  const container = document.createElement("div");
  const root = createRoot(container);
  const show = async (userId: string | null) => {
    capability.session = {
      isPending: false,
      data: userId ? { user: { id: userId } } : null,
      error: null,
    };
    await act(async () =>
      root.render(
        // A new address per session, as signing in opens the app again.
        <MemoryRouter key={userId} initialEntries={["/app"]}>
          <App />
        </MemoryRouter>,
      ),
    );
    return container.textContent;
  };
  try {
    await show("user-1");
    writeComposerDraft("group:shared", " unsent words");
    expect(await show(null)).toBe("Auth in");
    expect(await show("user-1")).toBe("Shell unsent words");
    expect(await show(null)).toBe("Auth in");
    expect(await show("user-2")).toBe("Shell");
  } finally {
    capability.session = null;
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    writeComposerDraft("group:shared", "");
  }
});

async function enterRemoteTicket(
  hash: string,
  failure?: "http" | "network",
  pathname = "/remote-enter",
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const assign = vi.fn();
  const fetchMock = vi.fn(async () => {
    if (failure === "network") throw new TypeError("Failed to fetch");
    return new Response("{}", { status: failure === "http" ? 401 : 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("location", {
    pathname,
    hash,
    search: "",
    hostname: "localhost",
    assign,
    replace: vi.fn(),
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  let text = "";
  let exit: string | null = null;
  try {
    await act(async () => {
      root.render(
        <StrictMode>
          <MemoryRouter>
            <App />
          </MemoryRouter>
        </StrictMode>,
      );
      await Promise.resolve();
    });
    text = container.textContent ?? "";
    exit = container.querySelector("a")?.getAttribute("href") ?? null;
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/");
    sessionStorage.removeItem("rakazo-remote-join");
  }
  return { assign, fetchMock, text, exit };
}

it.each(["missing", "http", "network"] as const)(
  "offers a safe way out when remote entry fails (%s)",
  async (failure) => {
    const result = await enterRemoteTicket(
      failure === "missing" ? "#ticket=&invite=token_1" : "#ticket=ticket-1&invite=token_1",
      failure === "missing" ? undefined : failure,
    );
    expect(result.assign).not.toHaveBeenCalled();
    expect(result.text).toContain("Something went wrong. Try again.");
    expect(result.text).toContain("Log out");
    expect(result.exit).toBe("/sign-in?next=%2Finvite%2Ftoken_1");
    expect(result.fetchMock).toHaveBeenCalledTimes(failure === "missing" ? 0 : 1);
  },
);

it("checks the joined computer once and navigates once with its invite", async () => {
  capability.remoteEnter
    .mockReset()
    .mockResolvedValueOnce({ href: "https://computer.example.test/remote-enter#ticket" });
  const { assign } = await enterRemoteTicket(
    "#device=device_1&invite=token_1",
    undefined,
    "/remote-join",
  );
  expect(capability.remoteEnter).toHaveBeenCalledTimes(1);
  expect(assign).toHaveBeenCalledTimes(1);
  expect(assign).toHaveBeenCalledWith("/m/device_1/app#invite=token_1");
});

it("keeps a failed host lookup out of a sign-in redirect loop", async () => {
  capability.remoteEnter.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  const result = await enterRemoteTicket(
    "#device=device_1&invite=token_1",
    undefined,
    "/remote-join",
  );
  expect(result.assign).not.toHaveBeenCalled();
  expect(result.text).toContain("Something went wrong. Try again.");
  expect(result.exit).toBe("/sign-in?next=%2Fremote-join");
});

it("asks for sign-in when the host lookup rejects the session", async () => {
  capability.remoteEnter.mockRejectedValueOnce({ code: "UNAUTHORIZED" });
  const result = await enterRemoteTicket(
    "#device=device_1&invite=token_1",
    undefined,
    "/remote-join",
  );
  expect(result.assign).toHaveBeenCalledWith("/sign-in?next=%2Fremote-join");
});

it("keeps an incomplete host handoff from becoming a blank page", async () => {
  const result = await enterRemoteTicket("#invite=token_1", undefined, "/remote-join");
  expect(result.assign).not.toHaveBeenCalled();
  expect(result.text).toContain("Something went wrong. Try again.");
});

it("opens the invite after a remote ticket instead of the home app", async () => {
  const { assign, fetchMock } = await enterRemoteTicket("#ticket=ticket-1&invite=token_1");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith(
    "/api/auth/remote-enter",
    expect.objectContaining({
      method: "POST",
      credentials: "include",
      body: JSON.stringify({ ticket: "ticket-1", invite: "token_1" }),
    }),
  );
  expect(assign).toHaveBeenCalledWith("/invite/token_1");
});

it.each(["#ticket=ticket-1", "#ticket=ticket-1&invite=../app"])(
  "stays in the app when a remote ticket has no usable invite (%s)",
  async (hash) => {
    const { assign } = await enterRemoteTicket(hash);
    expect(assign).toHaveBeenCalledWith("/app");
  },
);

it.each([
  ["/page/sample/print/", "Print view"],
  ["/page/sample/PRINT", "Print view"],
  ["/page/print", "Page view"],
  ["/page/email", "Page view"],
  ["/page/sample/print/email/", "Print view"],
])("uses the matched page view for %s", async (entry, expected) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={[entry]}>
          <App />
        </MemoryRouter>,
      ),
    );
    await vi.waitFor(() => expect(container.textContent).toBe(expected));
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
