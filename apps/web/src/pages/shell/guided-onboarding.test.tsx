// @vitest-environment jsdom

import type { Me, OnboardingChecklist, ThreadMessage } from "@rakazo/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import type { SpaceQueries } from "../../lib/query/query";
import { GuidedOnboarding } from "./guided-onboarding";
import { onboardingNextStep } from "./onboarding-next-step";
import { shouldOfferGuide, useOnboardingGuide } from "./use-onboarding-guide";

beforeEach(() => {
  policy.limits = { botsLocked: true };
  policy.isPending = false;
});

const emptyChecklist: OnboardingChecklist = {
  eligible: false,
  creditsEnabled: false,
  totalRewardCents: 0,
  earnedRewardCents: 0,
  steps: [],
};

const policy = vi.hoisted(() => ({
  limits: {} as { model?: boolean; botsLocked?: boolean },
  isPending: false,
}));

vi.mock("../../components/billing/SubscriptionGate", () => ({
  useBilling: () => ({ status: null }),
}));
vi.mock("../../lib/spaces/space-policy", () => ({
  useSpacePolicy: () => policy,
  useMemberLimits: () => policy.limits,
}));

it.each(["basic", "advanced"] as const)(
  "skips a missing control and advances from a real button in the %s guide",
  async (level) => {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const button = document.body.appendChild(document.createElement("button"));
    if (level === "basic") button.dataset.onboardingTarget = "suggest";
    else {
      const modelRow = document.body.appendChild(document.createElement("div"));
      modelRow.dataset.onboardingTarget = "chat-model";
      modelRow.append(button);
    }
    const click = vi.fn();
    button.onclick = click;
    const rectangle = new DOMRect(20, 30, 130, 35);
    vi.spyOn(button, "getClientRects").mockReturnValue([rectangle] as unknown as DOMRectList);
    vi.spyOn(button, "getBoundingClientRect").mockReturnValue(rectangle);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const client = new QueryClient();
    const queries = {
      onboarding: {
        checklist: {
          queryOptions: () => ({ queryKey: ["checklist"], queryFn: async () => emptyChecklist }),
        },
      },
    } as unknown as SpaceQueries;
    const prepare = vi.fn();
    try {
      await act(async () =>
        root.render(
          <QueryClientProvider client={client}>
            <GuidedOnboarding
              level={level}
              queries={queries}
              me={{ userId: "new-user", spaceId: "space", needsModel: false } as Me}
              sentMessage={false}
              canUseComputer={false}
              computerSeen={false}
              isBusy={() => false}
              prepare={prepare}
              closeSettings={vi.fn()}
              cancel={vi.fn()}
              finish={vi.fn()}
            />
          </QueryClientProvider>,
        ),
      );
      const guide = () => document.querySelector('[data-testid="onboarding-guide"]');
      await act(async () => vi.advanceTimersByTimeAsync(50));
      expect(prepare).toHaveBeenCalledWith(level === "basic" ? "message" : "memory", undefined);
      expect(guide()).toBeNull();
      await act(async () => vi.advanceTimersByTimeAsync(4000));
      expect(guide()?.getAttribute("data-step")).toBe(level === "basic" ? "suggest" : "model");
      expect(document.activeElement).toBe(button);
      await act(async () => button.click());
      expect(click).toHaveBeenCalledOnce();
      await act(async () => vi.advanceTimersByTimeAsync(0));
      await act(async () => vi.advanceTimersByTimeAsync(700));
      expect(prepare.mock.lastCall?.[0]).toBe(level === "basic" ? "app" : "approvals");
    } finally {
      await act(async () => root.unmount());
      client.clear();
      button.closest('[data-onboarding-target="chat-model"]')?.remove();
      button.remove();
      host.remove();
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  },
);

it("shows the next step only after the screen a click opened is closed again", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const app = document.body.appendChild(document.createElement("button"));
  app.dataset.onboardingTarget = "suggest";
  const rectangle = new DOMRect(20, 30, 130, 35);
  vi.spyOn(app, "getClientRects").mockReturnValue([rectangle] as unknown as DOMRectList);
  vi.spyOn(app, "getBoundingClientRect").mockReturnValue(rectangle);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const client = new QueryClient();
  const queries = {
    onboarding: {
      guideStatus: {
        queryOptions: () => ({ queryKey: ["guideStatus"], queryFn: async () => null }),
      },
      checklist: {
        queryOptions: () => ({ queryKey: ["checklist"], queryFn: async () => emptyChecklist }),
      },
    },
  } as unknown as SpaceQueries;
  const prepare = vi.fn();
  const show = (open: boolean) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <GuidedOnboarding
            queries={queries}
            level="basic"
            computerSeen={false}
            finish={vi.fn()}
            me={{ userId: "new-user", spaceId: "space", needsModel: false } as Me}
            sentMessage
            canUseComputer
            isBusy={(after) => after === "suggest" && open}
            prepare={prepare}
            closeSettings={vi.fn()}
            cancel={vi.fn()}
          />
        </QueryClientProvider>,
      ),
    );
  try {
    await show(false);
    await act(async () => vi.advanceTimersByTimeAsync(50));
    expect(prepare.mock.calls).toEqual([["suggest", undefined]]);
    // The control's own handler has not run yet when the guide sees the click.
    await act(async () => app.click());
    // A screen can also open a moment later; the next step waits for it.
    await act(async () => vi.advanceTimersByTimeAsync(300));
    expect(prepare).toHaveBeenCalledTimes(1);
    await show(true);
    await act(async () => vi.advanceTimersByTimeAsync(700));
    expect(prepare).toHaveBeenCalledTimes(1);
    await show(false);
    expect(prepare.mock.calls).toEqual([
      ["suggest", undefined],
      ["app", "suggest"],
    ]);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    app.remove();
    host.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});

it("pauses without dimming or counting down while an unrelated dialog is open, and resumes when it closes", async () => {
  const shell = document.body.appendChild(document.createElement("div"));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const app = shell.appendChild(document.createElement("button"));
  app.dataset.onboardingTarget = "suggest";
  const rectangle = new DOMRect(20, 30, 130, 35);
  vi.spyOn(app, "getClientRects").mockReturnValue([rectangle] as unknown as DOMRectList);
  vi.spyOn(app, "getBoundingClientRect").mockReturnValue(rectangle);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const client = new QueryClient();
  const queries = {
    onboarding: {
      guideStatus: {
        queryOptions: () => ({ queryKey: ["guideStatus"], queryFn: async () => null }),
      },
      checklist: {
        queryOptions: () => ({ queryKey: ["checklist"], queryFn: async () => emptyChecklist }),
      },
    },
  } as unknown as SpaceQueries;
  const prepare = vi.fn();
  const cancel = vi.fn();

  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <GuidedOnboarding
            queries={queries}
            level="basic"
            computerSeen={false}
            finish={vi.fn()}
            me={{ userId: "new-user", spaceId: "space", needsModel: false } as Me}
            sentMessage
            canUseComputer={false}
            isBusy={() => false}
            prepare={prepare}
            closeSettings={vi.fn()}
            cancel={cancel}
          />
        </QueryClientProvider>,
      ),
    );
    const guide = () => document.querySelector('[data-testid="onboarding-guide"]');
    await act(async () => vi.advanceTimersByTimeAsync(50));
    expect(guide()?.getAttribute("data-step")).toBe("suggest");

    // Simulate an unrelated modal dialog (e.g. timezone prompt) setting aria-hidden on the app.
    const blocker = document.createElement("div");
    blocker.setAttribute("role", "alertdialog");
    await act(async () => {
      shell.setAttribute("aria-hidden", "true");
      document.body.append(blocker);
    });
    expect(guide()).toBeNull();
    expect(document.querySelector("[data-guide-layer]")).toBeNull();

    // Advance well past the missing-control timeout; the step must NOT skip.
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(cancel).not.toHaveBeenCalled();

    // Escape belongs to the blocking dialog while paused.
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(cancel).not.toHaveBeenCalled();

    // Removing the dialog resumes the guide on the same step.
    await act(async () => {
      blocker.remove();
      shell.removeAttribute("aria-hidden");
    });
    await act(async () => vi.advanceTimersByTimeAsync(50));
    expect(guide()?.getAttribute("data-step")).toBe("suggest");
    expect(cancel).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    client.clear();
    shell.remove();
    host.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});

it("renders Exit guide inside the open dialog while waiting for a screen the user opened", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const app = document.body.appendChild(document.createElement("button"));
  app.dataset.onboardingTarget = "suggest";
  const rectangle = new DOMRect(20, 30, 130, 35);
  vi.spyOn(app, "getClientRects").mockReturnValue([rectangle] as unknown as DOMRectList);
  vi.spyOn(app, "getBoundingClientRect").mockReturnValue(rectangle);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const client = new QueryClient();
  const queries = {
    onboarding: {
      guideStatus: {
        queryOptions: () => ({ queryKey: ["guideStatus"], queryFn: async () => null }),
      },
      checklist: {
        queryOptions: () => ({ queryKey: ["checklist"], queryFn: async () => emptyChecklist }),
      },
    },
  } as unknown as SpaceQueries;
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  const show = (open: boolean) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <GuidedOnboarding
            queries={queries}
            level="basic"
            computerSeen={false}
            finish={vi.fn()}
            me={{ userId: "new-user", spaceId: "space", needsModel: false } as Me}
            sentMessage
            canUseComputer={false}
            isBusy={(after) => after === "suggest" && open}
            prepare={vi.fn()}
            closeSettings={vi.fn()}
            cancel={vi.fn()}
          />
        </QueryClientProvider>,
      ),
    );
  try {
    await show(false);
    await act(async () => vi.advanceTimersByTimeAsync(50));
    await act(async () => app.click());
    await act(async () => vi.advanceTimersByTimeAsync(0));
    document.body.append(dialog);
    await show(true);
    const exitButton = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent === "Exit guide",
    );
    expect(exitButton).toBeDefined();
  } finally {
    await act(async () => root.unmount());
    client.clear();
    dialog.remove();
    app.remove();
    host.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});

it("waits for the Space policy before choosing available advanced steps", async () => {
  policy.limits = {};
  policy.isPending = true;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const client = new QueryClient();
  const queries = {
    onboarding: {
      guideStatus: {
        queryOptions: () => ({ queryKey: ["guideStatus"], queryFn: async () => null }),
      },
      checklist: {
        queryOptions: () => ({ queryKey: ["checklist"], queryFn: async () => emptyChecklist }),
      },
    },
  } as unknown as SpaceQueries;
  const prepare = vi.fn();
  const renderGuide = () =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <GuidedOnboarding
            queries={queries}
            level="advanced"
            computerSeen={false}
            finish={vi.fn()}
            me={{ userId: "member", spaceId: "space", needsModel: false } as Me}
            sentMessage={false}
            canUseComputer={false}
            isBusy={() => false}
            prepare={prepare}
            closeSettings={vi.fn()}
            cancel={vi.fn()}
          />
        </QueryClientProvider>,
      ),
    );
  try {
    await renderGuide();
    expect(prepare).not.toHaveBeenCalled();

    policy.isPending = false;
    policy.limits = { model: true };
    await renderGuide();
    expect(prepare).not.toHaveBeenCalledWith("model", expect.anything());
    expect(prepare).not.toHaveBeenCalledWith("message", expect.anything());
    expect(prepare).toHaveBeenCalledWith("memory", undefined);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  }
});

it("counts a message as done only when the send was accepted", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const client = new QueryClient();
  const queries = {
    onboarding: {
      guideStatus: {
        queryOptions: () => ({ queryKey: ["guideStatus"], queryFn: async () => null }),
      },
      checklist: {
        queryOptions: () => ({ queryKey: ["checklist"], queryFn: async () => emptyChecklist }),
      },
    },
  } as unknown as SpaceQueries;
  let captured: ReturnType<typeof useOnboardingGuide> | undefined;
  function Harness() {
    const navigate = useNavigate();
    captured = useOnboardingGuide({
      botId: "chief-1",
      target: "chief-1",
      me: { userId: "new-user", spaceId: "space", needsModel: true } as Me,
      queries,
      userId: "new-user",
      snapshot: { messages: [] },
      ready: true,
      routing: {
        navigate,
        overlay: null,
        setOverlay: vi.fn(),
        openSettings: vi.fn(),
        dialogs: { createBotOpen: false },
        rightPanel: { panel: null, setPanel: vi.fn(), setModelFocusRequest: vi.fn() },
      },
      sidebar: {
        isMobile: false,
        collapsed: false,
        setCollapsedPref: vi.fn(),
        setMobileSidebarOpen: vi.fn(),
      },
      menus: { mobileOpen: false, createMenuOpen: false, setCreateMenuOpen: vi.fn() },
      computerOpen: false,
    });
    return captured.spotlight;
  }
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter
            initialEntries={[
              {
                pathname: "/app/chief-1",
                state: { startOnboardingGuide: { botId: "chief-1", level: "basic" } },
              },
            ]}
          >
            <Harness />
          </MemoryRouter>
        </QueryClientProvider>,
      ),
    );
    await act(async () => captured?.onSendSettled?.(false));
    expect(captured?.spotlight?.props.sentMessage).toBe(false);
    await act(async () => captured?.onSendSettled?.(true));
    expect(captured?.spotlight?.props.sentMessage).toBe(true);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  }
});

it.each([false, true])(
  "opens Chief's computer panel on desktop and leaves it closed on phone for first day (isMobile=%s)",
  async (isMobile) => {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const client = new QueryClient();
    const setPanel = vi.fn();
    const queries = {
      onboarding: {
        guideStatus: {
          queryOptions: () => ({ queryKey: ["guideStatus"], queryFn: async () => null }),
        },
        checklist: {
          queryOptions: () => ({ queryKey: ["checklist"], queryFn: async () => emptyChecklist }),
        },
      },
    } as unknown as SpaceQueries;
    let captured: ReturnType<typeof useOnboardingGuide> | undefined;
    function Harness() {
      const navigate = useNavigate();
      captured = useOnboardingGuide({
        botId: "chief-1",
        target: "chief-1",
        me: { userId: "new-user", spaceId: "space", needsModel: false } as Me,
        queries,
        userId: "new-user",
        snapshot: { messages: [] },
        ready: true,
        routing: {
          navigate,
          overlay: null,
          setOverlay: vi.fn(),
          openSettings: vi.fn(),
          dialogs: { createBotOpen: false },
          rightPanel: { panel: null, setPanel, setModelFocusRequest: vi.fn() },
        },
        sidebar: {
          isMobile,
          collapsed: false,
          setCollapsedPref: vi.fn(),
          setMobileSidebarOpen: vi.fn(),
        },
        menus: { mobileOpen: false, createMenuOpen: false, setCreateMenuOpen: vi.fn() },
        computerOpen: false,
      });
      return captured.spotlight;
    }
    try {
      await act(async () =>
        root.render(
          <QueryClientProvider client={client}>
            <MemoryRouter
              initialEntries={[{ pathname: "/app/chief-1", state: { startFirstDay: "chief-1" } }]}
            >
              <Harness />
            </MemoryRouter>
          </QueryClientProvider>,
        ),
      );
      expect(captured?.spotlight).toBeNull();
      expect(setPanel).toHaveBeenCalledTimes(isMobile ? 0 : 1);
      if (!isMobile) expect(setPanel).toHaveBeenCalledWith("settings");
    } finally {
      await act(async () => root.unmount());
      client.clear();
      host.remove();
    }
  },
);

const welcome: ThreadMessage = {
  id: "welcome",
  threadId: "thread",
  seq: 1,
  role: "bot",
  createdAt: "2027-03-04T00:00:00Z",
  blocks: [{ kind: "choice", question: "Where to start?", draft: true, options: [] }],
};
const firstMessage: ThreadMessage = {
  id: "message",
  threadId: "thread",
  seq: 2,
  role: "user",
  createdAt: "2027-03-04T00:00:00Z",
  author: { id: "person", name: "Person" },
  blocks: [{ kind: "text", text: "Help me with orders." }],
};

it("offers the guide after the welcome card and the first user message", () => {
  const skipped = { botId: "chief", firstDay: null };
  expect(shouldOfferGuide(skipped, "chief", [welcome], "person", false)).toBe(false);
  expect(shouldOfferGuide(skipped, "chief", [welcome, firstMessage], "person", false)).toBe(true);
});

it("waits for closing buttons to appear, then offers the guide after a click, later message, or return", () => {
  const status = { botId: "chief", firstDay: { report: true, sourceSeq: 2, hasProposals: true } };
  const closingPending: ThreadMessage = {
    ...welcome,
    seq: 3,
    blocks: [
      {
        kind: "choice",
        question: "Continue?",
        sendOnClick: true,
        options: [{ id: "morning-report", label: "Morning report", letter: "A" }],
      },
    ],
  };
  const closingClicked: ThreadMessage = {
    ...closingPending,
    blocks: [
      {
        kind: "choice",
        question: "Continue?",
        sendOnClick: true,
        options: [{ id: "morning-report", label: "Morning report", letter: "A" }],
        sentOptionIds: ["morning-report"],
      },
    ],
  };
  // Before closing buttons appear, never interrupt the follow-up exchange.
  expect(shouldOfferGuide(status, "chief", [firstMessage], "person", true)).toBe(false);
  expect(shouldOfferGuide(status, "chief", [{ ...firstMessage, seq: 3 }], "person", true)).toBe(
    false,
  );
  expect(shouldOfferGuide(status, "chief", [firstMessage], "person", false)).toBe(false);
  // Once closing buttons are present: wait for click, a message after them, or returning later.
  expect(shouldOfferGuide(status, "chief", [firstMessage, closingPending], "person", true)).toBe(
    false,
  );
  expect(shouldOfferGuide(status, "chief", [firstMessage, closingClicked], "person", true)).toBe(
    true,
  );
  expect(
    shouldOfferGuide(
      status,
      "chief",
      [firstMessage, closingPending, { ...firstMessage, seq: 4 }],
      "person",
      true,
    ),
  ).toBe(true);
  expect(shouldOfferGuide(status, "chief", [firstMessage, closingPending], "person", false)).toBe(
    true,
  );
  // No proposals fallback: offer after report + a follow-up message or return.
  const noProposals = {
    botId: "chief",
    firstDay: { report: true, sourceSeq: 2, hasProposals: false },
  };
  expect(shouldOfferGuide(noProposals, "chief", [firstMessage], "person", false)).toBe(true);
  expect(
    shouldOfferGuide(noProposals, "chief", [{ ...firstMessage, seq: 4 }], "person", true),
  ).toBe(true);
  expect(
    shouldOfferGuide(
      { ...status, firstDay: { ...status.firstDay, report: false } },
      "chief",
      [firstMessage, closingClicked],
      "person",
      false,
    ),
  ).toBe(false);
});

it("does not offer the guide when the account is ineligible or has already dismissed it", () => {
  expect(shouldOfferGuide(null, "chief", [welcome, firstMessage], "person", false)).toBe(false);
});

it("goes on to the next step when that step opens the screen the person just closed", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const rectangle = new DOMRect(20, 30, 130, 35);
  const controls = ["suggest", "app"].map((name) => {
    const button = document.body.appendChild(document.createElement("button"));
    button.dataset.onboardingTarget = name;
    vi.spyOn(button, "getClientRects").mockReturnValue([rectangle] as unknown as DOMRectList);
    vi.spyOn(button, "getBoundingClientRect").mockReturnValue(rectangle);
    return button;
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const client = new QueryClient();
  const queries = {
    onboarding: {
      guideStatus: {
        queryOptions: () => ({ queryKey: ["guideStatus"], queryFn: async () => null }),
      },
      checklist: {
        queryOptions: () => ({ queryKey: ["checklist"], queryFn: async () => emptyChecklist }),
      },
    },
  } as unknown as SpaceQueries;
  const show = async (open: boolean) => {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <GuidedOnboarding
            queries={queries}
            level="basic"
            computerSeen={false}
            finish={vi.fn()}
            me={{ userId: "new-user", spaceId: "space", needsModel: false } as Me}
            sentMessage
            canUseComputer={false}
            isBusy={(after) => after === "suggest" && open}
            prepare={vi.fn()}
            closeSettings={vi.fn()}
            cancel={vi.fn()}
          />
        </QueryClientProvider>,
      ),
    );
    await act(async () => vi.advanceTimersByTimeAsync(700));
  };
  const step = () =>
    document.querySelector<HTMLElement>('[data-testid="onboarding-guide"]')?.dataset.step;
  try {
    await show(false);
    expect(step()).toBe("suggest");
    await act(async () => controls[0]?.click());
    await show(true);
    expect(step()).toBeUndefined();
    await show(false);
    expect(step()).toBe("app");
    await show(true);
    expect(step()).toBe("app");
  } finally {
    await act(async () => root.unmount());
    client.clear();
    for (const control of controls) control.remove();
    host.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});

describeNextSteps();

function describeNextSteps() {
  const me = { id: "person", name: "Demo User" };
  const request: ThreadMessage = {
    id: "request",
    threadId: "chat",
    seq: 2,
    role: "user",
    author: me,
    blocks: [{ kind: "text", text: "Plan three lunches." }],
    createdAt: new Date(0).toISOString(),
  };
  const reply: ThreadMessage = {
    ...request,
    id: "reply",
    seq: 3,
    role: "bot",
    runId: "run",
    blocks: [{ kind: "text", text: "Here’s a plan for three lunches." }],
  };
  const baseline = {
    userId: me.id,
    messages: [request, reply],
    completedRunId: reply.runId,
    canConnectApp: true,
    canAddBot: true,
    completed: new Set<never>(),
    history: { refusals: 0, tried: [] },
  };

  it("offers a correction after a result, a schedule after repeated work, and an app after a connection is requested", () => {
    expect(onboardingNextStep(baseline)?.step).toBe("correct");
    expect(
      onboardingNextStep({ ...baseline, messages: [{ ...request, seq: 1 }, request, reply] })?.step,
    ).toBe("routine");
    const appCard: ThreadMessage = {
      ...reply,
      id: "app",
      seq: 4,
      blocks: [
        {
          kind: "app_connect",
          name: "Example Calendar",
          provider: "example",
          description: "",
          logo: null,
          status: "pending",
        },
      ],
    };
    expect(onboardingNextStep({ ...baseline, messages: [request, reply, appCard] })?.step).toBe(
      "app",
    );
    expect(
      onboardingNextStep({
        ...baseline,
        history: { refusals: 0, tried: ["correct", "routine", "app"] },
      })?.step,
    ).toBe("bot");
  });

  it("ignores unrelated, unfinished and refused work and respects app restrictions", () => {
    expect(onboardingNextStep({ ...baseline, completedRunId: undefined })).toBeUndefined();
    expect(onboardingNextStep({ ...baseline, completedRunId: "different" })).toBeUndefined();
    expect(
      onboardingNextStep({ ...baseline, messages: [{ ...request, runId: "other" }, reply] }),
    ).toBeUndefined();
    for (const text of [
      "",
      "I can’t do that.",
      "Mình không thể làm việc này.",
      "Xin lỗi, mình chưa thể giúp bạn.",
    ]) {
      expect(
        onboardingNextStep({
          ...baseline,
          messages: [request, { ...reply, blocks: [{ kind: "text", text }] }],
        }),
      ).toBeUndefined();
    }
    expect(
      onboardingNextStep({
        ...baseline,
        canConnectApp: false,
        canAddBot: false,
        history: { refusals: 0, tried: ["correct", "routine"] },
      }),
    ).toBeUndefined();
  });
  it("backs off after three refusals, two completed capabilities, or a request for clarification", () => {
    expect(
      onboardingNextStep({ ...baseline, history: { refusals: 3, tried: [] } }),
    ).toBeUndefined();
    expect(
      onboardingNextStep({ ...baseline, completed: new Set(["connect_app", "create_routine"]) }),
    ).toBeUndefined();
    expect(
      onboardingNextStep({
        ...baseline,
        messages: [
          request,
          { ...reply, blocks: [{ kind: "text", text: "How many people are there?" }] },
        ],
      }),
    ).toBeUndefined();
    expect(
      onboardingNextStep({ ...baseline, history: { refusals: 1, replyId: reply.id, tried: [] } }),
    ).toBeUndefined();
    expect(onboardingNextStep({ ...baseline, running: true })).toBeUndefined();
    expect(
      onboardingNextStep({
        ...baseline,
        messages: [
          request,
          reply,
          {
            ...reply,
            id: "progress:1",
            seq: 4,
            blocks: [{ kind: "progress", text: "Reading…", activity: true }],
          },
        ],
      }),
    ).toBeUndefined();
    expect(
      onboardingNextStep({
        ...baseline,
        messages: [
          request,
          {
            ...reply,
            blocks: [{ kind: "ask", text: "Want me to save this?", status: "pending" }],
          },
        ],
      }),
    ).toBeUndefined();
    const sixRequests = Array.from({ length: 6 }, (_, index) => ({
      ...request,
      id: `req-${index}`,
      seq: index * 2 + 1,
      blocks: [{ kind: "text" as const, text: `Task ${index}` }],
    }));
    expect(
      onboardingNextStep({
        ...baseline,
        messages: [...sixRequests, { ...reply, seq: 99 }],
      }),
    ).toBeUndefined();
    expect(
      onboardingNextStep({
        ...baseline,
        canAddBot: false,
        history: { refusals: 0, tried: ["correct", "routine", "app"] },
      }),
    ).toBeUndefined();
  });
}
