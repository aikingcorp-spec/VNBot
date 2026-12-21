import { on, once } from "node:events";
import { createServer } from "node:http";
import type { LiveVoiceServerMessage } from "@rakazo/contracts/voice-live";
import { buildLiveVoiceWsUrl } from "@rakazo/contracts/voice-live";
import { expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { LiveVoiceBridge } from "./live-voice-bridge.js";

it.each([
  [false, false],
  [true, false],
  [false, true],
])(
  "rechecks the account before acting (account changed = %s, navigation = %s)",
  async (changed, navigate) => {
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
        externalEffect: {
          findMany: async () => [
            { id: "prior-approval", request: { app: "Notes" } },
            { id: "browser", request: { app: "chrome" } },
          ],
        },
        userRealtimeVoicePreference: { findUnique: async () => ({ credentialId }) },
      },
      userDevices: {
        connected: async () => ({ deviceId: "laptop", platform: "win32", name: "Laptop" }),
        pairedSince: async () => new Date(0),
        async *request(_: string, request: { method: string; textOnly?: boolean }) {
          requests.push(request.method);
          if (request.method === "screenCheck" || request.method === "screenSwitch") yield true;
          else if (request.method === "screenObserve")
            yield {
              tree: navigate ? '- [1] TabItem "Pinterest"' : '- [1] Button "Save"',
              navigateByName: navigate,
              canWatchText: navigate && !requests.includes("screenSwitch"),
              treeComplete: true,
              snapshot: "test-snapshot",
            };
          else if (request.method === "screenWatch") {
            expect(request.textOnly).toBe(true);
            yield "Summer garden";
          } else yield { completed: 1 };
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
      if (navigate) {
        client.send(JSON.stringify({ type: "speech_started" }));
        expect(await next()).toMatchObject({ type: "speech_started" });
        client.send(JSON.stringify({ type: "navigation_target", label: "Pinterest" }));
        expect(await next()).toMatchObject({
          type: "screen_context",
          text: expect.stringContaining("Pinterest"),
        });
        expect(await next()).toMatchObject({
          type: "screen_context",
          text: expect.stringContaining("Summer garden"),
        });
        client.send(
          JSON.stringify({
            type: "screen_tool",
            id: "tab",
            args: JSON.stringify({ kind: "click", element: 1, revision: 1 }),
          }),
        );
        expect(await next()).toMatchObject({
          type: "screen_result",
          id: "tab",
          text: JSON.stringify({ completed: 1 }),
        });
        expect(requests).toEqual(["screenCheck", "screenObserve", "screenWatch", "screenAct"]);
        const switchCommand = JSON.stringify({ type: "switch_app", name: "chrome" });
        client.send(switchCommand);
        client.send(JSON.stringify({ type: "speech_started" }));
        expect(await next()).toMatchObject({ type: "speech_started" });
        expect(requests).not.toContain("screenSwitch");
        expect(await next()).toMatchObject({ type: "screen_context" });
        expect(await next()).toMatchObject({
          type: "screen_context",
          text: expect.stringContaining("Summer garden"),
        });
        client.send(switchCommand);
        expect(await next()).toEqual({ type: "highlight", label: "" });
        expect(await next()).toMatchObject({ type: "active_app", name: "chrome", changed: true });
        expect(requests.filter((method) => method === "screenSwitch")).toHaveLength(1);
        return;
      }
      const text = "Em lưu giúp anh tài liệu đang mở nhé";
      client.send(JSON.stringify({ type: "text", text }));
      expect(await next()).toMatchObject({
        type: "screen_context",
        text: expect.stringContaining("Save"),
      });
      expect(await next()).toEqual({ type: "text_accepted", text });
      const point = JSON.stringify({
        type: "screen_tool",
        id: "invoke",
        args: '{"kind":"click","element":1,"revision":1}',
      });
      client.send(point);
      const approval = await next();
      if (approval.type !== "approval" || !approval.action) throw new Error("Missing approval");
      expect(approval.action.control).toBe("Save");
      if (changed) credentialId = "changed";
      client.send(point);
      client.send(JSON.stringify({ type: "decision", id: approval.action.id, allow: true }));
      expect(await next()).toEqual({ type: "approval" });
      if (changed) {
        expect(await next()).toMatchObject({ type: "closed", error: expect.any(String) });
        expect(requests).toEqual(["screenCheck", "screenObserve"]);
      } else {
        expect(await next()).toEqual({
          type: "screen_result",
          id: "invoke",
          text: JSON.stringify({ completed: 1 }),
        });
        expect(requests).toEqual(["screenCheck", "screenObserve", "screenAct"]);
      }
      expect(provider).not.toHaveBeenCalled();
    } finally {
      client.terminate();
      await bridge.close();
      server.close();
    }
  },
);
