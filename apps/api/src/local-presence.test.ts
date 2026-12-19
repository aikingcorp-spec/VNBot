import type { PrismaClient } from "@rakazo/db";
import { afterEach, expect, it, vi } from "vitest";
import { soleSignedInAccount, startLocalPresence } from "./local-presence.js";

afterEach(() => {
  vi.useRealTimers();
});

const intervalMs = 1_000;

it.each([
  { owner: "owner", sessions: ["owner"], expected: "owner" },
  { owner: "owner", sessions: ["guest", "owner"], expected: "owner" },
  { owner: "owner", sessions: ["guest"], expected: null },
  { owner: "owner", sessions: ["owner", "co-member"], expected: "owner" },
  { owner: "owner", sessions: ["member"], expected: null },
  { owner: null, sessions: ["member", "other"], expected: null },
  { owner: null, sessions: ["member"], expected: null },
  { owner: "guest", sessions: ["guest"], expected: null },
])(
  "keeps only the verified machine owner $owner with sessions $sessions",
  async ({ owner, sessions, expected }) => {
    const db = {
      user: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(owner ? { id: owner, members: [{ role: owner }] } : null)
          .mockResolvedValue(null),
      },
      session: {
        findFirst: async ({ where }: { where: { userId: string } }) =>
          sessions.includes(where.userId) ? { id: "session" } : null,
      },
    } as unknown as PrismaClient;
    await expect(soleSignedInAccount(db)).resolves.toBe(expected);
  },
);

it("keeps the verified host signed in when an older account is guest-only", async () => {
  const db = {
    user: {
      findFirst: vi
        .fn()
        .mockResolvedValueOnce({ id: "guest", members: [{ role: "guest" }] })
        .mockResolvedValueOnce({ id: "owner", members: [{ role: "owner" }] }),
    },
    session: {
      findFirst: async ({ where }: { where: { userId: string } }) =>
        where.userId === "owner" ? { id: "session" } : null,
    },
  } as unknown as PrismaClient;
  await expect(soleSignedInAccount(db)).resolves.toBe("owner");
});

it("keeps reporting the account this process already named", async () => {
  vi.useFakeTimers();
  const present = vi.fn(async () => undefined);
  const signedInAccount = vi.fn(async () => null);
  const presence = startLocalPresence({
    intervalMs,
    signedInAccount,
    accountStillSignedIn: async () => true,
    present,
  });
  presence.note("account-1");
  await vi.advanceTimersByTimeAsync(intervalMs);
  expect(present).toHaveBeenCalledWith("account-1");
  expect(signedInAccount).not.toHaveBeenCalled();
  await presence.stop();
  vi.useRealTimers();
});

it("reports the only signed-in account when the window has not named one", async () => {
  vi.useFakeTimers();
  const present = vi.fn(async () => undefined);
  const presence = startLocalPresence({
    intervalMs,
    signedInAccount: async () => "account-1",
    accountStillSignedIn: async () => true,
    present,
  });
  await vi.advanceTimersByTimeAsync(intervalMs);
  expect(present).toHaveBeenCalledWith("account-1");
  await presence.stop();
  vi.useRealTimers();
});

it("does not report without a signed-in owner", async () => {
  vi.useFakeTimers();
  const present = vi.fn(async () => undefined);
  const presence = startLocalPresence({
    intervalMs,
    signedInAccount: async () => null,
    accountStillSignedIn: async () => false,
    present,
  });
  await vi.advanceTimersByTimeAsync(intervalMs);
  expect(present).not.toHaveBeenCalled();
  await presence.stop();
  vi.useRealTimers();
});

it("stops reporting an account after its session is gone", async () => {
  vi.useFakeTimers();
  const present = vi.fn(async () => undefined);
  const onSignedOut = vi.fn();
  const presence = startLocalPresence({
    intervalMs,
    onSignedOut,
    signedInAccount: async () => null,
    accountStillSignedIn: async () => false,
    present,
  });
  presence.note("account-1");
  await vi.advanceTimersByTimeAsync(intervalMs);
  expect(onSignedOut).toHaveBeenCalledOnce();
  expect(present).not.toHaveBeenCalled();
  await presence.stop();
  vi.useRealTimers();
});

it("keeps the next report after one report fails", async () => {
  vi.useFakeTimers();
  const present = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error("down"))
    .mockResolvedValue(undefined);
  const onError = vi.fn();
  const presence = startLocalPresence({
    intervalMs,
    signedInAccount: async () => "account-1",
    accountStillSignedIn: async () => true,
    present,
    onError,
  });
  await vi.advanceTimersByTimeAsync(intervalMs);
  await vi.advanceTimersByTimeAsync(intervalMs);
  expect(onError).toHaveBeenCalledOnce();
  expect(present).toHaveBeenCalledTimes(2);
  await presence.stop();
  vi.useRealTimers();
});

it("does not report after it is stopped", async () => {
  vi.useFakeTimers();
  const present = vi.fn(async () => undefined);
  const presence = startLocalPresence({
    intervalMs,
    signedInAccount: async () => "account-1",
    accountStillSignedIn: async () => true,
    present,
  });
  await presence.stop();
  await vi.advanceTimersByTimeAsync(intervalMs);
  expect(present).not.toHaveBeenCalled();
  vi.useRealTimers();
});
