import { Hono } from "hono";
import { expect, it } from "vitest";
import { mountAppTriggerWebhookRoutes } from "./trigger-webhook.js";

it("returns a same-origin cancellation to the editor and Vietnamese instructions without an opener", async () => {
  const app = new Hono();
  mountAppTriggerWebhookRoutes(app, {
    authenticate: async () => ({ userId: "owner", spaceId: "space" }),
    prisma: { user: { findUnique: async () => ({ locale: "vi" }) } },
  } as unknown as Parameters<typeof mountAppTriggerWebhookRoutes>[1]);
  const response = await app.request(
    "/api/v1/triggers/oauth/mail/callback?state=test&error=access_denied",
  );
  expect(response.status).toBe(200);
  const page = await response.text();
  expect(page).toContain("rakazo:app-trigger-denied");
  expect(page).toContain("window.location.origin");
  expect(page).toContain("Kết nối");
  expect(page).not.toContain("access_denied");
});
