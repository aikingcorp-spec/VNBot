import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { RealtimeVoiceSessionRequest } from "@rakazo/adapter-kit";
import { buildLiveVoiceWsUrl } from "@rakazo/contracts/voice-live";
import { expect, it, vi } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { controlRows } from "../computers/screens/control-rows.js";
import { openGoogleRealtimeSession } from "../providers/voice/google/google-realtime.js";
import type { LiveDriveModelTurn } from "./live-driver.js";
import { appToOpen, asksToOpen, requestedControl } from "./live-screen-controls.js";
import type { ScreenWork } from "./live-screen-work.js";
import { LiveVoiceBridge } from "./live-voice-bridge.js";

type Sent = {
  toolResponse?: { functionResponses: { response: { output: string } }[] };
  clientContent?: { turnComplete: boolean };
};

/** The whole path from Gemini's messages to the person's computer, without a real service. */
async function liveControl(
  handsFree: boolean,
  options: {
    platform?: "darwin" | "win32";
    account?: () => string;
    work?: (work: ScreenWork) => Promise<string>;
    /** The desktop can work its whole screen; this writes the model's lines. */
    plan?: (turn: LiveDriveModelTurn) => AsyncIterable<string>;
  } = {},
) {
  const rows = '- [1] button "Green"\n- [2] tab "Orders"';
  const http = createServer();
  const gemini = new WebSocketServer({ noServer: true });
  const sent: Sent[] = [];
  let model: WebSocket | undefined;
  http.on("upgrade", (request, socket, head) => {
    if (!request.url?.startsWith("/gemini")) return;
    gemini.handleUpgrade(request, socket, head, (ws) => {
      model = ws;
      ws.on("message", (data) => {
        const message = JSON.parse(data.toString());
        if (message.setup) ws.send(JSON.stringify({ setupComplete: {} }));
        else sent.push(message);
      });
    });
  });
  const device: { method: string; actions?: unknown; switchTo?: unknown; steps?: unknown }[] = [];
  let app = "";
  const bridge = new LiveVoiceBridge({
    prisma: {
      spaceMember: { findUnique: async () => ({ role: "member" }) },
      spaceSettingOverride: { findUnique: async () => null },
      actionApprovalRule: { findMany: async () => [] },
      userActionApprovalRule: { findMany: async () => [] },
      userRealtimeVoicePreference: {
        findUnique: async () => ({ credentialId: options.account?.() }),
      },
    },
    userDevices: {
      connected: async () => ({ deviceId: "laptop", platform: "win32", name: "Laptop" }),
      pairedSince: async () => new Date(0),
      async *request(
        _: string,
        request: { method: string; switchTo?: string; actions?: unknown; steps?: unknown[] },
      ) {
        if (request.method === "screenDrive") {
          if (request.steps) device.push(request);
          yield {
            completed: request.steps?.length ?? 0,
            app: "Chrome",
            image: { mimeType: "image/jpeg", data: "AA==", width: 1, height: 1 },
          };
          return;
        }
        if (request.method === "screenSession") {
          if (request.switchTo) {
            device.push(request);
            app = "chrome";
          }
          yield {
            app,
            name: app && "Chrome",
            ...(handsFree ? { handsFree } : {}),
            ...(options.plan ? { drive: true, platform: options.platform } : {}),
          };
          return;
        }
        const view = { app: "Chrome", tree: rows, treeComplete: true, snapshot: "view" };
        if (request.method === "screenObserve") yield view;
        else {
          device.push(request);
          yield { completed: 1, observation: view };
        }
      },
    },
    realtime: { subscribe: async () => async () => {} },
    authenticate: async () => ({ userId: "owner", spaceId: "space", email: "a@example.test" }),
    trustedOrigin: () => true,
    controlScreen: (_actor: unknown, _credentialId: string, work: ScreenWork) =>
      options.work!(work),
    planScreen: async () => options.plan && { model: "fake-vision-model", plan: options.plan },
    openRealtime: async (_: unknown, request: Omit<RealtimeVoiceSessionRequest, "apiKey">) => ({
      provider: "google",
      session: await openGoogleRealtimeSession(
        { ...request, apiKey: "test" },
        { signal: request.signal } as never,
        { url: `ws://127.0.0.1:${(http.address() as AddressInfo).port}/gemini` },
      ),
    }),
  } as unknown as ConstructorParameters<typeof LiveVoiceBridge>[0]);
  http.on("upgrade", bridge.handleUpgrade);
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const client = new WebSocket(
    buildLiveVoiceWsUrl({
      baseUrl: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
      callId: "call",
      screen: true,
      accountControl: Boolean(options.account),
    }),
  );
  const seen: {
    type: string;
    id?: string;
    action?: { id: string; control: string };
    text?: string;
    code?: string;
  }[] = [];
  client.on("message", (data) => {
    const message = JSON.parse(data.toString());
    seen.push(message);
    if (message.type === "select_screen")
      client.send(
        JSON.stringify({
          type: "screen",
          credentialId: options.account && "own",
          target: { app: "", deviceId: "laptop", liveGrant: "grant" },
        }),
      );
  });
  await vi.waitFor(() =>
    expect(seen.some((m) => m.type === "ready" || m.type === "closed")).toBe(true),
  );
  let calls = 0;
  return {
    device,
    client,
    seen,
    sent,
    speak: (text: string) =>
      model!.send(
        JSON.stringify({
          serverContent: {
            outputTranscription: { text },
            modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm", data: "AAAA" } }] },
          },
        }),
      ),
    say: (text: string) =>
      model!.send(JSON.stringify({ serverContent: { inputTranscription: { text } } })),
    done: () => model!.send(JSON.stringify({ serverContent: { turnComplete: true } })),
    /** Gemini asks for one step and gets VNBot's answer. */
    async call(args: object) {
      const before = sent.filter((m) => m.toolResponse).length;
      model!.send(
        JSON.stringify({
          toolCall: { functionCalls: [{ id: `c${++calls}`, name: "screen", args }] },
        }),
      );
      await vi.waitFor(() =>
        expect(sent.filter((m) => m.toolResponse).length).toBeGreaterThan(before),
      );
      return sent.filter((m) => m.toolResponse).at(-1)!.toolResponse!.functionResponses[0]!.response
        .output;
    },
    allow() {
      const { action } = seen.findLast((m) => m.type === "approval" && m.action)!;
      client.send(JSON.stringify({ type: "decision", id: action!.id, allow: true }));
      return action!.control;
    },
    async close() {
      client.terminate();
      await bridge.close();
      gemini.close();
      http.closeAllConnections();
      http.close();
    },
  };
}

it("opens the app and clicks when Gemini acts before it writes down what was said", async () => {
  const live = await liveControl(true);
  try {
    // Gemini promises no order between a step and the words that asked for it.
    const first = live.call({ kind: "switch", app: "Chrome", intent: "navigate", revision: 0 });
    live.say("Mở Chrome rồi vào tab Orders giúp anh");
    const view = JSON.parse(await first);
    expect(live.device).toContainEqual(expect.objectContaining({ switchTo: "Google Chrome" }));
    await live.call({ kind: "click", element: 2, intent: "navigate", revision: view.revision });
    expect(live.device).toContainEqual(
      expect.objectContaining({ actions: [{ kind: "click", element: 2 }] }),
    );
    // Hands-free was allowed and the caller named both, so the words answer by themselves.
    expect(live.seen.findLast((m) => m.type === "approval")?.action).toBeUndefined();
    // Sending the view on its own would cut Gemini off in the middle of a step.
    expect(live.sent.some((m) => m.clientContent)).toBe(false);
  } finally {
    await live.close();
  }
});

it("works the whole screen from what Gemini heard, whatever Gemini itself says or tries", async () => {
  const plan = vi.fn(async function* ({ ran }: LiveDriveModelTurn) {
    yield ran.length ? 'say "Có hai đơn mới."\ndone' : "click 500 500\nlook\n";
  });
  const live = await liveControl(true, { plan });
  try {
    live.say("Mở tab Facebook giúp anh");
    live.speak("Xin lỗi, em không làm được.");
    await vi.waitFor(() =>
      expect(live.device.at(-1)?.steps).toEqual([{ kind: "url", url: "https://www.facebook.com" }]),
    );
    live.done();
    live.say("Xem giúp anh có đơn nào mới không");
    const reply = await live.call({ kind: "observe", revision: 0 });
    expect(reply).toContain("already");
    await vi.waitFor(() =>
      expect(live.seen).toContainEqual(
        expect.objectContaining({ type: "transcript", text: "Có hai đơn mới." }),
      ),
    );
    expect(live.device.at(-1)?.steps).toEqual([{ kind: "click", x: 500, y: 500 }]);
    expect(JSON.stringify(live.seen)).not.toContain("Xin lỗi");
    expect(live.seen.some((m) => m.type === "approval" && m.action)).toBe(false);
  } finally {
    await live.close();
  }
});

it.each([
  [undefined, "ctrl+w", "win+space"],
  ["darwin", "cmd+w", "cmd+space"],
] as const)(
  "uses the %s grant for immediate and planned shortcuts",
  async (platform, close, search) => {
    const plan = vi.fn(async function* (turn: LiveDriveModelTurn) {
      yield turn.ran.length ? "done" : "key cmd+space\nlook";
    });
    const live = await liveControl(true, { platform, plan });
    try {
      live.say("Đóng tab");
      await vi.waitFor(() =>
        expect(live.device.at(-1)?.steps).toEqual([{ kind: "press", keys: close }]),
      );
      expect(plan).not.toHaveBeenCalled();
      live.done();
      live.say("Tìm ứng dụng giúp anh");
      await vi.waitFor(() =>
        expect(live.device.at(-1)?.steps).toEqual([{ kind: "press", keys: search }]),
      );
      expect(plan.mock.calls[0]?.[0].platform).toBe(platform ?? "win32");
    } finally {
      await live.close();
    }
  },
);

it("works the whole screen on a ChatGPT sign-in, and stops at once when it is taken back", async () => {
  let credential = "own";
  const plan = vi.fn(async function* () {
    yield "done";
  });
  const live = await liveControl(true, { account: () => credential, plan });
  const send = (message: object) => live.client.send(JSON.stringify(message));
  try {
    send({ type: "speech_started" });
    send({ type: "heard", text: "Cuộn xuống" });
    send({ type: "screen_request", id: "d1", text: "Cuộn xuống" });
    await vi.waitFor(() =>
      expect(live.device.at(-1)?.steps).toEqual([{ kind: "scroll", notches: 5 }]),
    );
    credential = "changed";
    const acted = live.device.length;
    send({ type: "text", text: "Mở YouTube" });
    await vi.waitFor(() =>
      expect(live.seen.at(-1)).toMatchObject({ type: "screen_result", code: "SCREEN_WORK_MODEL" }),
    );
    expect(live.device).toHaveLength(acted);
    expect(plan).not.toHaveBeenCalled();
  } finally {
    await live.close();
  }
});

it("shows what came of a step instead of the model's spoken guess about it", async () => {
  const live = await liveControl(true);
  try {
    live.say("Mở Chrome");
    live.speak("Xin lỗi, em không điều khiển được máy tính.");
    await live.call({ kind: "switch", app: "Chrome", intent: "navigate", revision: 0 });
    live.speak("Có hai đơn mới.");
    live.done();
    await vi.waitFor(() =>
      expect(live.seen.filter((m) => m.type === "transcript").map((m) => m.text)).toEqual([
        "Mở Chrome",
        "Có hai đơn mới.",
      ]),
    );
    expect(live.seen.some((m) => m.type === "audio")).toBe(false);
    expect(JSON.stringify(live.seen)).not.toContain("Xin lỗi");
  } finally {
    await live.close();
  }
});

it("asks on screen before each step without hands-free, then does it", async () => {
  const live = await liveControl(false);
  try {
    live.say("Bấm vào nút Green");
    const opening = live.call({ kind: "switch", app: "Chrome", intent: "navigate", revision: 0 });
    await vi.waitFor(() => expect(live.allow()).toBe("Google Chrome"));
    const view = JSON.parse(await opening);
    const click = live.call({
      kind: "click",
      element: 1,
      intent: "confirm",
      revision: view.revision,
    });
    await vi.waitFor(() => expect(live.allow()).toBe("Green"));
    await click;
    expect(live.device.at(-1)).toMatchObject({ actions: [{ kind: "click", element: 1 }] });
  } finally {
    await live.close();
  }
});

/** Live control on a ChatGPT sign-in, where the browser holds the voice and hands over words. */
async function accountControl(
  work: (work: ScreenWork) => Promise<string>,
  options: { handsFree?: boolean; account?: () => string } = {},
) {
  const live = await liveControl(options.handsFree ?? true, {
    account: options.account ?? (() => "own"),
    work,
  });
  const send = (message: object) => live.client.send(JSON.stringify(message));
  const result = (id?: string) =>
    vi.waitFor(() => {
      const found = live.seen.find((m) => m.type === "screen_result" && m.id === id);
      expect(found).toBeDefined();
      return found!;
    });
  return { live, send, result };
}

const openOrders = async ({ tool }: ScreenWork) => {
  const opening = { kind: "switch", app: "Chrome", intent: "navigate", revision: 0 };
  const { revision } = JSON.parse(await tool(opening));
  await tool({ kind: "click", element: 2, intent: "navigate", revision });
  return "Em đã mở tab Orders.";
};

it("does what the caller said on their ChatGPT account, from the plain words it hands over", async () => {
  let credential = "own";
  const work = vi.fn(openOrders);
  const { live, send, result } = await accountControl(work, { account: () => credential });
  try {
    const words = "Mở Chrome rồi vào tab Orders";
    send({ type: "speech_started" });
    // The service hands the words over before it says that the turn is done.
    send({ type: "screen_request", id: "open", text: words });
    send({ type: "heard", text: words });
    expect(await result("open")).toMatchObject({ text: "Em đã mở tab Orders." });
    expect(work.mock.calls[0]![0].request).toBe(words);
    expect(live.device).toContainEqual(expect.objectContaining({ switchTo: "Google Chrome" }));
    expect(live.device.at(-1)).toMatchObject({ actions: [{ kind: "click", element: 2 }] });
    expect(live.seen.some((m) => m.type === "approval" && m.action)).toBe(false);
    // Turning the account off in Settings ends control at once.
    credential = "changed";
    const acted = live.device.length;
    send({ type: "speech_started" });
    await vi.waitFor(() => expect(live.seen.at(-1)?.type).toBe("closed"));
    expect(live.device).toHaveLength(acted);
  } finally {
    await live.close();
  }
});

it("still asks on screen for a step the caller did not say themselves", async () => {
  const { live, send, result } = await accountControl(openOrders);
  try {
    send({ type: "speech_started" });
    send({ type: "heard", text: "Làm giúp anh việc hôm qua" });
    // The handed-over text is not proof of what was said, so it cannot allow a step.
    send({ type: "screen_request", id: "open", text: "Mở Chrome rồi vào tab Orders" });
    await vi.waitFor(() => expect(live.allow()).toBe("Google Chrome"));
    await vi.waitFor(() => expect(live.allow()).toBe("Orders"));
    await result("open");
    expect(live.device).toHaveLength(2);
  } finally {
    await live.close();
  }
});

it("goes on while the caller chats, stops at a stop word, and does a typed request itself", async () => {
  const requests: string[] = [];
  const { live, send, result } = await accountControl(async ({ request, signal, ...work }) => {
    requests.push(request);
    if (request !== "Xem đơn mới") return openOrders({ request, signal, ...work });
    await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    return "";
  });
  try {
    send({ type: "speech_started" });
    send({ type: "heard", text: "Xem đơn mới" });
    send({ type: "screen_request", id: "long", text: "Xem đơn mới" });
    await vi.waitFor(() => expect(requests).toEqual(["Xem đơn mới"]));
    send({ type: "screen_request", id: "again", text: "Xem đơn mới" });
    expect((await result("again")).text).toContain("already being worked on");
    send({ type: "speech_started" });
    send({ type: "heard", text: "Ừ được đó" });
    send({ type: "screen_request", id: "assent", text: "Ừ được đó" });
    expect((await result("assent")).text).toContain("already being worked on");
    expect(live.seen.some((m) => m.id === "long")).toBe(false);
    send({ type: "speech_started" });
    send({ type: "heard", text: "Dừng lại." });
    expect(await result("long")).toMatchObject({ code: "SCREEN_WORK_STOPPED" });
    send({ type: "text", text: "Mở Chrome rồi vào tab Orders" });
    await vi.waitFor(() =>
      expect(live.seen).toContainEqual(
        expect.objectContaining({ type: "transcript", text: "Em đã mở tab Orders." }),
      ),
    );
    expect(live.device.at(-1)).toMatchObject({ actions: [{ kind: "click", element: 2 }] });
  } finally {
    await live.close();
  }
});

it("opens an app and clicks a named control without waiting for a model", async () => {
  const work = vi.fn(openOrders);
  const { live, send, result } = await accountControl(work, { handsFree: false });
  try {
    for (const [id, text] of [
      ["open", "Mở Chrome giúp anh"],
      ["click", "Bấm vào nút Green"],
    ]) {
      send({ type: "speech_started" });
      send({ type: "heard", text });
      send({ type: "screen_request", id, text });
      await result(id);
    }
    expect(work).not.toHaveBeenCalled();
    expect(live.device).toMatchObject([
      { switchTo: "Google Chrome" },
      { actions: [{ kind: "click", element: 1 }] },
    ]);
    // Handed over again without new words, the same step is no longer allowed by itself.
    send({ type: "screen_request", id: "again", text: "Bấm vào nút Green" });
    await vi.waitFor(() => expect(live.allow()).toBe("Green"));
    await result("again");
  } finally {
    await live.close();
  }
});

it("does nothing more once the caller declined a step", async () => {
  const replies: string[] = [];
  const { live, send, result } = await accountControl(async ({ tool }) => {
    for (const app of ["Mail", "Notes"])
      replies.push(await tool({ kind: "switch", app, intent: "navigate", revision: 0 }));
    return "Dạ em dừng.";
  });
  try {
    send({ type: "speech_started" });
    send({ type: "screen_request", id: "work", text: "Xem thư giúp anh" });
    const card = await vi.waitFor(() => {
      const found = live.seen.findLast((m) => m.type === "approval")?.action;
      expect(found).toBeDefined();
      return found!;
    });
    send({ type: "decision", id: card.id, allow: false });
    await result("work");
    expect(replies).toHaveLength(2);
    expect(new Set(replies).size).toBe(1);
    expect(live.device).toEqual([]);
  } finally {
    await live.close();
  }
});

it.each([
  ["Mở Zalo giúp anh nhé.", "Zalo"],
  ["Mở ứng dụng Ghi chú", "Ghi chú"],
  ["Open Notes", "Notes"],
  ["Mở tab Orders", undefined],
  ["Mở Chrome rồi vào Gmail", undefined],
  ["Mở file báo cáo", undefined],
])("takes %j as opening %s", (request, app) => {
  expect(appToOpen(request)).toBe(app);
});

it("tells the caller why a request failed instead of staying quiet", async () => {
  const { live, send, result } = await accountControl(async () => {
    throw new Error("private detail");
  });
  try {
    send({ type: "speech_started" });
    send({ type: "screen_request", id: "open", text: "Xem đơn mới" });
    const { text, code } = await result("open");
    expect(code).toBe("SCREEN_WORK_FAILED");
    expect(text).toContain("failed");
    expect(text).not.toContain("private detail");
  } finally {
    await live.close();
  }
});

it("refuses an account that is not the one chosen in Settings", async () => {
  const live = await liveControl(true, { account: () => "someone-else" });
  try {
    expect(live.seen.some((m) => m.type === "ready")).toBe(false);
    expect(live.device).toEqual([]);
  } finally {
    await live.close();
  }
});

it.each([
  ["mở chrome", true],
  ["em ơi mở chrome lên giúp anh nhé", true],
  ["hãy chuyển sang chrome đi", true],
  ["open chrome", true],
  ["mở chrome rồi gửi mail", false],
  ["đừng mở chrome", false],
])("takes %j as a plain request to open Chrome: %s", (request, plain) => {
  expect(asksToOpen(request, "Chrome")).toBe(plain);
});

it("knows a Vietnamese click by the exact control name, never a sensitive one", () => {
  const rows = controlRows('- [1] button "Green"\n- [2] button "Gửi"');
  expect(requestedControl("bấm vào nút green giúp anh", rows)?.element).toBe(1);
  expect(requestedControl("bấm nút gửi", rows)).toBeUndefined();
  // What an OK agrees to is only known from the window around it.
  expect(requestedControl("bấm nút ok", controlRows('- [1] button "OK"'))).toBeUndefined();
  expect(requestedControl("green", rows)).toBeUndefined();
});
