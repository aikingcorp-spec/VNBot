import { deferred, flush } from "@rakazo/core/test-async";
import { afterEach, expect, it, vi } from "vitest";
import { startLiveVoiceSession } from "./live-voice-client.js";

afterEach(() => vi.unstubAllGlobals());

it("accepts typed control while microphone permission is pending and releases a late stream", async () => {
  vi.stubGlobal("window", { location: new URL("https://example.test") });
  const grant = deferred<MediaStream>();
  const getUserMedia = vi.fn(() => grant.promise);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal(
    "AudioContext",
    class {
      async close() {}
    },
  );
  const send = vi.fn();
  let disconnect!: () => void;
  let receive!: (data: unknown) => void;
  vi.stubGlobal(
    "WebSocket",
    class {
      static OPEN = 1;
      readyState = 1;
      send = send;
      onclose?: () => void;
      onmessage?: (event: { data: string }) => void;
      constructor() {
        disconnect = () => this.onclose?.();
        receive = (data) => this.onmessage?.({ data: JSON.stringify(data) });
      }
      close() {}
    },
  );
  const onEnd = vi.fn();
  const onUpdate = vi.fn();
  const onTextAccepted = vi.fn();
  const client = startLiveVoiceSession({
    callId: "call",
    botId: "bot",
    screen: { app: "Notes", deviceId: "desktop", liveGrant: "grant" },
    isActive: () => true,
    isMuted: () => false,
    onUpdate,
    onTextAccepted,
    onFallback: vi.fn(),
    onEnd,
  });
  receive({ type: "select_screen" });
  expect(getUserMedia).not.toHaveBeenCalled();
  receive({ type: "ready", screen: true });
  expect(getUserMedia).toHaveBeenCalledOnce();
  expect(onUpdate).toHaveBeenCalledWith(
    expect.objectContaining({ connectedAt: expect.any(Number) }),
  );
  client.sendText("Show me the toolbar");
  expect(JSON.parse(send.mock.calls.at(-1)![0])).toEqual({
    type: "text",
    text: "Show me the toolbar",
  });
  expect(onTextAccepted).not.toHaveBeenCalled();
  receive({ type: "text_accepted", text: "Show me the toolbar" });
  expect(onTextAccepted).toHaveBeenCalledExactlyOnceWith("Show me the toolbar");
  expect(onUpdate).not.toHaveBeenCalledWith({ microphoneReady: true });
  receive({ type: "approval", action: { id: "current", control: "Save" } });
  send.mockClear();
  client.decide?.("old", true);
  client.decide?.("current", false);
  client.decide?.("current", true);
  expect(send).toHaveBeenCalledExactlyOnceWith(
    JSON.stringify({ type: "decision", id: "current", allow: false }),
  );
  disconnect();
  expect(onEnd).toHaveBeenCalledWith(expect.any(String));
  const stop = vi.fn();
  grant.resolve({ getTracks: () => [{ stop }] } as unknown as MediaStream);
  await flush();
  expect(stop).toHaveBeenCalledOnce();
});

it.each([
  ["NotAllowedError", "cho phép VNBot"],
  ["NotFoundError", "Không tìm thấy mic"],
  ["NotReadableError", "thiết bị đầu vào"],
])("explains %s without ending typed live control", async (name, expected) => {
  vi.stubGlobal("window", { location: new URL("https://example.test") });
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: async () => {
        throw new DOMException("private", name);
      },
    },
  });
  vi.stubGlobal(
    "AudioContext",
    class {
      async close() {}
    },
  );
  let ready!: () => void;
  const send = vi.fn();
  vi.stubGlobal(
    "WebSocket",
    class {
      static OPEN = 1;
      readyState = 1;
      send = send;
      onmessage?: (event: { data: string }) => void;
      constructor() {
        ready = () => this.onmessage?.({ data: JSON.stringify({ type: "ready", screen: true }) });
      }
      close() {}
    },
  );
  const onUpdate = vi.fn();
  const client = startLiveVoiceSession({
    callId: "call",
    botId: "bot",
    vietnamese: true,
    screen: { app: "Notes", deviceId: "desktop", liveGrant: "grant" },
    isActive: () => true,
    isMuted: () => false,
    onUpdate,
    onFallback: vi.fn(),
    onEnd: vi.fn(),
  });
  try {
    ready();
    await flush();
    expect(onUpdate).toHaveBeenCalledWith({
      microphoneError: expect.stringContaining(expected),
      muted: true,
    });
    client.sendText("Test");
    expect(JSON.parse(send.mock.calls.at(-1)![0])).toEqual({ type: "text", text: "Test" });
    expect(onUpdate).not.toHaveBeenCalledWith({ microphoneReady: true });
  } finally {
    client.close();
  }
});
