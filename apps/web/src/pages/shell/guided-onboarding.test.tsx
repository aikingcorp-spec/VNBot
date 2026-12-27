// @vitest-environment jsdom

import type { ThreadMessage } from "@rakazo/contracts";
import { expect, it } from "vitest";
import { onboardingNextStep } from "./onboarding-next-step";
import { awaitingAnswer, shouldOfferGuide } from "./use-onboarding-guide";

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

it("leaves the chat to the bot's pending question", () => {
  expect(awaitingAnswer([{ ...welcome, blocks: [{ kind: "text", text: "Which one?" }] }])).toBe(
    true,
  );
  expect(awaitingAnswer([{ ...welcome, blocks: [{ kind: "ask", text: "Approve?" }] }])).toBe(true);
  expect(awaitingAnswer([welcome, firstMessage])).toBe(false);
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
