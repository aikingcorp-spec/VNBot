import { os } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import type * as Adapters from "@rakazo/adapters";
import { CodexRealtimeCallError } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import { configureRealtimeVoice, connectRealtimeVoice } from "./realtime-voice.js";
import type { RouterDeps } from "./router.js";
import { handleRpcError } from "./rpc-errors.js";

const provider = vi.hoisted(() => ({
  create: vi.fn<typeof Adapters.createCodexRealtimeCall>(async () => "v=0\r\nanswer"),
  refresh: vi.fn(),
}));
vi.mock("@rakazo/adapters", async (original) => ({
  ...(await original<typeof Adapters>()),
  createCodexRealtimeCall: provider.create,
  refreshExpiredModelCredential: provider.refresh,
}));

function fixture() {
  const prisma = {
    user: {
      findUniqueOrThrow: vi.fn(async () => ({
        name: "Fixture member",
        timezone: "Asia/Ho_Chi_Minh",
      })),
    },
    thread: { findFirst: vi.fn(async () => null) },
    bot: { findFirst: vi.fn(async () => ({ name: "Assistant", instructions: "" })) },
    userModelCredential: {
      findFirst: vi.fn(async () => ({ id: "owned-connection", secretId: "secret" })),
    },
    secret: { findFirst: vi.fn(async () => ({ id: "secret", ciphertext: "encrypted" })) },
    userRealtimeVoicePreference: {
      findUnique: vi.fn(async () => ({ credentialId: "owned-connection", voiceId: "cove" })),
      upsert: vi.fn(),
      deleteMany: vi.fn(),
    },
  };
  const secrets = {
    load: vi.fn(async () =>
      JSON.stringify({
        kind: "oauth",
        credential: {
          type: "oauth",
          access: "fixture-private-token",
          refresh: "fixture-refresh",
          expires: Date.now() + 3600_000,
          accountId: "fixture-account",
        },
      }),
    ),
  };
  const memory = { read: vi.fn(async () => ({ documents: [] })) };
  const deps = { prisma, secrets, memory } as unknown as RouterDeps;
  const actor: Actor = {
    userId: "owner",
    spaceId: "space",
    email: "fixture@example.test",
    isDeploymentOwner: false,
  };
  return { prisma, secrets, memory, deps, actor };
}

describe("personal native voice", () => {
  it("selects only an owned model connection and stores no new credential", async () => {
    const f = fixture();
    await configureRealtimeVoice(f.deps, f.actor, {
      credentialId: "owned-connection",
      voiceId: "cove",
    });
    expect(f.prisma.userModelCredential.findFirst).toHaveBeenCalledWith({
      where: { id: "owned-connection", userId: "owner", provider: "openai-codex" },
    });
    expect(f.prisma.userRealtimeVoicePreference.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: { userId: "owner", credentialId: "owned-connection", voiceId: "cove" },
      }),
    );
    expect(f.prisma).not.toHaveProperty("userVoiceCredential");
  });
  it("rejects another account's model credential", async () => {
    const f = fixture();
    f.prisma.userModelCredential.findFirst.mockResolvedValueOnce(null as never);
    await expect(
      configureRealtimeVoice(f.deps, f.actor, { credentialId: "someone-else", voiceId: "cove" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(f.prisma.userRealtimeVoicePreference.upsert).not.toHaveBeenCalled();
  });
  it("sends the token only to the adapter and returns only the SDP answer", async () => {
    const f = fixture();
    const result = await connectRealtimeVoice(
      f.deps,
      f.actor,
      { botId: "owned-bot", offer: "v=0\r\noffer" },
      new AbortController().signal,
    );
    expect(result).toEqual({ answer: "v=0\r\nanswer" });
    expect(JSON.stringify(result)).not.toContain("fixture-private-token");
    expect(provider.create).toHaveBeenCalledWith(
      expect.objectContaining({
        accessToken: "fixture-private-token",
        accountId: "fixture-account",
      }),
    );
    const request = provider.create.mock.calls.at(-1)?.[0];
    expect(request?.context).toContain('"name":"Fixture member"');
    expect(request?.context).not.toContain("fixture-private-token");
    expect(request?.context).not.toContain("fixture@example.test");
  });
  it("rejects a foreign bot before refreshing or opening provider media", async () => {
    const f = fixture();
    f.prisma.bot.findFirst.mockResolvedValueOnce(null as never);
    provider.create.mockClear();
    provider.refresh.mockClear();
    await expect(
      connectRealtimeVoice(
        f.deps,
        f.actor,
        { botId: "foreign", offer: "v=0" },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(provider.refresh).not.toHaveBeenCalled();
    expect(provider.create).not.toHaveBeenCalled();
    expect(f.memory.read).not.toHaveBeenCalled();
    expect(f.prisma.user.findUniqueOrThrow).not.toHaveBeenCalled();
  });
  it("refuses a reconnect-required sign-in without another secret or a call", async () => {
    const f = fixture();
    provider.create.mockClear();
    provider.refresh.mockClear();
    f.secrets.load.mockResolvedValueOnce(
      JSON.stringify({ kind: "oauth", reconnectRequired: true }),
    );
    const signal = new AbortController().signal;
    await expect(
      connectRealtimeVoice(f.deps, f.actor, { botId: "owned-bot", offer: "v=0" }, signal),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(provider.refresh).toHaveBeenCalledWith(
      f.prisma,
      f.secrets,
      f.actor,
      "secret",
      "openai-codex",
      { signal },
    );
    expect(f.secrets.load).toHaveBeenCalledTimes(1);
    expect(f.secrets.load).toHaveBeenCalledWith("encrypted", "secret");
    expect(provider.create).not.toHaveBeenCalled();
  });
  it("does not borrow another plan when the selected account is missing", async () => {
    const f = fixture();
    const findOwner = vi.fn();
    Object.assign(f.prisma, { spaceMember: { findFirst: findOwner } });
    f.prisma.userModelCredential.findFirst.mockResolvedValueOnce(null as never);
    await expect(
      connectRealtimeVoice(
        f.deps,
        f.actor,
        { botId: "owned-bot", offer: "v=0" },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(findOwner).not.toHaveBeenCalled();
    expect(f.secrets.load).not.toHaveBeenCalled();
  });
  it("never starts a call on another account than the one the caller chose", async () => {
    const f = fixture();
    provider.create.mockClear();
    const signal = new AbortController().signal;
    const call = { botId: "owned-bot", offer: "v=0" };
    await connectRealtimeVoice(
      f.deps,
      f.actor,
      { ...call, credentialId: "owned-connection" },
      signal,
    );
    expect(provider.create).toHaveBeenCalledOnce();
    await expect(
      connectRealtimeVoice(f.deps, f.actor, { ...call, credentialId: "earlier-choice" }, signal),
    ).rejects.toMatchObject({ code: "FORBIDDEN", reason: "VOICE_SETTINGS_CHANGED" });
    // Turned off meanwhile: the Space Owner's plan must not answer instead, for older apps too.
    const findOwner = vi.fn(async () => ({ userId: "boss" }));
    Object.assign(f.prisma, { spaceMember: { findFirst: findOwner } });
    f.prisma.userRealtimeVoicePreference.findUnique.mockResolvedValueOnce(null as never);
    await expect(connectRealtimeVoice(f.deps, f.actor, call, signal)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(findOwner).not.toHaveBeenCalled();
    f.prisma.userRealtimeVoicePreference.findUnique.mockResolvedValueOnce(null as never);
    await expect(
      connectRealtimeVoice(f.deps, f.actor, { ...call, credentialId: "owned-connection" }, signal),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(provider.create).toHaveBeenCalledOnce();
  });
  it("does not replace a failed refresh with another secret", async () => {
    const f = fixture();
    provider.create.mockClear();
    provider.refresh.mockRejectedValueOnce(new Error("refresh failed"));
    await expect(
      connectRealtimeVoice(
        f.deps,
        f.actor,
        { botId: "owned-bot", offer: "v=0" },
        new AbortController().signal,
      ),
    ).rejects.toThrow("refresh failed");
    expect(f.secrets.load).not.toHaveBeenCalled();
    expect(provider.create).not.toHaveBeenCalled();
  });
});

it.each([
  ["usage_limit", "TOO_MANY_REQUESTS", "VOICE_TIME_EXHAUSTED"],
  ["rate_limit", "TOO_MANY_REQUESTS", "VOICE_RATE_LIMITED"],
  ["authorization", "FORBIDDEN", "VOICE_SIGN_IN_REQUIRED"],
  ["unavailable", "SERVICE_UNAVAILABLE", "VOICE_UNAVAILABLE"],
] as const)(
  "preserves the safe %s failure across the RPC boundary",
  async (reason, code, expectedReason) => {
    const f = fixture();
    provider.create.mockRejectedValueOnce(
      new CodexRealtimeCallError(reason, "Safe account guidance"),
    );
    await expect(
      connectRealtimeVoice(
        f.deps,
        f.actor,
        { botId: "owned-bot", offer: "v=0" },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code, reason: expectedReason, message: "Safe account guidance" });
  },
);

it("serializes usage-limit guidance instead of an internal server error", async () => {
  const f = fixture();
  provider.create.mockRejectedValueOnce(
    new CodexRealtimeCallError("usage_limit", "Safe voice limit guidance"),
  );
  const rpc = new RPCHandler({
    connect: os.handler(() =>
      connectRealtimeVoice(
        f.deps,
        f.actor,
        { botId: "owned-bot", offer: "v=0" },
        new AbortController().signal,
      ).catch((error) => handleRpcError(error, ["voice", "realtime", "connect"])),
    ),
  });
  const result = await rpc.handle(
    new Request("http://localhost/rpc/connect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ json: {} }),
    }),
    { prefix: "/rpc", context: {} },
  );
  expect(result.matched).toBe(true);
  expect(result.response?.status).toBe(429);
  const body = await result.response!.json();
  expect(body.json).toMatchObject({
    code: "TOO_MANY_REQUESTS",
    data: { kind: "VOICE_TIME_EXHAUSTED" },
    message: "Safe voice limit guidance",
  });
});

it("pins Point and Ask voice to a personal connection and private bot without loading chat memory", async () => {
  const f = fixture();
  const bot = {
    name: "Assistant",
    instructions: "",
    userId: f.actor.userId,
    conversationMode: "private",
  };
  const input = { botId: "bot", offer: "v=0\r\noffer", pointCredentialId: "owned-connection" };
  const connect = () => connectRealtimeVoice(f.deps, f.actor, input, new AbortController().signal);
  provider.create.mockClear();
  f.prisma.bot.findFirst.mockResolvedValueOnce({
    ...bot,
    conversationMode: "shared",
  } as typeof bot);
  await expect(connect()).rejects.toMatchObject({ code: "FORBIDDEN" });
  f.prisma.bot.findFirst.mockResolvedValue(bot);
  input.pointCredentialId = "changed";
  await expect(connect()).rejects.toMatchObject({
    code: "FORBIDDEN",
    reason: "VOICE_SETTINGS_CHANGED",
  });
  expect(provider.create).not.toHaveBeenCalled();
  input.pointCredentialId = "owned-connection";
  await connect();
  expect(provider.create.mock.calls[0]?.[0]).toMatchObject({
    voice: "cove",
    instructions: expect.stringContaining('"name":"screen"'),
    context: undefined,
  });
  expect(f.memory.read).not.toHaveBeenCalled();
});

it("controls the computer on the caller's own ChatGPT account without a bot", async () => {
  const f = fixture();
  const signal = new AbortController().signal;
  provider.create.mockClear();
  await connectRealtimeVoice(
    f.deps,
    f.actor,
    { offer: "v=0\r\noffer", pointCredentialId: "owned-connection" },
    signal,
  );
  const request = provider.create.mock.calls[0]?.[0];
  // The tool that opens and switches apps is only there when no app was picked first.
  expect(request?.instructions).toContain('"switch"');
  expect(request?.context).toBeUndefined();
  expect(f.prisma.bot.findFirst).not.toHaveBeenCalled();
  provider.create.mockClear();
  for (const input of [{ offer: "v=0" }, { offer: "v=0", pointCredentialId: "changed" }])
    await expect(connectRealtimeVoice(f.deps, f.actor, input, signal)).rejects.toBeDefined();
  expect(provider.create).not.toHaveBeenCalled();
});
