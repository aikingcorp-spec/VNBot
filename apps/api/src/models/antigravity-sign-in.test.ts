import type { PrismaClient } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { createAntigravitySignIn } from "./antigravity-sign-in.js";

function fixture() {
  const users = vi.fn(async () => 1);
  const prisma = {
    user: { count: users },
    deploymentSettings: { findUnique: async () => ({ modelCreditsEnabled: false }) },
  } as unknown as PrismaClient;
  const cancel = vi.fn();
  const submit = vi.fn(async () => "done" as const);
  const url =
    "https://accounts.google.com/o/oauth2/auth?redirect_uri=https%3A%2F%2Fantigravity.google%2Fauth";
  const prepare = vi.fn(async () => (open: (url: string) => Promise<unknown>) => ({
    ready: open(url).then(() => "code" as const),
    done: new Promise<"done" | "failed">(() => {}),
    cancel,
    submit,
  }));
  const hostEligible = vi.fn(() => true);
  const run = createAntigravitySignIn({ prisma, hostEligible }, prepare);
  const ctx = {
    actor: {
      userId: "owner",
      spaceId: "sales",
      email: "owner@example.test",
      isDeploymentOwner: false,
    },
    sessionId: "session",
    stillAuthorized: vi.fn(async () => true),
  };
  const start = { action: "start", loginId: crypto.randomUUID() } as const;
  const confirm = { action: "submit", loginId: start.loginId, code: "sample" } as const;
  return { run, users, cancel, submit, prepare, url, hostEligible, ctx, start, confirm };
}
it("binds a single approval to its original account, browser session and Space", async () => {
  const { run, ctx, start, confirm, submit, url, prepare } = fixture();
  expect(await run(ctx, start)).toEqual({ status: "code", url });
  expect(await run(ctx, start)).toEqual({ status: "failed" });
  expect(prepare).toHaveBeenCalledTimes(1);
  for (const other of [
    { ...ctx, sessionId: "different" },
    { ...ctx, actor: { ...ctx.actor, userId: "stranger" } },
    { ...ctx, actor: { ...ctx.actor, spaceId: "marketing" } },
  ]) {
    expect(await run(other, confirm)).toEqual({ status: "failed" });
    expect(await run(other, { ...start, action: "cancel" })).toEqual({ status: "failed" });
  }
  expect(await run(ctx, { ...confirm, loginId: crypto.randomUUID() })).toEqual({
    status: "failed",
  });
  expect(submit).not.toHaveBeenCalled();
  expect(await run(ctx, confirm)).toEqual({ status: "done" });
  expect(await run(ctx, confirm)).toEqual({ status: "failed" });
  expect(submit).toHaveBeenCalledExactlyOnceWith("sample");
});
it("refuses multi-user and ineligible hosts before attempting to download or launch a CLI", async () => {
  const { run, ctx, start, users, hostEligible, prepare } = fixture();
  users.mockResolvedValue(2);
  expect(await run(ctx, start)).toEqual({ status: "failed" });
  users.mockResolvedValue(1);
  hostEligible.mockReturnValue(false);
  expect(await run(ctx, start)).toEqual({ status: "failed" });
  expect(prepare).not.toHaveBeenCalled();
});
it.each(["revoked", "shared", "cancel", "expired"])(
  "does not deliver a code after %s",
  async (mode) => {
    const { run, ctx, start, confirm, users, submit, cancel } = fixture();
    vi.useFakeTimers();
    try {
      expect((await run(ctx, start)).status).toBe("code");
      if (mode === "revoked") ctx.stillAuthorized.mockResolvedValue(false);
      if (mode === "shared") users.mockResolvedValue(2);
      if (mode === "cancel")
        expect((await run(ctx, { ...start, action: "cancel" })).status).toBe("cancelled");
      if (mode === "expired") vi.advanceTimersByTime(300001);
      expect(await run(ctx, confirm)).toEqual({ status: "failed" });
      expect(submit).not.toHaveBeenCalled();
      expect(cancel).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  },
);
