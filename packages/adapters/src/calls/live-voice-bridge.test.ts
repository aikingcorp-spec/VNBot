import { on, once } from "node:events";
import { createServer } from "node:http";
import type { LiveVoiceServerMessage } from "@rakazo/contracts/voice-live";
import { buildLiveVoiceWsUrl } from "@rakazo/contracts/voice-live";
import { expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import type { ScreenWork } from "./live-screen-work.js";
import { LiveVoiceBridge } from "./live-voice-bridge.js";

it.each([false, true])(
  "checks the account again before dispatching an approved action (account changed = %s)",
  async (changed) => {
    let credentialId = "own";
    const provider = vi.fn();
    const requests: string[] = [];
    const deps = {
      prisma: {
        user: { findUnique: async () => ({ timezone: "UTC" }) },
        message: { findUnique: async () => null },
        bot: { findFirst: async () => ({ id: "bot", name: "Bot", instructions: "" }) },
        spaceMember: { findUnique: async () => ({ role: "member" }) },
        spaceSettingOverride: { findUnique: async () => null },
        actionApprovalRule: { findMany: async () => [] },
        userActionApprovalRule: { findMany: async () => [] },
        userRealtimeVoicePreference: { findUnique: async () => ({ credentialId }) },
      },
      userDevices: {
        connected: async () => ({ deviceId: "laptop", platform: "win32", name: "Laptop" }),
        pairedSince: async () => new Date(0),
        async *request(_: string, request: { method: string }) {
          requests.push(request.method);
          if (request.method === "screenCheck") yield true;
          else if (request.method === "screenObserve")
            yield { tree: '- [1] Button "Save"', treeComplete: true, snapshot: "test-snapshot" };
          else yield { completed: 1 };
        },
      },
      realtime: { subscribe: async () => async () => {} },
      authenticate: async () => ({
        userId: "owner",
        spaceId: "space",
        email: "example@example.test",
        isDeploymentOwner: false,
      }),
      trustedOrigin: () => true,
      resolveBotThread: async () => ({ threadId: "thread", botId: "bot" }),
      openRealtime: provider,
      controlScreen: async (_actor: unknown, _credentialId: string, work: ScreenWork) =>
        work.tool({ kind: "click", element: 1, revision: 1 }),
    };
    const bridge = new LiveVoiceBridge(
      deps as unknown as ConstructorParameters<typeof LiveVoiceBridge>[0],
    );
    const server = createServer();
    server.on("upgrade", bridge.handleUpgrade);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test port");
    const client = new WebSocket(
      buildLiveVoiceWsUrl({
        baseUrl: `http://127.0.0.1:${address.port}`,
        botId: "bot",
        callId: "call",
        screen: true,
        accountControl: true,
      }),
    );
    const events = on(client, "message", { close: ["close"] });
    const next = async (): Promise<LiveVoiceServerMessage> => {
      const event = await events.next();
      if (event.done || !Buffer.isBuffer(event.value[0]))
        throw new Error("Missing control message");
      return JSON.parse(event.value[0].toString());
    };
    try {
      expect(await next()).toEqual({ type: "select_screen" });
      client.send(
        JSON.stringify({
          type: "screen",
          credentialId,
          target: { app: "Notes", deviceId: "laptop", liveGrant: "grant" },
        }),
      );
      expect(await next()).toMatchObject({
        type: "ready",
        provider: "account-control",
        screen: true,
      });
      expect(provider).not.toHaveBeenCalled();
      const text = "Em lưu giúp anh tài liệu đang mở nhé";
      client.send(JSON.stringify({ type: "text", text }));
      expect(await next()).toEqual({ type: "text_accepted", text });
      expect(await next()).toEqual({ type: "speech_started" });
      expect(await next()).toEqual({ type: "phase", phase: "thinking" });
      const approval = await next();
      if (approval.type !== "approval" || !approval.action) throw new Error("Missing approval");
      expect(approval.action.control).toBe("Save");
      if (changed) credentialId = "changed";
      client.send(JSON.stringify({ type: "decision", id: approval.action.id, allow: true }));
      expect(await next()).toEqual({ type: "approval" });
      if (changed) {
        expect(await next()).toMatchObject({ type: "closed", error: expect.any(String) });
        expect(requests).toEqual(["screenCheck", "screenObserve"]);
      } else {
        const result = { text: JSON.stringify({ completed: 1 }) };
        expect(await next()).toEqual({ type: "phase", phase: "listening" });
        expect(await next()).toEqual({ type: "transcript", speaker: "bot", ...result });
        expect(await next()).toEqual({ type: "screen_result", ...result, speak: true });
        expect(requests).toEqual(["screenCheck", "screenObserve", "screenAct"]);
        await bridge.close();
        expect(await next()).toMatchObject({ type: "closed", code: "VOICE_RESTARTING" });
      }
      expect(provider).not.toHaveBeenCalled();
    } finally {
      client.terminate();
      await bridge.close();
      server.close();
    }
  },
);
