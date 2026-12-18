import { assertPersonalCliAvailable } from "@rakazo/adapters";
import { ANTIGRAVITY_CLI_PROVIDER_ID } from "@rakazo/adapters/antigravity-provider-id";
import { prepareAntigravityLogin } from "@rakazo/adapters/antigravity-setup";
import type { Actor } from "@rakazo/contracts";
import { MESSAGING_EMAIL_SUFFIX } from "@rakazo/core";

type Identity = {
  actor: Actor;
  sessionId: string;
  signal?: AbortSignal;
  stillAuthorized?: () => Promise<boolean>;
};
type Action =
  | { action: "start"; loginId: string }
  | { action: "cancel"; loginId: string }
  | { action: "submit"; loginId: string; code: string };
type Result = { status: "code"; url: string } | { status: "cancelled" | "failed" | "done" };
type Login = ReturnType<Awaited<ReturnType<typeof prepareAntigravityLogin>>>;
type Attempt = {
  owner: string;
  loginId: string;
  controller: AbortController;
  login?: Login;
  submitting: boolean;
};
const failed = { status: "failed" } as const;

/** One native profile per personal server. Never send the CLI output or credentials to the client. */
export function createAntigravitySignIn(
  deps: Parameters<typeof assertPersonalCliAvailable>[1],
  prepare = prepareAntigravityLogin,
) {
  let active: Attempt | undefined;
  const expire = (item: Attempt) => {
    if (active !== item) return;
    active = undefined;
    item.controller.abort();
    item.login?.cancel();
  };
  return async (ctx: Identity, input: Action): Promise<Result> => {
    const { actor, sessionId } = ctx;
    if (!sessionId || actor.email.toLowerCase().endsWith(MESSAGING_EMAIL_SUFFIX)) return failed;
    const owner = JSON.stringify([actor.userId, actor.spaceId, sessionId]);
    const eligible = async () => {
      await assertPersonalCliAvailable(ANTIGRAVITY_CLI_PROVIDER_ID, deps);
      if (ctx.signal?.aborted || !(await ctx.stillAuthorized?.()))
        throw new Error("Sign-in unavailable");
    };
    if (input.action !== "start") {
      const item = active;
      if (!item || item.owner !== owner || item.loginId !== input.loginId) return failed;
      if (input.action === "cancel") {
        expire(item);
        return { status: "cancelled" };
      }
      if (!item.login || item.submitting) return failed;
      item.submitting = true;
      try {
        await eligible();
        if (active !== item) return failed;
        return { status: await item.login.submit(input.code) };
      } catch {
        return failed;
      } finally {
        expire(item);
      }
    }
    if (active) return failed;
    const item: Attempt = {
      owner,
      loginId: input.loginId,
      controller: new AbortController(),
      submitting: false,
    };
    active = item;
    const abort = () => expire(item);
    const timer = setTimeout(abort, 300000);
    timer.unref();
    item.controller.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    ctx.signal?.addEventListener("abort", abort, { once: true });
    try {
      await eligible();
      const launch = await prepare(item.controller.signal);
      await eligible();
      if (active !== item) return failed;
      let url = "";
      const login = launch(async (link) => {
        url = link;
      });
      item.login = login;
      void login.done.then(() => {
        if (active === item) {
          active = undefined;
          clearTimeout(timer);
        }
      });
      const status = await login.ready;
      if (status !== "code") return { status };
      if (active !== item || !url) {
        abort();
        return failed;
      }
      return { status, url };
    } catch {
      abort();
      return failed;
    } finally {
      ctx.signal?.removeEventListener("abort", abort);
    }
  };
}
