// @vitest-environment ctrl-dom

import { i18n } from "@lingui/core";
import { deferred } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import type { NavigateFunction } from "react-router-dom";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let account = deferred<unknown>();
const ownerStatus = {
  prepaid: false,
  canManage: true,
  creditPurchasesEnabled: true,
  balanceUsd: 0,
};
const billing = vi.hoisted(() => ({
  showPlans: vi.fn(),
  spaceId: "billing-space",
  api: { selectFunding: vi.fn(), status: vi.fn() },
  status: null as typeof ownerStatus | null,
}));

vi.mock("../../components/billing/SubscriptionGate", () => ({ useBilling: () => billing }));

vi.mock("../../lib/query/rpc", () => {
  const rpc = {
    onboarding: {
      firstBot: vi.fn(),
      startFirstDay: vi.fn(async () => ({ started: true, runId: "run-1" })),
      signupSurvey: vi.fn(async () => ({ ok: true as const })),
    },
    bootstrap: vi.fn(),
    preferences: { update: vi.fn(async () => ({})) },
    billing: {
      selectFunding: vi.fn(async () => ({ ok: true })),
      status: vi.fn(async () => ({ funding: null })),
    },
    me: vi.fn(() => {
      account = deferred();
      return account.promise;
    }),
    models: {
      connect: vi.fn(),
      beginOAuth: vi.fn(() => new Promise(() => {})),
      list: vi.fn(async () => [
        {
          provider: "openai-compatible",
          providerName: "OpenAI-compatible",
          id: "",
          label: "Custom",
          billing: "API key",
        },
      ]),
      probeOpenAiCompatible: vi.fn(async () => ({
        models: Array.from({ length: 11 }, (_, index) => `found-${index}`),
      })),
    },
  };
  return {
    selectedSpaceId: () => null,
    rpc,
    createSpaceRpc: () => rpc,
    rpcForSpace: (id: string) => (id === billing.spaceId ? { ...rpc, billing: billing.api } : rpc),
  };
});

import * as localeModule from "../../lib/locale/i18n";
import { rpc } from "../../lib/query/rpc";
import { OnboardingPage } from "./Onboarding";

const roots = new Set<Root>();

function mountRoot(host = document.body.appendChild(document.createElement("div"))) {
  const root = createRoot(host);
  roots.add(root);
  const client = new QueryClient();
  return {
    render: (node: ReactNode) =>
      root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>),
  };
}

async function cleanup() {
  await act(async () => {
    for (const root of roots) root.unmount();
    roots.clear();
    // Session stores defer their cleanup after the last subscriber leaves. Run it
    // while jsdom still owns window, before restoring real timers and globals.
    await vi.runOnlyPendingTimersAsync();
  });
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  sessionStorage.clear();
  billing.showPlans.mockClear();
  billing.api.selectFunding.mockClear();
  billing.api.status.mockReset();
  billing.spaceId = "billing-space";
  billing.status = ownerStatus;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(null)),
  );
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = () => {};
});
afterEach(async () => {
  try {
    await cleanup();
  } finally {
    document.body.innerHTML = "";
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});

it("marks onboarding as usable for the desktop only once a step shows", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = mountRoot(host);
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  const marked = () => host.querySelector('[data-rakazo-surface="onboarding"]');
  expect(marked()).toBeNull();

  await act(async () =>
    account.resolve({ needsModel: true, needsSignupSurvey: false, billingEnabled: false }),
  );
  expect(host.querySelector("h1")?.textContent).toBe("Connect a model");
  expect(marked()).not.toBeNull();
});

it("recovers a failed discovery and searches a long custom endpoint list during onboarding", async () => {
  const probe = vi.mocked(rpc.models.probeOpenAiCompatible);
  probe.mockClear();
  probe.mockRejectedValueOnce(new Error("Temporary discovery failure"));
  const root = mountRoot();
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({ needsModel: true, needsSignupSurvey: false, billingEnabled: false }),
  );
  await act(async () =>
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent === "More providers")!
      .click(),
  );
  await act(async () => document.querySelector<HTMLElement>('[aria-label="Provider"]')!.click());
  await act(async () =>
    [...document.querySelectorAll<HTMLElement>('[role="option"]')]
      .find((option) => option.textContent === "OpenAI-compatible")!
      .click(),
  );
  const change = async (label: string, value: string) => {
    const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  await change("OpenAI-compatible server URL", "https://models.example.test/v1");
  await act(async () =>
    vi.waitFor(() => expect(rpc.models.probeOpenAiCompatible).toHaveBeenCalled()),
  );
  expect(document.body.textContent).toContain("Temporary discovery failure");
  await act(async () =>
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent === "Try again")!
      .click(),
  );
  expect(probe).toHaveBeenCalledTimes(2);
  expect(probe).toHaveBeenLastCalledWith(
    expect.objectContaining({
      baseUrl: "https://models.example.test/v1",
      apiProtocol: "chat-completions",
    }),
  );
  // Nothing is chosen until the user picks a model.
  await act(async () =>
    document.querySelector<HTMLElement>('[aria-label="Choose a model"]')!.click(),
  );
  await change("Search models", "found-10");
  expect([...document.querySelectorAll("[cmdk-item]")].map((row) => row.textContent)).toEqual([
    "found-10",
    "Other model…",
  ]);
  await act(async () => document.querySelector<HTMLElement>("[cmdk-item]")!.click());
  expect(document.querySelector('[aria-label="Models from server"]')?.textContent).toBe("found-10");
});

it("connects a model once when Continue is clicked again while the first connect runs", async () => {
  vi.mocked(rpc.models.list).mockResolvedValueOnce([
    { provider: "openai", providerName: "OpenAI", id: "gpt-test", label: "GPT test" },
  ] as never);
  i18n.load("en", {});
  i18n.activate("en");
  const connect = deferred<unknown>();
  vi.mocked(rpc.models.connect).mockReturnValue(connect.promise as never);
  const root = mountRoot();
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({ needsModel: true, needsSignupSurvey: false, billingEnabled: false }),
  );
  const button = (text: string) =>
    [...document.querySelectorAll("button")].find((each) => each.textContent === text)!;
  await act(async () => button("OpenAI API").click());
  const key = document.querySelector<HTMLInputElement>('input[type="password"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(key, "sk-test");
    key.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => button("Continue").click());
  await act(async () => button("Continue").click());
  expect(rpc.models.connect).toHaveBeenCalledOnce();
});

async function renderBillingOnboarding() {
  const root = mountRoot();
  const render = () =>
    act(async () =>
      root.render(
        <MemoryRouter initialEntries={["/onboarding"]}>
          <Routes>
            <Route path="/onboarding/:step?" element={<OnboardingPage />} />
          </Routes>
        </MemoryRouter>,
      ),
    );
  await render();
  await act(async () =>
    account.resolve({ needsModel: true, needsSignupSurvey: false, billingEnabled: true }),
  );
  return render;
}

it("requires a new credit choice after switching billing spaces", async () => {
  const render = await renderBillingOnboarding();
  const button = (text: string) =>
    [...document.querySelectorAll("button")].find((each) => each.textContent === text)!;
  await act(async () => button("VNBot credits").click());
  expect(button("Continue").disabled).toBe(false);
  billing.spaceId = "another-billing-space";
  await render();
  expect(button("Continue").disabled).toBe(true);
  await act(async () => button("Continue").click());
  expect(billing.api.selectFunding).not.toHaveBeenCalled();
});

it.each([null, "credits"])("ignores late funding (%s) from the previous space", async (funding) => {
  const pending = deferred<{ funding: string | null }>();
  billing.api.status.mockReturnValueOnce(pending.promise);
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign });
  const render = await renderBillingOnboarding();
  const button = (text: string) =>
    [...document.querySelectorAll("button")].find((each) => each.textContent === text)!;
  await act(async () => button("VNBot credits").click());
  await act(async () => button("Continue").click());
  await act(async () => button("Continue").click());
  expect(billing.api.selectFunding).toHaveBeenCalledOnce();
  expect(billing.api.status).toHaveBeenCalledOnce();
  billing.spaceId = "another-billing-space";
  await render();
  await act(async () => pending.resolve({ funding }));
  expect(billing.showPlans).not.toHaveBeenCalled();
  expect(assign).not.toHaveBeenCalled();
});

it.each([
  ["unavailable status", null],
  ["prepaid", { ...ownerStatus, prepaid: true, creditPurchasesEnabled: false }],
  [
    "prepaid with stale credits",
    { prepaid: true, canManage: true, creditPurchasesEnabled: true, balanceUsd: 1 },
  ],
  ["member", { prepaid: false, canManage: false, creditPurchasesEnabled: true, balanceUsd: 0 }],
  [
    "no credit funding",
    { prepaid: false, canManage: true, creditPurchasesEnabled: false, balanceUsd: 0 },
  ],
] as const)(
  "keeps personal model connections available without offering credits for %s",
  async (_, status) => {
    billing.status = status;
    vi.mocked(rpc.models.list).mockResolvedValueOnce([
      { provider: "openai", providerName: "OpenAI", id: "gpt-test", label: "GPT test" },
    ] as never);
    await renderBillingOnboarding();
    const buttons = [...document.querySelectorAll("button")];
    expect(buttons.some((button) => button.textContent === "VNBot credits")).toBe(false);
    await act(async () => buttons.find((button) => button.textContent === "OpenAI API")!.click());
    expect(document.querySelector('input[type="password"]')).not.toBeNull();
  },
);

it.each([
  { balanceUsd: 0, creditPurchasesEnabled: true, funding: null },
  { balanceUsd: 1, creditPurchasesEnabled: false, funding: "credits" },
])(
  "uses the billing space and follows confirmed funding ($funding)",
  async ({ balanceUsd, creditPurchasesEnabled, funding }) => {
    billing.status = { ...ownerStatus, balanceUsd, creditPurchasesEnabled };
    billing.api.status.mockResolvedValueOnce({ funding });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    await renderBillingOnboarding();
    await act(async () =>
      [...document.querySelectorAll("button")]
        .find((button) => button.textContent === "VNBot credits")!
        .click(),
    );
    await act(async () =>
      [...document.querySelectorAll("button")]
        .find((button) => button.textContent === "Continue")!
        .click(),
    );
    expect(rpc.billing.selectFunding).not.toHaveBeenCalled();
    expect(billing.api.selectFunding).toHaveBeenCalledWith({ funding: "credits", surface: "web" });
    expect(billing.api.status).toHaveBeenCalledOnce();
    if (funding === "credits") {
      expect(assign).toHaveBeenCalledWith("/onboarding");
      expect(billing.showPlans).not.toHaveBeenCalled();
      return;
    }
    expect(billing.showPlans).toHaveBeenCalledOnce();
    expect(assign).not.toHaveBeenCalled();
  },
);

it.each([
  [
    "arrives",
    () => account.resolve({ needsModel: true, needsSignupSurvey: false, billingEnabled: false }),
  ],
  ["fails", () => account.reject(new Error("offline"))],
])("stays on the next page when the account read %s after leaving", async (_outcome, settle) => {
  const router = {} as { navigate: NavigateFunction; pathname: string };
  function Router() {
    router.navigate = useNavigate();
    router.pathname = useLocation().pathname;
    return null;
  }
  const root = mountRoot();
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Router />
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
          <Route path="/sign-in" element={null} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () => router.navigate("/sign-in"));
  expect(router.pathname).toBe("/sign-in");

  await act(async () => settle());
  expect(router.pathname).toBe("/sign-in");
});

it.each([
  ["opens the first bot the server made", "chief-1", "/app/chief-1", "/onboarding"],
  ["opens the Space as it is when the server made none", null, "/app", "/onboarding"],
  [
    "returns to the linked template after onboarding",
    "chief-1",
    "/app?templates=demo-anh-bia",
    "/onboarding?next=%2Fapp%3Ftemplates%3Ddemo-anh-bia",
  ],
])("%s", async (_name, botId, path, entry) => {
  vi.mocked(rpc.onboarding.firstBot).mockResolvedValue({ botId });
  const host = document.body.appendChild(document.createElement("div"));
  const root = mountRoot(host);
  let pathname = "";
  function Location() {
    const location = useLocation();
    pathname = location.pathname + location.search;
    return null;
  }
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[entry!]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
          <Route path="/app/*" element={null} />
        </Routes>
        <Location />
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({ needsModel: false, needsSignupSurvey: false, billingEnabled: false }),
  );
  await vi.waitFor(() => expect(pathname).toBe(path));
  expect(rpc.onboarding.firstBot).toHaveBeenCalledOnce();
});

it("keeps the linked pricing plan when onboarding takes a user with access to their first bot", async () => {
  const firstBot = deferred<{ botId: string }>();
  vi.mocked(rpc.onboarding.firstBot).mockReturnValueOnce(firstBot.promise);
  const root = mountRoot();
  let destination = "";
  function Location() {
    const { pathname, search } = useLocation();
    destination = pathname + search;
    return null;
  }
  const search = "?plans=pro&interval=month";
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[`/onboarding${search}`]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
          <Route path="/app/*" element={null} />
        </Routes>
        <Location />
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({ needsModel: false, needsSignupSurvey: false, billingEnabled: true }),
  );
  expect(destination).toBe(`/onboarding${search}`);

  await act(async () => firstBot.resolve({ botId: "chief-1" }));
  expect(destination).toBe(`/app/chief-1${search}`);
});

it("cleans up the account session before the browser globals are torn down", async () => {
  const removeListener = vi.spyOn(window, "removeEventListener");
  const root = mountRoot();
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({ needsModel: true, needsSignupSurvey: false, billingEnabled: false }),
  );
  expect(document.querySelector('[aria-label="Account"]')).not.toBeNull();

  await cleanup();

  // Model environment teardown without relying on a race with the real clock.
  const browserWindow = window;
  vi.stubGlobal("window", undefined);
  Reflect.deleteProperty(globalThis, "window");
  try {
    await vi.runOnlyPendingTimersAsync();
  } finally {
    vi.stubGlobal("window", browserWindow);
  }
  expect(removeListener).toHaveBeenCalledWith("storage", expect.any(Function));
});

it("saves the active UI locale before creating the first bot", async () => {
  vi.spyOn(localeModule, "getActiveUiLocale").mockReturnValue("en");
  const order: string[] = [];
  vi.mocked(rpc.preferences.update).mockImplementationOnce(async (input) => {
    order.push(`preferences:${input.locale}`);
    return {} as never;
  });
  vi.mocked(rpc.onboarding.firstBot).mockImplementationOnce(async () => {
    order.push("firstBot");
    return { botId: "chief-1" };
  });
  const host = document.body.appendChild(document.createElement("div"));
  const root = mountRoot(host);
  let pathname = "";
  function Location() {
    pathname = useLocation().pathname;
    return null;
  }
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
          <Route path="/app/*" element={null} />
        </Routes>
        <Location />
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({ needsModel: false, needsSignupSurvey: false, billingEnabled: false }),
  );
  await vi.waitFor(() => expect(pathname).toBe("/app/chief-1"));
  expect(order).toEqual(["preferences:en", "firstBot"]);
});

it("shows the 0.5.1 error text and skips firstBot when saving the locale fails", async () => {
  vi.spyOn(localeModule, "getActiveUiLocale").mockReturnValue("en");
  vi.mocked(rpc.preferences.update).mockRejectedValueOnce(new Error(""));
  vi.mocked(rpc.onboarding.firstBot).mockClear();
  const host = document.body.appendChild(document.createElement("div"));
  const root = mountRoot(host);
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({ needsModel: false, needsSignupSurvey: false, billingEnabled: false }),
  );
  await vi.waitFor(() => expect(host.textContent).toContain("Could not save that choice"));
  expect(rpc.onboarding.firstBot).not.toHaveBeenCalled();
});

it.each([
  ["offline", "Could not load models", false],
  ["empty", "No model catalog is available.", false],
  ["empty", "No model catalog is available.", true],
] as const)(
  "recovers from %s catalog (%s) without reloading the account (billing %s)",
  async (result, message, billingEnabled) => {
    const models = vi.mocked(rpc.models.list);
    if (result === "offline") models.mockRejectedValueOnce(new Error("Offline"));
    else models.mockResolvedValueOnce([]);
    const root = mountRoot();
    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={["/onboarding/model"]}>
          <Routes>
            <Route path="/onboarding/:step?" element={<OnboardingPage />} />
          </Routes>
        </MemoryRouter>,
      ),
    );
    await act(async () =>
      account.resolve({ needsModel: true, needsSignupSurvey: false, billingEnabled }),
    );
    const meReads = vi.mocked(rpc.me).mock.calls.length;
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(message);
    const provider = document.querySelector<HTMLButtonElement>('[aria-label="Provider"]')!;
    expect(provider.disabled).toBe(!billingEnabled);
    if (billingEnabled) {
      await act(async () => provider.click());
      expect(document.querySelector('[role="option"]')?.textContent).toBe("VNBot credits");
      await act(async () => provider.click());
    }
    const retry = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Try again",
    )!;
    await act(async () => retry.click());
    expect(vi.mocked(rpc.me).mock.calls).toHaveLength(meReads);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    await act(async () => document.querySelector<HTMLElement>('[aria-label="Provider"]')!.click());
    expect(
      [...document.querySelectorAll('[role="option"]')].map((option) => option.textContent),
    ).toContain("OpenAI-compatible");
  },
);

it("starts research from an optional public link and records the referral source", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = mountRoot(host);
  const saveSurvey = vi.mocked(rpc.onboarding.signupSurvey);
  saveSurvey.mockClear();
  vi.mocked(rpc.onboarding.firstBot).mockResolvedValueOnce({ botId: "chief-1" });
  let navigation: unknown;
  function Chat() {
    navigation = useLocation().state;
    return <h1>Chat</h1>;
  }
  const click = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find((item) =>
      item.textContent?.includes(label),
    );
    expect(button, `button ${label}`).toBeDefined();
    await act(async () => button?.click());
  };
  const heading = () => host.querySelector("h1")?.textContent;

  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
          <Route path="/app/:botId" element={<Chat />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({
      userId: "new-person",
      needsGuidedOnboarding: true,
      needsModel: false,
      billingEnabled: false,
    }),
  );
  expect(heading()).toBe("What’s taking most of your time these days?");
  await click("Skip");
  expect(heading()).toBe("Where did you hear about VNBot?");
  await click("Back");
  await click("Start from a link");
  const link = host.querySelector('input[type="url"]');
  expect(link).not.toBeNull();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(link, "https://example.com/shop");
    link?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Selling and helping customers");
  await click("Facebook");
  expect(saveSurvey).toHaveBeenCalledWith({
    role: "sales",
    source: "Facebook",
    businessUrl: "https://example.com/shop",
  });
  expect(rpc.onboarding.firstBot).toHaveBeenCalledWith({ skipWelcome: true });
  expect(rpc.onboarding.startFirstDay).toHaveBeenCalledWith({ botId: "chief-1", consent: true });
  expect(heading()).toBe("Chat");
  expect(navigation).toEqual({ startFirstDay: "chief-1" });
});

it("refuses non-public links and skips research when the person closes the link field", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = mountRoot(host);
  const saveSurvey = vi.mocked(rpc.onboarding.signupSurvey);
  saveSurvey.mockClear();
  vi.mocked(rpc.onboarding.firstBot).mockResolvedValueOnce({ botId: "chief-1" });
  let navigation: unknown;
  function Chat() {
    navigation = useLocation().state;
    return <h1>Chat</h1>;
  }
  const click = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find((item) =>
      item.textContent?.includes(label),
    );
    expect(button, `button ${label}`).toBeDefined();
    await act(async () => button?.click());
  };
  const heading = () => host.querySelector("h1")?.textContent;

  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
          <Route path="/app/:botId" element={<Chat />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({
      userId: "new-person",
      needsGuidedOnboarding: true,
      needsModel: false,
      billingEnabled: false,
    }),
  );
  await click("Start from a link");
  const urlInput = host.querySelector('input[type="url"]');
  expect(urlInput).not.toBeNull();
  const setUrl = (url: string) =>
    act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(urlInput, url);
      urlInput?.dispatchEvent(new Event("input", { bubbles: true }));
    });
  for (const url of ["http://127.0.0.1:8080", "ftp://example.com"]) {
    await setUrl(url);
    await click("Study and research");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("public link");
    expect(saveSurvey).not.toHaveBeenCalled();
  }
  await setUrl("https://example.com/unused");
  await click("Start from a link");
  await click("Study and research");
  vi.mocked(rpc.onboarding.startFirstDay).mockClear();
  await click("Skip");
  expect(saveSurvey).toHaveBeenCalledWith({ role: "study" });
  expect(rpc.onboarding.startFirstDay).not.toHaveBeenCalled();
  expect(heading()).toBe("Chat");
  expect(navigation).toBeNull();
});

it("lets a new account wake their bot and find an AI account before the interview", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = mountRoot(host);
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({
      userId: "new-person",
      needsGuidedOnboarding: true,
      needsModel: true,
      billingEnabled: false,
    }),
  );
  const click = async (label: string) =>
    act(async () => {
      const button = [...host.querySelectorAll("button")].find(
        (item) => item.textContent === label,
      );
      expect(button, label).toBeDefined();
      button?.click();
    });
  expect(host.querySelector("h1")?.textContent).toBe("Wake your bot");
  expect(document.activeElement?.tagName).toBe("BUTTON");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Wake your bot");
  expect(host.querySelector('[data-testid="onboarding-ai-provider-list"]')).toBeNull();
  await click("Skip the example");
  expect(
    host.querySelector('[data-testid="wake-brain-node"]')?.getAttribute("data-lit"),
  ).toBeNull();
  await click("I don’t have an AI plan yet");
  expect(host.querySelector("h1")?.textContent).toBe("Choose an AI plan for your bot");
  await click("See other AI services");
  expect(host.querySelector('[data-testid="onboarding-ai-provider-list"]')).toBeTruthy();
  expect(host.querySelector('[data-testid="onboarding-model-skip"]')).toBeNull();
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('[data-testid="onboarding-ai-provider-list"] button')
      ?.click(),
  );
  expect(document.activeElement?.textContent).toBe("Choose an AI plan for your bot");
});

it("does not show the interview or launch the guide for an existing account", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = mountRoot(host);
  vi.mocked(rpc.onboarding.firstBot).mockResolvedValueOnce({ botId: "chief-1" });
  let navigation: unknown;
  function Chat() {
    navigation = useLocation().state;
    return <h1>Chat</h1>;
  }
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding/survey"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
          <Route path="/app/:botId" element={<Chat />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  expect(host.querySelector('[data-testid="signup-interview"]')).toBeNull();
  await act(async () =>
    account.resolve({
      userId: "existing-person",
      needsGuidedOnboarding: false,
      needsSignupSurvey: true,
      needsModel: false,
      billingEnabled: true,
    }),
  );
  expect(host.querySelector('[data-testid="signup-interview"]')).toBeNull();
  expect(host.querySelector("h1")?.textContent).toBe("Chat");
  expect(navigation).toBeNull();
});

it("ignores an invalid mode query parameter on /onboarding/model", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = mountRoot(host);
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding/model?mode=invalid"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({
      userId: "new-person",
      needsGuidedOnboarding: false,
      needsModel: true,
      billingEnabled: false,
    }),
  );
  expect(host.querySelector("h1")?.textContent).toBe("Connect a model");
  expect(host.querySelector('[data-testid="onboarding-model-skip"]')).toBeNull();
});

it("does not create Chief or start a job when account eligibility cannot be read", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = mountRoot(host);
  vi.mocked(rpc.onboarding.startFirstDay).mockClear();
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding?mode=first-day"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () => account.reject(new Error("offline")));
  expect(rpc.onboarding.firstBot).not.toHaveBeenCalled();
  expect(rpc.onboarding.startFirstDay).not.toHaveBeenCalled();
  const retry = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Try again",
  );
  expect(retry).toBeDefined();
  await act(async () => retry?.click());
  await act(async () =>
    account.resolve({
      userId: "new",
      needsGuidedOnboarding: true,
      needsModel: false,
      memberComputerDisabled: true,
      billingEnabled: false,
    }),
  );
  expect(host.querySelector("h1")?.textContent).toContain("taking most of your time");
  expect(host.textContent).not.toContain("Start from a link");
});

it("starts browser sign-in only when requested after choosing a subscription", async () => {
  vi.mocked(rpc.models.list).mockResolvedValueOnce([
    {
      provider: "anthropic",
      providerName: "Anthropic",
      id: "claude-haiku-5-5",
      label: "Claude Haiku 5.5",
      billing: "",
      signIn: "auth-url",
      subscriptionName: "Claude subscription",
      oauthLabel: "Sign in with Claude",
      recommended: true,
    },
  ] as never);
  const host = document.body.appendChild(document.createElement("div"));
  const root = mountRoot(host);
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/onboarding"]}>
        <Routes>
          <Route path="/onboarding/:step?" element={<OnboardingPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    account.resolve({ needsModel: true, needsSignupSurvey: false, billingEnabled: false }),
  );
  const choice = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Claude subscription",
  )!;
  await act(async () => choice.click());
  expect(rpc.models.beginOAuth).not.toHaveBeenCalled();
  const signIn = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Sign in with Claude",
  )!;
  await act(async () => signIn.click());
  expect(rpc.models.beginOAuth).toHaveBeenCalledTimes(1);
});
