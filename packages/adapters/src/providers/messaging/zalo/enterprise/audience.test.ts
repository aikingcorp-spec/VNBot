// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { EventEmitter } from "node:events";
import { flush } from "@rakazo/core/test-async";
import { expect, it, vi } from "vitest";
import type { API } from "zca-js";
import { botMessage } from "./bot.js";
import { Personal } from "./personal.js";
import type { Event } from "./protocol.js";

it("reads a shared link as words and a short clip as a file", async () => {
  const listener = Object.assign(new EventEmitter(), {
    start: vi.fn(),
    stop: vi.fn(),
    requestOldMessages: vi.fn(),
  });
  const got: { text: string; files?: { name: string; mimeType: string }[] }[] = [];
  const personal = new Personal(
    async (event) => {
      if (event.type === "inbound") got.push(event.message);
    },
    async () => {},
    { people: "everyone", groups: false },
  );
  await personal.start("{}", {
    login: async () => ({
      listener,
      getOwnId: () => "shop",
      getAllFriends: async () => [],
      getGroupInfo: async () => ({ gridInfoMap: {} }),
      sendMessage: vi.fn(),
    }),
    loginQR: vi.fn(),
  });
  const href = "https://example.test/a";
  for (const [msgId, msgType, content] of [
    ["1", "chat.recommended", { title: "Bài hay", href }],
    ["2", "chat.video.msg", { title: "", href }],
    ["3", "chat.photo", { title: "Mẫu này nha", href }],
  ] as const)
    listener.emit("message", {
      threadId: "customer",
      type: 0,
      isSelf: false,
      data: { msgId, uidFrom: "customer", msgType, content },
    });
  await vi.waitFor(() => expect(got).toHaveLength(3));
  expect(got).toMatchObject([
    { text: href, files: [] },
    { text: "", files: [{ name: "video.mp4", mimeType: "video/mp4" }] },
    { text: "Mẫu này nha", files: [{ name: "photo.jpg", mimeType: "image/jpeg" }] },
  ]);
});

it("checks friendship and explicit account mentions before reading any personal content", async () => {
  const friends = vi.fn(async () => [{ userId: "friend" }]);
  const read = vi.fn(() => "hello");
  const accepted: string[] = [];
  const emit = async (event: Event) => {
    if (event.type !== "inbound") return;
    accepted.push(event.message.event);
    expect(event.message.groupName).toBe(event.message.group ? "Nhóm sỉ" : undefined);
  };
  const connect = async (audience?: { people: "everyone" | "strangers"; groups: boolean }) => {
    const listener = Object.assign(new EventEmitter(), {
      start: vi.fn(),
      stop: vi.fn(),
      requestOldMessages: vi.fn(),
    });
    const api: API = {
      listener,
      getOwnId: () => "shop",
      getAllFriends: friends,
      getGroupInfo: async (id) => ({ gridInfoMap: { [id]: { name: "Nhóm sỉ" } } }),
      sendMessage: vi.fn(),
    };
    const personal = new Personal(emit, async () => {}, audience);
    await personal.start("{}", {
      login: async () => api,
      loginQR: vi.fn(),
    });
    if (!audience) {
      await expect(
        personal.send({ type: "send", chat: "friend", group: false, text: "hello" }),
      ).rejects.toMatchObject({ code: "unavailable" });
      await expect(
        personal.send({ type: "send", chat: "group", group: true, text: "hello" }),
      ).rejects.toMatchObject({ code: "unavailable" });
      expect(api.sendMessage).not.toHaveBeenCalled();
    }
    return (msgId: string, uidFrom: string, mention?: string, isBot = false) =>
      listener.emit("message", {
        threadId: mention === undefined ? uidFrom : "group",
        type: mention === undefined ? 0 : 1,
        isSelf: false,
        data: {
          msgId,
          uidFrom,
          isBot,
          mentions: [{ uid: mention }],
          get content() {
            return read();
          },
        },
      });
  };
  const receive = await connect();
  receive("family", "friend");
  receive("group-off", "customer", "shop");
  receive("automation", "customer", undefined, true);
  await flush();
  for (let attempt = 0; attempt < 3; attempt += 1)
    friends.mockRejectedValueOnce(new Error("offline"));
  receive("unknown", "customer");
  await flush();
  expect(read).not.toHaveBeenCalled();
  receive("direct", "customer");
  await flush();
  const group = await connect({ people: "strangers", groups: true });
  group("wrong", "customer", "another");
  group("friend-mention", "friend", "shop");
  group("mention", "customer", "shop");
  await flush();
  const everyone = await connect({ people: "everyone", groups: false });
  everyone("opted-in", "friend");
  everyone("group-still-off", "customer", "shop");
  await flush();
  expect(accepted).toEqual(["direct", "mention", "opted-in"]);
});

it("keeps standalone voice and link events, flags unsupported content and skips bots", () => {
  const parse = (type: string, data: Record<string, unknown>) =>
    botMessage({
      event_name: `message.${type}.received`,
      message: { message_id: "m", chat: { id: "chat" }, from: { id: "sender" }, ...data },
    });
  const url = "https://example.test/note";
  expect(parse("voice", { voice_url: url })).toMatchObject({
    files: [{ url, mimeType: "audio/mp4" }],
  });
  expect(parse("link", { link_url: url, caption: "" })?.text).toBe(url);
  expect(parse("unsupported", {})).toMatchObject({ unsupported: true, text: expect.any(String) });
  expect(parse("text", { text: "hello", from: { id: "peer", is_bot: true } })).toBeUndefined();
});

it("does not read excluded content to sort personal catch-up events", async () => {
  const listener = Object.assign(new EventEmitter(), {
    start: vi.fn(),
    stop: vi.fn(),
    requestOldMessages: vi.fn(),
  });
  const api: API = {
    listener,
    getOwnId: () => "shop",
    getAllFriends: async () => [{ userId: "friend" }],
    getGroupInfo: vi.fn(),
    sendMessage: vi.fn(),
  };
  const delivered: string[] = [];
  const personal = new Personal(
    async (event) => {
      if (event.type === "inbound") delivered.push(event.message.event);
    },
    async () => {},
  );
  const now = Date.now();
  await personal.start("{}", { login: async () => api, loginQR: vi.fn() }, now - 60000);
  const read = vi.fn(() => "private");
  listener.emit("cipher_key");
  listener.emit("old_messages", [
    {
      threadId: "friend",
      type: 0,
      isSelf: false,
      data: {
        uidFrom: "friend",
        msgId: "friend",
        ts: String(now - 2000),
        get content() {
          return read();
        },
      },
    },
    {
      threadId: "buyer",
      type: 0,
      isSelf: false,
      data: {
        uidFrom: "buyer",
        msgId: "buyer",
        ts: String(now - 1000),
        content: "hello",
      },
    },
  ]);
  await vi.waitFor(() => expect(delivered).toEqual(["buyer"]));
  expect(read).not.toHaveBeenCalled();
});

it("lets go of a message once it is handed on", async () => {
  const listener = Object.assign(new EventEmitter(), {
    start: vi.fn(),
    stop: vi.fn(),
    requestOldMessages: vi.fn(),
  });
  let delivered = 0;
  const personal = new Personal(
    async (event) => {
      if (event.type === "inbound") delivered++;
    },
    undefined,
    { people: "everyone", groups: false },
  );
  await personal.start("{}", {
    login: async () => ({
      listener,
      getOwnId: () => "shop",
      getAllFriends: async () => [],
      getGroupInfo: async () => ({ gridInfoMap: {} }),
      sendMessage: vi.fn(),
    }),
    loginQR: vi.fn(),
  });
  for (const msgId of ["first", "second"])
    listener.emit("message", {
      type: 0,
      threadId: "buyer",
      isSelf: false,
      data: { uidFrom: "buyer", msgId, content: "hello" },
    });
  await vi.waitFor(() => expect(delivered).toBe(2));
  // What the queue resolves to is reachable from every later message.
  expect(await Reflect.get(personal, "order")).toBeUndefined();
});
