import type { AppTriggerRuntimeEnv } from "@rakazo/adapters";
import {
  AppTriggerService,
  configuredAppTriggerRegistry,
  deliverAppTrigger,
} from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { ClientError, matchUiLocale, translateServerCopy } from "@rakazo/core";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import { runAsTenant, SpaceDeletionInProgressError } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { clientErrorStatus } from "../client-error-status.js";
import { readBoundedBody } from "../http/http-body.js";
import type { WebhookDeps } from "../webhooks/webhook-inbound.js";
import { WEBHOOK_MAX_BODY_BYTES } from "../webhooks/webhook-inbound.js";

type AppTriggerWebhookDeps = Pick<WebhookDeps, "prisma" | "events" | "jobs"> & {
  appTriggers: AppTriggerService;
  authenticate?: (request: Request) => Promise<Actor | null>;
};

const ReviewedSchema = z.object({ until: z.coerce.date() });

// Browser callbacks render plain text outside the app’s translation provider.
const callbackCatalogs = {
  vi: {
    "Sign in to VNBot in this browser, then connect the account again.":
      "Hãy đăng nhập vào VNBot trong trình duyệt này rồi kết nối lại tài khoản.",
    "This space is paused": "Không gian này đang tạm dừng.",
    'Trigger provider "{provider}" is not available.': "Hiện không thể kết nối với “{provider}”.",
    "Connection declined. Return to the routine and choose Connect to try again.":
      "Bạn chưa cho phép kết nối. Quay lại quy trình và chọn Kết nối để thử lại.",
    "Invalid trigger authorization.": "Yêu cầu kết nối không hợp lệ. Hãy kết nối lại tài khoản.",
    "Invalid or expired authorization state.":
      "Liên kết đăng nhập đã hết hạn. Hãy kết nối lại tài khoản.",
    "This trigger account is being updated. Try again.":
      "Tài khoản này đang được cập nhật. Hãy thử lại.",
    "You no longer have access to this Space.": "Bạn không còn quyền truy cập không gian này.",
    "Could not verify GitHub authorization code.":
      "Không xác minh được mã đăng nhập GitHub. Hãy kết nối lại tài khoản.",
    "GitHub authorization code is invalid or expired.":
      "Mã đăng nhập GitHub không hợp lệ hoặc đã hết hạn. Hãy kết nối lại tài khoản.",
    "Invalid GitHub App installation id.": "Mã cài đặt ứng dụng GitHub không hợp lệ.",
    "Could not verify GitHub App installation access.":
      "Không xác minh được quyền truy cập ứng dụng GitHub.",
    "Your GitHub account does not have access to that GitHub App installation.":
      "Tài khoản GitHub của bạn không có quyền truy cập ứng dụng GitHub đã cài đặt này.",
  },
};

const OAuthCompleteBodySchema = z.object({
  state: z.string().trim().min(1).max(512),
  code: z.string().trim().min(1).max(8192),
  installationId: z.string().trim().min(1).max(64).optional(),
});

export function createAppTriggerService(
  prisma: PrismaClient,
  env: AppTriggerRuntimeEnv & { webOrigin: string },
  events: Pick<ThreadEvents, "publishSpaceChange">,
): AppTriggerService {
  const apiOrigin = process.env.API_URL?.trim() || env.webOrigin;
  const registry = configuredAppTriggerRegistry(
    {
      ...process.env,
      API_URL: apiOrigin,
    },
    env,
  );
  return new AppTriggerService(prisma, registry, {
    encryptionKey: env.encryptionKey,
    apiOrigin,
    events,
  });
}

export function mountAppTriggerWebhookRoutes(app: Hono, deps: AppTriggerWebhookDeps) {
  app.post("/api/v1/triggers/webhook/:provider", async (c) => {
    const provider = c.req.param("provider")?.trim();
    if (!provider) return c.json({ error: "Not found" }, 404);
    const body = await readBoundedBody(c.req.raw, WEBHOOK_MAX_BODY_BYTES);
    if (body === null) return c.json({ error: "Payload too large" }, 413);

    try {
      const outcome = await deps.appTriggers.handleWebhook(
        provider,
        body,
        c.req.raw.headers,
        (event) => deliverAppTrigger(deps, event),
        { jobs: deps.jobs },
      );

      if (outcome === "not_found") return c.json({ error: "Not found" }, 404);
      if (outcome === "unauthorized") return c.json({ error: "Unauthorized" }, 401);
      return c.json({ ok: true });
    } catch (error) {
      if (error instanceof SpaceDeletionInProgressError) {
        return c.json({ error: "Space deletion in progress" }, 409);
      }
      throw error;
    }
  });

  const { authenticate } = deps;
  if (!authenticate) return;

  app.get("/api/v1/triggers/providers", async (c) => {
    const actor = await authenticate(c.req.raw);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    return c.json({ providers: deps.appTriggers.listProviders() });
  });

  app.get("/api/v1/triggers/types", async (c) => {
    const actor = await authenticate(c.req.raw);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    const provider = c.req.query("provider")?.trim() || undefined;
    const appSlug = c.req.query("app")?.trim().toLowerCase() || undefined;
    const event = c.req.query("event")?.trim() || undefined;
    const triggers = await deps.appTriggers.discoverTriggers(actor, {
      provider,
      app: appSlug,
      event,
    });
    return c.json({ triggers });
  });

  app.get("/api/v1/triggers/accounts", async (c) => {
    const actor = await authenticate(c.req.raw);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    let incomplete = false;
    const accounts = await runAsTenant(actor, () =>
      deps.appTriggers.listAccounts(actor, () => {
        incomplete = true;
      }),
    );
    return c.json({ accounts, incomplete });
  });

  app.post("/api/v1/triggers/oauth/:provider/begin", async (c) => {
    c.header("Cache-Control", "no-store");
    const actor = await authenticate(c.req.raw);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    const provider = c.req.param("provider")?.trim();
    if (!provider) return c.json({ error: "Not found" }, 404);
    try {
      const result = await runAsTenant(actor, () =>
        deps.appTriggers.beginOAuth(actor, {
          provider,
          redirectUri: deps.appTriggers.oauthCallbackUrl(provider),
        }),
      );
      return c.json(result);
    } catch (error) {
      if (error instanceof ClientError) {
        return c.json({ error: error.message }, clientErrorStatus(error.kind));
      }
      throw error;
    }
  });

  app.get("/api/v1/triggers/oauth/:provider/callback", async (c) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    const actor = await authenticate(c.req.raw);
    async function callbackText(message: string) {
      const locale = actor
        ? (
            await deps.prisma.user.findUnique({
              where: { id: actor.userId },
              select: { locale: true },
            })
          )?.locale
        : matchUiLocale(c.req.header("Accept-Language")?.split(/[,;]/)[0] ?? "vi", ["vi", "en"]);
      const unavailable = /^Trigger provider "(.+)" is not available\.$/u.exec(message);
      if (unavailable?.[1]) {
        return translateServerCopy(
          locale,
          callbackCatalogs,
          'Trigger provider "{provider}" is not available.',
          { provider: unavailable[1] },
        );
      }
      return translateServerCopy(locale, callbackCatalogs, message);
    }
    if (!actor) {
      return c.text(
        await callbackText("Sign in to VNBot in this browser, then connect the account again."),
        401,
      );
    }
    const provider = c.req.param("provider")?.trim();
    const { state, code, installation_id: installationId, error } = c.req.query();
    if (
      !provider ||
      !state ||
      state.length > 512 ||
      (code && code.length > 8192) ||
      (installationId && installationId.length > 64)
    ) {
      return c.text(await callbackText("Invalid trigger authorization."), 400);
    }
    if (error || !code) {
      const message = await callbackText(
        "Connection declined. Return to the routine and choose Connect to try again.",
      );
      return c.html(
        `<!doctype html><html><head><meta charset="utf-8"></head><body>${message}<script>if(window.opener){window.opener.postMessage({type:"rakazo:app-trigger-denied"},window.location.origin);window.close();}</script></body></html>`,
      );
    }
    try {
      await deps.appTriggers.completeOAuthFromBrowser(actor.userId, {
        provider,
        state,
        code,
        redirectUri: deps.appTriggers.oauthCallbackUrl(provider),
        ...(installationId ? { installationId } : {}),
      });
      return c.html(
        `<!doctype html><html><body><script>if(window.opener){window.opener.postMessage({type:"rakazo:app-trigger-connected"},window.location.origin);window.close();}else{window.location.replace("/app?triggerConnected=1");}</script></body></html>`,
      );
    } catch (cause) {
      if (cause instanceof ClientError) {
        return c.text(await callbackText(cause.message), clientErrorStatus(cause.kind));
      }
      throw cause;
    }
  });

  app.post("/api/v1/triggers/oauth/:provider/complete", async (c) => {
    c.header("Cache-Control", "no-store");
    const actor = await authenticate(c.req.raw);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    const provider = c.req.param("provider")?.trim();
    if (!provider) return c.json({ error: "Not found" }, 404);
    const raw = await readBoundedBody(c.req.raw, 16 * 1024);
    if (raw === null) return c.json({ error: "Payload too large" }, 413);
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = OAuthCompleteBodySchema.safeParse(parsedJson);
    if (!parsed.success) return c.json({ error: "Invalid authorization payload" }, 400);
    try {
      const account = await runAsTenant(actor, () =>
        deps.appTriggers.completeOAuth(actor, {
          provider,
          state: parsed.data.state,
          code: parsed.data.code,
          redirectUri: deps.appTriggers.oauthCallbackUrl(provider),
          ...(parsed.data.installationId ? { installationId: parsed.data.installationId } : {}),
        }),
      );
      return c.json({ account });
    } catch (cause) {
      if (cause instanceof ClientError) {
        return c.json({ error: cause.message }, clientErrorStatus(cause.kind));
      }
      throw cause;
    }
  });

  app.post("/api/v1/triggers/accounts/:accountId/reviewed", async (c) => {
    const actor = await authenticate(c.req.raw);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    const accountId = c.req.param("accountId");
    const input = ReviewedSchema.safeParse({ until: c.req.query("until") });
    if (!input.success) return c.json({ error: "Invalid request" }, 400);
    await runAsTenant(actor, () =>
      deps.appTriggers.markReviewed(actor, { accountId, until: input.data.until }),
    );
    return c.json({ ok: true });
  });

  app.delete("/api/v1/triggers/accounts/:accountId", async (c) => {
    const actor = await authenticate(c.req.raw);
    if (!actor) return c.json({ error: "Unauthorized" }, 401);
    const accountId = c.req.param("accountId")?.trim();
    if (!accountId) return c.json({ error: "Not found" }, 404);
    try {
      await runAsTenant(actor, () => deps.appTriggers.disconnectAccount(actor, accountId));
      return c.json({ ok: true });
    } catch (cause) {
      if (cause instanceof ClientError) {
        return c.json({ error: cause.message }, clientErrorStatus(cause.kind));
      }
      throw cause;
    }
  });
}
