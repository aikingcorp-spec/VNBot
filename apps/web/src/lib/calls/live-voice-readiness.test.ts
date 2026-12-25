import type { VoiceStatus } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { liveVoiceReadiness } from "./live-voice-readiness";

const idle = { isFetching: false, isError: false };
const voice = (patch: Partial<VoiceStatus> = {}) => ({
  ...idle,
  data: {
    configured: true,
    ready: true,
    transcribe: true,
    realtime: true,
    provider: "test",
    voiceId: "voice",
    ...patch,
  } as VoiceStatus,
});
const none = voice({ configured: false, ready: false, realtime: false, provider: null });
const account = (credentialId: string | null) => ({
  ...idle,
  data: { enabled: Boolean(credentialId), credentialId },
});
const read = (
  status: Parameters<typeof liveVoiceReadiness>[0]["status"],
  credentialId: string | null = null,
  withBot = false,
) =>
  liveVoiceReadiness({ callsEnabled: true, withBot, status, account: account(credentialId) }).block;

describe("live control without a bot", () => {
  it("starts on a provider with live calls, whatever the account voice is", () => {
    expect(read(voice())).toBeUndefined();
    expect(read(voice(), "account")).toBeUndefined();
  });

  it.each([
    ["only account voice", none, "account", "accountVoice"],
    [
      "account voice beside a provider without live calls",
      voice({ realtime: false }),
      "account",
      "accountVoice",
    ],
    ["a call model on a sign-in", voice({ realtimeOnly: true }), null, "callModel"],
    ["a key without live calls", voice({ realtime: false }), null, "notLive"],
    ["no voice chosen", voice({ ready: false, voiceId: "" }), null, "noVoice"],
    ["nothing connected", none, null, "noProvider"],
    [
      "a server without live calls",
      voice({ included: "active", realtime: false, realtimeBlock: "setup" }),
      null,
      "serverSetup",
    ],
    [
      "included voice that ran out",
      voice({ included: "active", realtime: false, realtimeBlock: "allowance" }),
      null,
      "allowance",
    ],
  ] as const)("names the cause: %s", (_name, status, credentialId, block) => {
    expect(read(status, credentialId)).toBe(block);
  });

  it("checks before blaming a saved answer, and says when the check failed", () => {
    expect(read({ ...none, isFetching: true })).toBe("checking");
    expect(read({ ...idle, data: undefined })).toBe("checking");
    expect(read({ ...idle, isError: true, data: undefined })).toBe("unreachable");
    expect(read({ ...voice(), isFetching: true })).toBeUndefined();
  });
});

it("uses account voice with a private bot", () => {
  expect(
    liveVoiceReadiness({
      callsEnabled: true,
      withBot: true,
      status: none,
      account: account("account"),
    }),
  ).toEqual({ credentialId: "account", space: false });
});

it("waits for the account before saying calls are off, and points at the Space's own voice", () => {
  const input = { withBot: false, status: voice({ scope: "space", realtime: false }) };
  expect(
    liveVoiceReadiness({ ...input, callsEnabled: undefined, account: account(null) }).block,
  ).toBe("checking");
  expect(liveVoiceReadiness({ ...input, callsEnabled: false, account: account(null) }).block).toBe(
    "callsOff",
  );
  expect(liveVoiceReadiness({ ...input, callsEnabled: true, account: account(null) })).toEqual({
    block: "notLive",
    space: true,
  });
});
