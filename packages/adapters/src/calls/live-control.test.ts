import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { RealtimeVoiceSessionRequest } from "@rakazo/adapter-kit";
import { buildLiveVoiceWsUrl } from "@rakazo/contracts/voice-live";
import { expect, it, vi } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { openGoogleRealtimeSession } from "../providers/voice/google/google-realtime.js";
import { controlRows } from "../computers/screens/control-rows.js";
import { asksToOpen, requestedControl } from "./live-screen-controls.js";
import { LiveVoiceBridge } from "./live-voice-bridge.js";

type Sent = {
  toolResponse?: { functionResponses: { response: { output: string } }[] };
  clientContent?: { turnComplete: boolean };
};

/** The whole path from Gemini's messages to the person's computer, without a real service. */
async function liveControl(handsFree: boolean, options: { account?: () => string } = {}) {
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
  const device: { method: string; actions?: unknown; switchTo?: unknown }[] = [];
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
      async *request(_: string, request: { method: string; switchTo?: string; actions?: unknown }) {
        if (request.method === "screenSession") {
          if (request.switchTo) {
            device.push(request);
            app = "chrome";
          }
          yield { app, name: app && "Chrome", ...(handsFree ? { handsFree } : {}) };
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
  const seen: { type: string; action?: { id: string; control: string }; text?: string }[] = [];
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
    expect(await first).not.toMatch(/unknown tool/i);
    let view = JSON.parse(await live.call({ kind: "observe", revision: 0 }).catch(() => "{}"));
    if (!live.device.some((r) => r.switchTo)) {
      await live.call({ kind: "switch", app: "Chrome", intent: "navigate", revision: 0 });
      view = JSON.parse(await live.call({ kind: "observe", revision: 0 }));
    }
    expect(live.device).toContainEqual(expect.objectContaining({ switchTo: "Chrome" }));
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

it("asks on screen before each step without hands-free, then does it", async () => {
  const live = await liveControl(false);
  try {
    live.say("Bấm vào nút Green");
    const opening = live.call({ kind: "switch", app: "Chrome", intent: "navigate", revision: 0 });
    await vi.waitFor(() => expect(live.allow()).toBe("Chrome"));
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

it("opens an app and clicks on the caller's ChatGPT account, with no bot and no provider key", async () => {
  let credential = "own";
  const live = await liveControl(true, { account: () => credential });
  const send = (message: object) => live.client.send(JSON.stringify(message));
  const results = () => live.seen.filter((m) => m.type === "screen_result");
  try {
    expect(live.seen.some((m) => m.type === "ready")).toBe(true);
    send({ type: "speech_started" });
    send({ type: "heard", text: "Mở Chrome rồi vào tab Orders" });
    const step = async (id: string, args: object) => {
      const before = results().length;
      send({ type: "screen_tool", id, args: JSON.stringify(args) });
      await vi.waitFor(() => expect(results().length).toBeGreaterThan(before));
      return results().at(-1)!.text!;
    };
    const view = JSON.parse(
      await step("open", { kind: "switch", app: "Chrome", intent: "navigate", revision: 0 }),
    );
    expect(live.device).toContainEqual(expect.objectContaining({ switchTo: "Chrome" }));
    const click = { kind: "click", element: 2, intent: "navigate", revision: view.revision };
    await step("click", click);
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
  expect(requestedControl("green", rows)).toBeUndefined();
});
