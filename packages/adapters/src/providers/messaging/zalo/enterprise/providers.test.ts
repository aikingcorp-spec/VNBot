// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { deferred } from "@rakazo/core/test-async";
import { expect, it, vi } from "vitest";
import type { API, Zalo } from "zca-js";
import { Bot, fromZalo, pastedToken } from "./bot.js";
import { OfficialAccount } from "./oa.js";
import { Personal } from "./personal.js";
import type { Event, Send } from "./protocol.js";

const input: Send = {
  type: "send",
  chat: "customer",
  group: false,
  text: "Xin chào",
  lastInbound: Date.now(),
};
const account = { way: "bot" as const, token: "1:sample" };
function sink() {
  const events: Event[] = [];
  return {
    events,
    emit: async (e: Event) => {
      events.push(e);
    },
  };
}
it("polls Bot, splits text without breaking a character and uploads photos and files", async () => {
  const { events, emit } = sink();
  const sent: string[] = [];
  const bot = new Bot(account, emit, async (url, init) => {
    const method = String(url).split("/").pop();
    if (method === "getWebhookInfo") return Response.json({ ok: true, result: { url: "" } });
    if (method === "getMe") return Response.json({ ok: true, result: { id: "bot" } });
    if (method === "getUpdates")
      return Response.json({
        ok: true,
        result: {
          message: {
            message_id: "m1",
            chat: { id: "customer" },
            from: { id: "customer" },
            text: "Xin chào",
            photo_url: "https://example.com/photo.jpg",
          },
        },
      });
    if (init?.body instanceof FormData) {
      const key = method === "sendPhoto" ? "photo" : "file";
      expect(init.body.get(key)).toBeInstanceOf(Blob);
      sent.push(key);
    } else sent.push(JSON.parse(String(init?.body)).text);
    return Response.json({ ok: true, result: { message_id: "out" } });
  });
  await bot.start();
  await bot.poll();
  expect(events[1]).toMatchObject({
    type: "inbound",
    message: { event: "m1", text: input.text, files: [{ name: "photo.jpg" }] },
  });
  const line = "a".repeat(1999);
  await bot.send({ ...input, text: `${line}🌻` });
  for (const [name, mimeType] of [
    ["a.jpg", "image/jpeg"],
    ["a.pdf", "application/pdf"],
  ] as const)
    await bot.send({ ...input, text: "", attachment: { name, mimeType, data: "eA==" } });
  expect(sent).toEqual([line, "🌻", "photo", "file"]);
});
it("refuses to start polling when another service receives the bot's messages", async () => {
  const { events, emit } = sink();
  const bot = new Bot(account, emit, async (url) =>
    Response.json({
      ok: true,
      result: String(url).endsWith("/getMe")
        ? { id: "shop" }
        : { url: "https://example.test/hook" },
    }),
  );
  await expect(bot.start()).rejects.toMatchObject({ code: "webhook_in_use" });
  expect(events).toEqual([]);
});
const here = "https://shop.example.com/hook/1";
it("connects a new bot, for which Zalo has no webhook to tell of, and still refuses a bad token", async () => {
  const missing = Response.json({ ok: false, error_code: 404, description: "Not found" });
  const start = (known: boolean, address?: string) => {
    const { events, emit } = sink();
    const bot = new Bot(account, emit, async (url) => {
      const method = String(url).split("/").at(-1)!;
      if (method === "getMe" && known) return Response.json({ ok: true, result: { id: "shop" } });
      if (method === "setWebhook")
        return Response.json({ ok: true, result: { verification: { ok: false } } });
      return missing.clone();
    });
    return { events, started: bot.start(address) };
  };
  for (const address of [undefined, here]) {
    const { events, started } = start(true, address);
    expect(await started).toBe(false);
    expect(events.at(-1)).toEqual({ type: "ready", account: "shop" });
  }
  await expect(start(false).started).rejects.toMatchObject({ code: "invalid_credentials" });
});
function webhookBot(reachable: boolean, saved = {}, set = "") {
  const { events, emit } = sink();
  const calls: string[] = [];
  const bot = new Bot({ ...account, ...saved }, emit, async (url, init) => {
    const method = String(url).split("/").at(-1)!;
    calls.push(method);
    if (method === "getMe") return Response.json({ ok: true, result: { id: "shop" } });
    if (method === "setWebhook") {
      set = JSON.parse(String(init?.body)).url;
      return Response.json({ ok: true, result: { url: set, verification: { ok: reachable } } });
    }
    if (method === "deleteWebhook") set = "";
    return Response.json({ ok: true, result: { url: set } });
  });
  return { bot, events, calls, address: () => set };
}
it("has Zalo hand messages in only where it can reach the address", async () => {
  const reached = webhookBot(true);
  expect(await reached.bot.start(here)).toBe(true);
  expect(reached.events).toMatchObject([
    { type: "credentials-changed", credentials: { address: here, secret: expect.any(String) } },
    { type: "ready", account: "shop" },
  ]);
  await reached.bot.release();
  expect(reached.address()).toBe("");

  const missed = webhookBot(false);
  expect(await missed.bot.start(here)).toBe(false);
  expect(missed.address()).toBe("");
});
it("keeps its own address, follows a new one, and leaves another service's alone", async () => {
  const saved = { address: here, secret: "s" };
  const same = webhookBot(true, saved, here);
  expect(await same.bot.start(here)).toBe(true);
  expect(same.calls).not.toContain("setWebhook");
  const moved = webhookBot(true, saved, here);
  const next = here.replace("shop", "new");
  expect(await moved.bot.start(next)).toBe(true);
  expect(moved.address()).toBe(next);
  const back = webhookBot(true, saved, here);
  expect(await back.bot.start()).toBe(false);
  expect(back.address()).toBe("");
  const other = webhookBot(true, saved, "https://example.test/hook");
  await expect(other.bot.start(here)).rejects.toMatchObject({ code: "webhook_in_use" });
  await other.bot.release();
  expect(other.address()).toBe("https://example.test/hook");
});
it("takes a message only with the word Zalo was given", () => {
  expect(fromZalo("secret", "secret")).toBe(true);
  for (const sent of [null, "", "secreT", "secret2"]) expect(fromZalo(sent, "secret")).toBe(false);
  expect(fromZalo("", undefined)).toBe(false);
});
it.each(["oaid", "oa_id", "id"])(
  "saves the OA account from %s before becoming ready",
  async (field) => {
    const { events, emit } = sink();
    const oa = new OfficialAccount(
      { way: "oa", access: "test", expires: Date.now() + 300000 },
      emit,
      async () => Response.json({ data: { [field]: "shop" } }),
    );
    await oa.start();
    expect(events).toMatchObject([
      { type: "credentials-changed", credentials: { account: "shop" } },
      { type: "ready", account: "shop" },
    ]);
  },
);
it("does not echo a bot token or provider error to the caller", async () => {
  for (const [status, code] of [
    [401, "invalid_credentials"],
    [429, "rate_limited"],
    [424, "unsupported_attachment"],
  ] as const)
    await expect(
      new Bot(
        account,
        async () => {},
        async () => new Response(null, { status }),
      ).start(),
    ).rejects.toMatchObject({ code });
});
it.each([
  // Zalo's list of codes: 401 is a bad token, 403 a fault of its own, 503 maintenance.
  [{ ok: false, error_code: 401 }, 200, "invalid_credentials", "getMe 401"],
  [{ ok: false, error_code: 403 }, 200, "unavailable", "getMe 403"],
  [{ ok: false, error_code: 503 }, 200, "unavailable", "getMe 503"],
  [{ ok: false, error_code: 403 }, 403, "unavailable", "getMe 403"],
  [{ ok: true, result: {} }, 200, "unavailable", "getMe without an id"],
  [{ ok: false, error_code: 408 }, 200, "unavailable", "getMe without an id"],
])("only gives up on a token Zalo refuses: %j", async (body, status, code, detail) => {
  await expect(
    new Bot(
      account,
      async () => {},
      async () => Response.json(body, { status }),
    ).start(),
  ).rejects.toMatchObject({ code, detail });
});
const credentials = {
  way: "oa" as const,
  appId: "12",
  appSecret: "test",
  oaSecret: "test",
  account: "shop",
  refresh: "first",
};
it("checks exact OA bytes and the target account before accepting customer and staff events", async () => {
  const { events, emit } = sink();
  const oa = new OfficialAccount(credentials, emit);
  const timestamp = Date.now();
  for (const self of [false, true]) {
    const body = JSON.stringify(
      {
        app_id: "12",
        timestamp,
        event_name: self ? "oa_send_text" : "user_send_text",
        sender: { id: self ? "shop" : "customer" },
        recipient: { id: self ? "customer" : "shop" },
        message: { msg_id: "x", text: "hello" },
      },
      null,
      2,
    );
    const signature = createHash("sha256").update(`12${body}${timestamp}test`).digest("hex");
    expect(await oa.webhook(Buffer.from(`${body.trim()} `).toString("base64"), signature)).toBe(
      false,
    );
    expect(await oa.webhook(Buffer.from(body).toString("base64"), signature)).toBe(true);
    expect(events.at(-1)).toMatchObject({ message: { self, chat: "customer", text: "hello" } });
  }
  expect(events).toHaveLength(2);
});
it("shares a single-use refresh and waits for durable storage before sending", async () => {
  const saved = deferred<void>();
  const parts: string[] = [];
  let spent = 0;
  const oa = new OfficialAccount(
    { ...credentials, access: "expired", expires: Date.now() + 300000 },
    async (event) => {
      expect(event).toMatchObject({
        type: "credentials-changed",
        credentials: { refresh: "second", access: "new" },
      });
      await saved.promise;
    },
    async (url, init) => {
      if (String(url).endsWith("access_token")) {
        expect(String(init?.body)).toContain("refresh_token=first");
        if (spent++) return Response.json({ error: -1 });
        return Response.json({ access_token: "new", refresh_token: "second" });
      }
      if (new Headers(init?.headers).get("access_token") === "expired")
        return Response.json({ error: -216 });
      parts.push(JSON.parse(String(init?.body)).message.text);
      return Response.json({ error: 0, data: { message_id: "out" } });
    },
  );
  const sent = Promise.all([oa.send(input), oa.send(input)]);
  await vi.waitFor(() => expect(spent).toBe(1));
  expect(parts).toEqual([]);
  saved.resolve();
  await sent;
  expect(parts).toEqual([input.text, input.text]);
  expect(spent).toBe(1);
  for (const [hours, code] of [
    [49, "outside_free_window"],
    [169, "window_closed"],
  ] as const)
    await expect(
      oa.send({ ...input, lastInbound: Date.now() - hours * 3600000 }),
    ).rejects.toMatchObject({ code });
});
it("keeps personal QR and session in memory, listens for self messages and spaces sends", async () => {
  const { events, emit } = sink();
  const sent: string[] = [];
  const listener = Object.assign(new EventEmitter(), {
    start: vi.fn(),
    stop: vi.fn(),
    requestOldMessages: vi.fn(),
  });
  const api: API = {
    listener,
    getOwnId: () => "shop",
    getAllFriends: async () => [],
    getGroupInfo: async () => ({ gridInfoMap: {} }),
    sendMessage: async (text) => {
      if (typeof text !== "string") throw new Error("Unexpected upload");
      sent.push(text);
      return { message: { msgId: 5 }, attachment: [] };
    },
  };
  const client: Zalo = {
    login: async () => api,
    loginQR: async (_, callback) => {
      const actions = { abort: vi.fn() };
      callback({ type: 0, actions, data: { image: "eA==" } });
      callback({ type: 2, actions });
      callback({ type: 4, data: { imei: "test", cookie: [], userAgent: "test" } });
      return api;
    },
  };
  const wait = vi.fn(async () => {});
  const personal = new Personal(emit, wait);
  await personal.start(undefined, client);
  expect(events[0]).toMatchObject({ credentials: { qr: { image: "data:image/png;base64,eA==" } } });
  expect(events[1]).toMatchObject({ credentials: { qr: { state: "scanned" } } });
  expect(events[2]).toMatchObject({ credentials: { session: expect.any(String) } });
  for (const isSelf of [false, true])
    listener.emit("message", {
      threadId: "customer",
      type: 0,
      isSelf,
      data: { uidFrom: "customer", msgId: "m", content: "hello" },
    });
  await personal.send(input);
  await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ message: { self: true } }));
  expect(sent).toEqual([input.text]);
  expect(wait).toHaveBeenCalledWith(1800);
  expect(events.slice(-2)).toMatchObject([
    { message: { self: false, text: "hello" } },
    { message: { self: true } },
  ]);
  personal.stop();
  expect(listener.stop).toHaveBeenCalledOnce();
});

it.each([
  "123456789:AbC_dEf-123456",
  "  123456789:AbC_dEf-123456\u200b ",
  "Tạo bot thành công! Bot Token: 123456789:AbC_dEf-123456 Hãy giữ kín mã này.",
])("finds Zalo's code in what was pasted: %s", (pasted) => {
  expect(pastedToken(pasted)).toBe("123456789:AbC_dEf-123456");
});

it("keeps a saved sign-in when Zalo cannot be reached, and drops one Zalo refuses", async () => {
  const start = (error: unknown) =>
    new Personal(
      async () => {},
      async () => {},
    ).start("{}", { login: async () => Promise.reject(error), loginQR: vi.fn() } as never);
  await expect(start(new TypeError("fetch failed"))).rejects.toMatchObject({
    message: "unavailable",
  });
  await expect(start(new Error("Failed to fetch login info: Bad Gateway"))).rejects.toMatchObject({
    message: "unavailable",
  });
  await expect(start(new Error("Đăng nhập thất bại"))).rejects.toMatchObject({
    message: "login_required",
  });
});

it("hands messages on in the order they came, past a friend list that fails once", async () => {
  const listener = Object.assign(new EventEmitter(), {
    start: vi.fn(),
    stop: vi.fn(),
    requestOldMessages: vi.fn(),
  });
  const friends = vi
    .fn(async () => [{ userId: "friend" }])
    .mockRejectedValueOnce(new Error("busy"));
  const events: { type: string; message?: { text: string } }[] = [];
  const personal = new Personal(
    async (event) => void events.push(event as never),
    async () => {},
    { people: "strangers", groups: false },
  );
  await personal.start("{}", {
    login: async () => ({ listener, getOwnId: () => "shop", getAllFriends: friends }),
    loginQR: vi.fn(),
  } as never);
  for (const content of ["one", "two"])
    listener.emit("message", {
      threadId: "customer",
      type: 0,
      isSelf: false,
      data: { uidFrom: "customer", msgId: content, content },
    });
  await vi.waitFor(() =>
    expect(events.flatMap(({ message }) => message?.text ?? [])).toEqual(["one", "two"]),
  );
  expect(events.some(({ type }) => type === "status")).toBe(false);
});

it("asks for what customers wrote while nobody listened, and leaves older chats alone", async () => {
  const listener = Object.assign(new EventEmitter(), {
    start: vi.fn(),
    stop: vi.fn(),
    requestOldMessages: vi.fn(),
  });
  const { events, emit } = sink();
  const personal = new Personal(emit, async () => {});
  const client = {
    login: async () => ({
      listener,
      getOwnId: () => "shop",
      getAllFriends: async () => [{ userId: "friend" }],
    }),
    loginQR: vi.fn(),
  } as never;
  await personal.start("{}", client, 5_000_000_000_000);
  listener.emit("cipher_key");
  expect(listener.requestOldMessages.mock.calls).toEqual([[0]]);
  const written = (msgId: string, ts: number, uidFrom = "customer") => ({
    threadId: uidFrom,
    type: 0,
    isSelf: false,
    data: { uidFrom, msgId, content: msgId, ts: String(ts) },
  });
  listener.emit("old_messages", [
    written("second", 5_000_000_000_002),
    written("before", 4_999_999_999_999),
    written("private", 5_000_000_000_003, "friend"),
    written("first", 5_000_000_000_001),
  ]);
  const inbound = () => events.filter(({ type }) => type === "inbound");
  await vi.waitFor(() => expect(inbound()).toHaveLength(2));
  expect(inbound()).toMatchObject([
    { message: { event: "first", recovered: true } },
    { message: { event: "second", recovered: true } },
  ]);
});
