import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { createApp } from "@rakazo/api/app";
import { asSystem } from "@rakazo/db";
import { redactSensitiveText } from "@rakazo/logging";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { discardBotIntroRun } from "../discard-bot-intro.js";
import { sessionCookieHeader } from "../index.js";

type AppHandles = Awaited<ReturnType<typeof createApp>>;

const databaseUrl = process.env.VERIFY_DATABASE === "1" ? process.env.DATABASE_URL : undefined;
const origin = "http://127.0.0.1:5173";
const password = "test-password-123";

describe.skipIf(!databaseUrl)("bot access with an API key, through the composed app", () => {
  let dataDir: string;
  let handles: AppHandles;
  let owner: Awaited<ReturnType<typeof signUp>>;
  let botId: string;
  let otherBotId: string;
  let key: { id: string; key: string };

  async function signUp(name: string) {
    const response = await handles.app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({ email: `${name}-${Date.now()}@example.test`, password, name }),
    });
    expect(response.status).toBeLessThan(400);
    const cookie = sessionCookieHeader(response);
    const call = async (procedure: string, json: unknown = {}) => {
      const answer = await handles.app.request(`/rpc/${procedure}`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie, origin },
        body: JSON.stringify({ json }),
      });
      return { status: answer.status, body: ((await answer.json()) as { json: never }).json };
    };
    const createBot = async (botName: string) => {
      const created = await call("bots/create", {
        name: botName,
        title: "",
        description: "",
        instructions: "",
        notifyOnFinish: false,
      });
      const id = (created.body as { id: string }).id;
      await discardBotIntroRun(handles, cookie, id);
      return id;
    };
    const confirm = () =>
      handles.app.request("/api/auth/confirm-identity", {
        method: "POST",
        headers: { "content-type": "application/json", cookie, origin },
        body: JSON.stringify({ password }),
      });
    return { call, createBot, confirm, cookie };
  }

  const api = (route: string, init: RequestInit = {}, bearer = key.key) =>
    handles.app.request(`/api/v1${route}`, {
      ...init,
      headers: {
        authorization: `Bearer ${bearer}`,
        "content-type": "application/json",
        ...init.headers,
      },
    });
  const chat = (model: string, content: string, stream = false) =>
    api("/chat/completions", {
      method: "POST",
      body: JSON.stringify({ model, stream, messages: [{ role: "user", content }] }),
    });
  const mcp = (bearer?: string) =>
    handles.app.request("/api/mcp", {
      method: "POST",
      headers: {
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_bots", arguments: {} },
      }),
    });

  beforeAll(async () => {
    vi.stubEnv("AGENT_RUNTIME", "scripted");
    dataDir = await mkdtemp(path.join(tmpdir(), "rakazo-bot-access-"));
    const { createApp } = await import("@rakazo/api/app");
    handles = await createApp({
      databaseUrl: databaseUrl!,
      botApi: { maxApiKeysPerAccount: 2, apiKeyRequestsPerMinute: 60 },
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
      signupsEnabled: "true",
      inboundEmail: {
        domain: "bots.example.test",
        secret: "unused-test-inbound-placeholder-secret",
      },
      webOrigin: origin,
      authUrl: origin,
    });
    owner = await signUp("owner");
    botId = await owner.createBot("Scout");
    otherBotId = await (await signUp("other")).createBot("Hidden");
  });

  afterAll(async () => {
    await handles?.stop();
    vi.unstubAllEnvs();
    if (dataDir) await rm(dataDir, { recursive: true, force: true });
  });

  it("makes a key only after the person confirms it's them, and never lists it again", async () => {
    expect((await owner.call("apiKeys/create", { name: "script", scope: "space" })).status).toBe(
      403,
    );
    expect((await owner.confirm()).status).toBe(200);
    const created = await owner.call("apiKeys/create", { name: "script", scope: "space" });
    expect(created.status).toBe(200);
    key = created.body as { id: string; key: string };
    expect(key.key).toMatch(/^sk-vnbot-/);
    expect(JSON.stringify((await owner.call("apiKeys/list")).body)).not.toContain(key.key);
  });

  it("never opens the app's own procedures with a key", async () => {
    const response = await handles.app.request("/rpc/me", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key.key}` },
      body: JSON.stringify({ json: {} }),
    });
    expect(response.status).toBe(401);
  });

  it("lists only the person's bots, and answers another person's bot as not found", async () => {
    const models = (await (await api("/models")).json()) as { data: Array<{ id: string }> };
    expect(models.data.map((model) => model.id)).toEqual([botId]);
    expect((await chat(otherBotId, "hi")).status).toBe(404);
  });

  it("runs a real turn for a chat completion, readable as a task", async () => {
    const completion = await chat("Scout", "Hello");
    expect(completion.status).toBe(200);
    expect(await completion.json()).toMatchObject({
      object: "chat.completion",
      choices: [{ message: { role: "assistant" }, finish_reason: "stop" }],
    });
    const taskId = completion.headers.get("x-vnbot-task-id")!;
    expect(await (await api(`/tasks/${taskId}`)).json()).toMatchObject({ status: "completed" });
  });

  it("streams a turn as chunks ending in [DONE]", async () => {
    const streamed = await chat(botId, "Again", true);
    expect(streamed.headers.get("content-type")).toContain("text/event-stream");
    const events = (await streamed.text()).split("\n\n").filter(Boolean);
    expect(events.at(-1)).toBe("data: [DONE]");
    const chunks = events
      .slice(0, -1)
      .map((event) => JSON.parse(event.slice("data: ".length)) as { choices: unknown[] });
    expect(chunks.at(-1)?.choices[0]).toMatchObject({ finish_reason: "stop" });
  });

  it("serves the MCP tools with the key", async () => {
    const response = await mcp(key.key);
    expect(response.status).toBe(200);
    expect(JSON.stringify(await response.json())).toContain(botId);
  });

  it("keeps the API key challenge when an explicit MCP key is invalid", async () => {
    const response = await mcp("sk-vnbot-invalid-fixture-key");
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe('Bearer realm="VNBot"');
  });

  async function connectMcpClient(account = owner) {
    const resource = `${origin}/api/mcp`;
    const discovery = await handles.app.request(`${origin}/.well-known/oauth-authorization-server`);
    const endpoints = (await discovery.json()) as {
      registration_endpoint: string;
      authorization_endpoint: string;
      token_endpoint: string;
    };
    const redirectUri = "https://client.example.test/callback";
    const registration = await handles.app.request(endpoints.registration_endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: [redirectUri], token_endpoint_auth_method: "none" }),
    });
    expect(registration.status).toBe(201);
    const { client_id: clientId } = (await registration.json()) as { client_id: string };
    async function authorize({ omitResource = false, account: authorizingAccount = account } = {}) {
      const verifier = "v".repeat(43);
      const request = new URL(endpoints.authorization_endpoint);
      const resourceParameter: Record<string, string> = omitResource ? {} : { resource };
      request.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        ...resourceParameter,
        scope: "mcp:use offline_access",
        state: "test-state",
      }).toString();
      const authorize = await handles.app.request(request, { headers: { accept: "text/html" } });
      expect(authorize.status).toBe(302);
      const consent = new URL(authorize.headers.get("location")!);
      expect(consent.pathname).toBe("/mcp/connect");
      const approved = await authorizingAccount.call("mcpConsent", {
        accept: true,
        query: consent.search.slice(1),
      });
      expect(approved.status).toBe(200);
      const callback = new URL((approved.body as { url: string }).url);
      expect(callback.origin + callback.pathname).toBe(redirectUri);
      expect(callback.searchParams.get("state")).toBe("test-state");
      const code = callback.searchParams.get("code");
      expect(code).toBeTruthy();
      const exchange = await handles.app.request(endpoints.token_endpoint, {
        method: "POST",
        body: new URLSearchParams({
          client_id: clientId,
          grant_type: "authorization_code",
          redirect_uri: redirectUri,
          code: code!,
          code_verifier: verifier,
          ...resourceParameter,
        }),
      });
      expect(exchange.status).toBe(200);
      return (await exchange.json()) as { access_token: string; refresh_token: string };
    }
    return { clientId, authorize, tokenUrl: endpoints.token_endpoint, resource };
  }

  it("authorizes an MCP client with PKCE and restricts its token to MCP", async () => {
    const unauthorized = await mcp();
    expect(unauthorized.status).toBe(401);
    const metadataUrl = unauthorized.headers
      .get("www-authenticate")
      ?.match(/resource_metadata="([^"]+)"/)?.[1];
    expect(metadataUrl).toBe(`${origin}/.well-known/oauth-protected-resource/api/mcp`);
    const resourceMetadata = await handles.app.request(metadataUrl!);
    const resource = `${origin}/api/mcp`;
    expect(await resourceMetadata.json()).toMatchObject({
      authorization_servers: [origin],
      resource,
    });
    const { authorize } = await connectMcpClient();
    const { access_token: token } = await authorize();
    const list = await mcp(token);
    expect(list.status).toBe(200);
    const result = (await list.json()) as {
      result: { structuredContent: { bots: Array<{ id: string }> } };
    };
    expect(result.result.structuredContent.bots.map(({ id }) => id)).toEqual([botId]);
    expect((await api("/models", {}, token)).status).toBe(401);
  });

  it("binds omitted resource indicators to MCP through authorization and refresh", async () => {
    const { clientId, authorize, tokenUrl } = await connectMcpClient();
    const grant = await authorize({ omitResource: true });
    expect((await mcp(grant.access_token)).status).toBe(200);
    expect((await api("/models", {}, grant.access_token)).status).toBe(401);

    const refresh = await handles.app.request(tokenUrl, {
      method: "POST",
      body: new URLSearchParams({
        client_id: clientId,
        grant_type: "refresh_token",
        refresh_token: grant.refresh_token,
      }),
    });
    expect(refresh.status).toBe(200);
    const current = (await refresh.json()) as { access_token: string };
    expect((await mcp(current.access_token)).status).toBe(200);
  });

  it("keeps offline_access MCP clients working after browser sign-out until account-wide revocation", async () => {
    const offlineOwner = await signUp("mcp-offline");
    const { clientId, authorize, tokenUrl, resource } = await connectMcpClient(offlineOwner);
    const grant = await authorize();

    const signOut = await handles.app.request("/api/auth/sign-out", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: offlineOwner.cookie, origin },
      body: JSON.stringify({}),
    });
    expect(signOut.status).toBe(200);

    // Refresh after the browser session is gone, and retry the same refresh token within the overlap window.
    const refreshBody = new URLSearchParams({
      client_id: clientId,
      grant_type: "refresh_token",
      resource,
      refresh_token: grant.refresh_token,
    });
    const firstRefresh = await handles.app.request(tokenUrl, {
      method: "POST",
      body: refreshBody,
    });
    expect(firstRefresh.status).toBe(200);
    const refreshed = (await firstRefresh.json()) as {
      access_token: string;
      refresh_token: string;
    };
    expect((await mcp(refreshed.access_token)).status).toBe(200);

    const retryRefresh = await handles.app.request(tokenUrl, {
      method: "POST",
      body: refreshBody,
    });
    expect(retryRefresh.status).toBe(200);

    // Sign back in and revoke all sessions: MCP OAuth grants must be revoked too.
    const nextOwner = await signUp("mcp-revoke");
    const nextClient = await connectMcpClient(nextOwner);
    const nextGrant = await nextClient.authorize();
    expect((await mcp(nextGrant.access_token)).status).toBe(200);

    const revokeAll = await handles.app.request("/api/auth/revoke-sessions", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: nextOwner.cookie, origin },
      body: JSON.stringify({}),
    });
    expect(revokeAll.status).toBe(200);
    expect((await mcp(nextGrant.access_token)).status).toBe(401);
    const afterRevoke = await handles.app.request(nextClient.tokenUrl, {
      method: "POST",
      body: new URLSearchParams({
        client_id: nextClient.clientId,
        grant_type: "refresh_token",
        resource: nextClient.resource,
        refresh_token: nextGrant.refresh_token,
      }),
    });
    expect(afterRevoke.status).toBe(400);
  });

  it("keeps a disconnected client's credentials revoked after it is approved again", async () => {
    const { clientId, authorize, tokenUrl, resource } = await connectMcpClient();
    const old = await authorize();
    expect(old.refresh_token).toBeTruthy();
    expect((await owner.call("mcpClients/list")).body).toContainEqual({
      id: clientId,
      label: "client.example.test",
    });
    expect((await owner.call("mcpClients/disconnect", { id: clientId })).status).toBe(200);
    const current = await authorize();
    expect((await mcp(current.access_token)).status).toBe(200);
    expect((await mcp(old.access_token)).status).toBe(401);
    const refresh = await handles.app.request(tokenUrl, {
      method: "POST",
      body: new URLSearchParams({
        client_id: clientId,
        grant_type: "refresh_token",
        resource,
        refresh_token: old.refresh_token,
      }),
    });
    expect(refresh.status).toBe(400);
  });

  it("lists and disconnects MCP grants only for the signed-in account", async () => {
    const { clientId, authorize, tokenUrl, resource } = await connectMcpClient();
    const other = await signUp("other-mcp-account");
    await authorize();
    const listed = await other.call("mcpClients/list");
    expect(listed).toMatchObject({ status: 200, body: [] });
    expect((await other.call("mcpClients/disconnect", { id: clientId })).status).toBe(404);
    expect((await owner.call("mcpClients/list")).body).toContainEqual({
      id: clientId,
      label: "client.example.test",
    });

    const grant = await authorize({ account: other });
    expect((await owner.call("mcpClients/disconnect", { id: clientId })).status).toBe(200);
    expect((await other.call("mcpClients/list")).body).toEqual([
      { id: clientId, label: "client.example.test" },
    ]);
    expect((await mcp(grant.access_token)).status).toBe(200);
    const refresh = await handles.app.request(tokenUrl, {
      method: "POST",
      body: new URLSearchParams({
        client_id: clientId,
        grant_type: "refresh_token",
        resource,
        refresh_token: grant.refresh_token,
      }),
    });
    expect(refresh.status).toBe(200);
  });

  it("only removes a browser profile when its owner removes the bot", async () => {
    const other = await signUp("other-browser-account");
    const id = await owner.createBot("Browser profile fixture");
    const profiles = asSystem(handles.prisma).browserProfile;
    const where = { botId: id };
    const profile = await profiles.findUniqueOrThrow({ where });

    expect((await other.call("bots/remove", { botId: id })).status).toBe(404);
    await expect(profiles.findUnique({ where })).resolves.toEqual(profile);
    expect((await owner.call("bots/remove", { botId: id })).status).toBe(200);
    await expect(profiles.findUnique({ where })).resolves.toBeNull();
  });

  it("keeps claimed bot email addresses in the owner's list", async () => {
    const other = await signUp("other-bot-email-account");
    const target = { botId };
    expect(
      await owner.call("bots/claimEmailAddress", { ...target, name: "scout-inbox" }),
    ).toMatchObject({ status: 200, body: { address: "scout-inbox@bots.example.test" } });
    expect((await other.call("bots/emailAddress", target)).status).toBe(404);
    expect(
      (await other.call("bots/claimEmailAddress", { ...target, name: "foreign-inbox" })).status,
    ).toBe(404);
    expect(await other.call("bots/emailAddresses")).toMatchObject({
      status: 200,
      body: { addresses: [] },
    });
    expect(await owner.call("bots/emailAddresses")).toMatchObject({
      status: 200,
      body: { addresses: [{ botId, address: "scout-inbox@bots.example.test" }] },
    });
  });

  it("sets and removes voice preferences only for the signed-in account", async () => {
    const first = await signUp("first-voice-account");
    const second = await signUp("second-voice-account");
    const provider = "scripted";
    for (const account of [first, second]) {
      expect(
        (await account.call("voice/connect", { provider, apiKey: "fixture-voice-key" })).status,
      ).toBe(200);
      expect(
        (await account.call("spaceSettings/setOverride", { setting: "voice", enabled: true }))
          .status,
      ).toBe(200);
    }
    const scope = "space";
    expect(
      (await second.call("voice/setVoice", { provider, scope, voiceId: "second-voice" })).status,
    ).toBe(200);
    expect(
      (await first.call("voice/setVoice", { provider, scope, voiceId: "first-voice" })).status,
    ).toBe(200);
    expect(await first.call("voice/status", { scope })).toMatchObject({
      status: 200,
      body: { voiceId: "first-voice" },
    });
    expect((await first.call("voice/disconnect", { provider })).status).toBe(200);
    expect(await second.call("voice/status", { scope })).toMatchObject({
      status: 200,
      body: { voiceId: "second-voice" },
    });
  });

  it("revokes an MCP client's refresh token, with and without a token type hint", async () => {
    const revocations = async (clientId: string) =>
      (
        await handles.prisma.oauthRefreshToken.findMany({
          where: { clientId },
          select: { revoked: true },
        })
      ).map((row) => row.revoked !== null);
    const revoked = async (token_type_hint?: string) => {
      const { clientId, authorize, tokenUrl, resource } = await connectMcpClient();
      const post = (url: string, params: Record<string, string>) =>
        handles.app.request(url, {
          method: "POST",
          body: new URLSearchParams({ client_id: clientId, ...params }),
        });
      const { refresh_token } = await authorize();
      expect(await revocations(clientId)).toEqual([false]);

      const response = await post(`${origin}/api/auth/oauth2/revoke`, {
        token: refresh_token,
        ...(token_type_hint ? { token_type_hint } : {}),
      });

      // RFC 7009 answers a revocation with an empty body.
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("");
      expect(await revocations(clientId)).toEqual([true]);
      const refreshed = await post(tokenUrl, {
        grant_type: "refresh_token",
        resource,
        refresh_token,
      });
      expect(refreshed.status).toBe(400);
    };

    await revoked("refresh_token");
    // Without a hint the endpoint tries the token as an access token, then as a refresh token.
    await revoked();
  });

  it("answers an MCP access token at the revocation endpoint with unsupported_token_type", async () => {
    const { clientId, authorize } = await connectMcpClient();
    const { access_token } = await authorize();

    const response = await handles.app.request(`${origin}/api/auth/oauth2/revoke`, {
      method: "POST",
      body: new URLSearchParams({
        client_id: clientId,
        token: access_token,
        token_type_hint: "access_token",
      }),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "unsupported_token_type" });
  });

  it("limits signed-in MCP requests per account and client", async () => {
    const { authorize } = await connectMcpClient();
    const { access_token: token } = await authorize();
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
    try {
      const first = await Promise.all(Array.from({ length: 60 }, () => mcp(token)));
      expect(first.every((response) => response.status === 200)).toBe(true);
      const limited = await mcp(token);
      expect(limited.status).toBe(429);
      expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    } finally {
      clock.mockRestore();
    }
  });

  it("checks access again when fetching a listed avatar", async () => {
    const id = await owner.createBot("Temporary");
    const models = (await (await api("/models")).json()) as {
      data: Array<{ id: string; avatar: string }>;
    };
    const { avatar } = models.data.find((model) => model.id === id)!;
    expect(avatar).toMatch(/^\/api\/v1\//);
    const headers = { authorization: `Bearer ${key.key}` };
    const image = await handles.app.request(avatar, { headers });
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(image.headers.get("cache-control")).toBe("no-store");
    expect((await handles.app.request(avatar)).status).toBe(401);
    const photo =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
    expect((await owner.call("bots/update", { botId: id, color: photo })).status).toBe(200);
    const updated = await handles.app.request(avatar, { headers });
    expect(updated.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await updated.arrayBuffer()).slice(0, 2)).toEqual(
      new Uint8Array([255, 216]),
    );

    const outsider = await signUp("outsider");
    await outsider.confirm();
    const created = await outsider.call("apiKeys/create", { name: "other", scope: "space" });
    expect(created.status).toBe(200);
    const otherKey = (created.body as { key: string }).key;
    const denied = await handles.app.request(avatar, {
      headers: { authorization: `Bearer ${otherKey}` },
    });
    expect(denied.status).toBe(404);
    expect((await owner.call("bots/archive", { botId: id })).status).toBe(200);
    expect((await handles.app.request(avatar, { headers })).status).toBe(404);
  });

  it("refuses a revoked key", async () => {
    expect((await owner.call("apiKeys/revoke", { id: key.id })).status).toBe(200);
    expect((await api("/models")).status).toBe(401);
  });

  it("refuses backchannel logout callbacks in MCP client registration", async () => {
    const response = await handles.app.request(`${origin}/api/auth/oauth2/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        redirect_uris: ["https://client.example.test/callback"],
        token_endpoint_auth_method: "none",
        backchannel_logout_uri: "https://client.example.test/logout",
      }),
    });
    expect(response.status).toBe(400);
  });

  it("prunes abandoned anonymous client registrations when a new client registers", async () => {
    const abandoned = await handles.prisma.oauthClient.create({
      data: {
        id: "abandoned-mcp-client",
        clientId: "abandoned-mcp-client-id",
        createdAt: new Date(0),
        redirectUris: ["https://client.example.test/callback"],
      },
    });
    const response = await handles.app.request(`${origin}/api/auth/oauth2/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        redirect_uris: ["https://client.example.test/callback"],
        token_endpoint_auth_method: "none",
      }),
    });
    expect(response.status).toBe(201);
    expect(await handles.prisma.oauthClient.findUnique({ where: { id: abandoned.id } })).toBeNull();
  });

  async function fixture(name: string) {
    const session = await signUp(name);
    const who = (await session.call("me")).body as { userId: string; spaceId: string };
    const botId = await session.createBot("Scout");
    const db = asSystem(handles.prisma);
    const { id: threadId } = await db.thread.findUniqueOrThrow({ where: { botId } });
    const scope = { botId, threadId, userId: who.userId, spaceId: who.spaceId };
    const run = await db.run.create({
      data: { ...scope, prompt: "private prompt", status: "waiting_input", trigger: "message" },
    });
    await db.message.create({
      data: {
        threadId,
        botId,
        seq: 99,
        role: "bot",
        runId: run.id,
        blocks: [{ kind: "ask", status: "pending", text: "Approve this?" }],
      },
    });
    const issue = async (id?: string) => {
      const input = id ? { scope: "bot", botId: id } : { scope: "space" };
      const result = await session.call("apiKeys/create", { name: "script", ...input });
      expect(result.status).toBe(200);
      return result.body as { id: string; key: string };
    };
    return { ...session, ...scope, db, issue, taskId: run.taskId };
  }

  const read = (taskId: string, key: string) =>
    handles.app.request(`/api/v1/tasks/${taskId}`, { headers: { authorization: `Bearer ${key}` } });

  it("only exposes and resolves a pending effect approval in its owner's thread", async () => {
    const owner = await fixture("approval-owner");
    const other = await signUp("other-approval-account");
    const message = await owner.db.message.findFirstOrThrow({
      where: { threadId: owner.threadId, seq: 99 },
    });
    const runId = message.runId!;
    const effect = await owner.db.externalEffect.create({
      data: {
        spaceId: owner.spaceId,
        runId,
        kind: "connector_write",
        idempotencyKey: `approval-${runId}`,
        status: "intended",
        request: {},
      },
    });
    await owner.db.message.update({
      where: { id: message.id },
      data: {
        blocks: [
          {
            kind: "ask",
            approvalEffectId: effect.id,
            status: "pending",
            text: "Review before writing",
            actions: [
              { id: "allow", label: "Allow once" },
              { id: "deny", label: "Deny" },
            ],
          },
        ],
      },
    });
    const target = { botId: owner.botId };
    const answer = { ...target, runId, messageId: message.id, answer: "deny" };
    const page = { ...target, before: 100 };
    const visible = await owner.call("threads/messages", page);
    expect(visible.status).toBe(200);
    expect(JSON.stringify(visible.body)).toContain(effect.id);
    expect((await other.call("threads/messages", page)).status).toBe(404);
    expect((await other.call("threads/answer", answer)).status).toBe(404);
    const where = { id: effect.id };
    await expect(owner.db.externalEffect.findUnique({ where })).resolves.toMatchObject({
      status: "intended",
    });
    expect((await owner.call("threads/answer", answer)).status).toBe(200);
    await expect(owner.db.externalEffect.findUnique({ where })).resolves.toMatchObject({
      status: "denied",
    });
  });

  it("binds keys after identity confirmation, hides plaintext and rejects an unbound or revoked key", async () => {
    const owner = await fixture("owner");
    const input = { name: "script", scope: "bot", botId: owner.botId };
    expect((await owner.call("apiKeys/create", input)).status).toBe(403);
    expect((await owner.confirm()).status).toBe(200);
    expect((await owner.call("apiKeys/create", { name: "script" })).status).toBe(400);
    const key = await owner.issue(owner.botId);
    const stored = await owner.db.apiKey.findUniqueOrThrow({ where: { id: key.id } });
    expect(stored.key).not.toBe(key.key);
    expect(stored.start).toBeNull();
    expect(redactSensitiveText(key.key)).not.toContain(key.key);
    const listed = await owner.call("apiKeys/list");
    expect(listed.body).toMatchObject([{ id: key.id, botId: owner.botId, spaceId: owner.spaceId }]);
    expect(JSON.stringify(listed.body)).not.toContain(key.key);
    expect(JSON.stringify(listed.body)).not.toContain(stored.key);
    const response = await read(owner.taskId, key.key);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      id: owner.taskId,
      status: "needs_input",
      question: "Approve this?",
    });
    expect(
      (
        await handles.app.request(`/api/v1/tasks/${owner.taskId}`, {
          headers: { cookie: owner.cookie },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await handles.app.request("/api/auth/api-key/create", {
          method: "POST",
          headers: { cookie: owner.cookie },
        })
      ).status,
    ).toBe(404);
    expect((await owner.call("apiKeys/revoke", { id: key.id })).status).toBe(200);
    expect((await read(owner.taskId, key.key)).status).toBe(401);
    const unbound = await owner.issue();
    await owner.db.apiKey.update({ where: { id: unbound.id }, data: { spaceId: null } });
    expect((await read(owner.taskId, unbound.key)).status).toBe(401);
  });

  it("limits keys to the original Space, active bot and the actor's own tasks", async () => {
    const owner = await fixture("first");
    const other = await fixture("other");
    await owner.confirm();
    const refused = await owner.call("apiKeys/create", {
      name: "foreign",
      scope: "bot",
      botId: other.botId,
    });
    expect(refused.status).toBe(404);
    expect(await owner.db.apiKey.count({ where: { referenceId: owner.userId } })).toBe(0);
    const sibling = await owner.createBot("Second");
    const otherThread = await owner.db.thread.findUniqueOrThrow({ where: { botId: sibling } });
    const bot = await owner.issue(sibling);
    const space = await owner.issue();
    expect((await other.confirm()).status).toBe(200);
    const otherKey = await other.issue();
    const otherKeys = await other.call("apiKeys/list");
    expect(otherKeys.status).toBe(200);
    expect(otherKeys.body).toMatchObject([{ id: otherKey.id }]);
    expect((await other.call("apiKeys/revoke", { id: space.id })).status).toBe(404);
    const models = await api("/models", {}, bot.key);
    expect(await models.json()).toMatchObject({ data: [{ id: sibling }] });
    const avatar = `/bot-avatars/${owner.spaceId}/${owner.botId}`;
    expect((await api(avatar, {}, space.key)).status).toBe(200);
    expect((await api(avatar, {}, bot.key)).status).toBe(404);
    const mcpResult = await (await mcp(bot.key)).json();
    expect(JSON.stringify(mcpResult)).toContain(sibling);
    expect(JSON.stringify(mcpResult)).not.toContain(owner.botId);
    for (const [path, body] of [
      ["/tasks", { input: "Help", bot: owner.botId }],
      ["/tasks", { input: "Help", bot: "Scout" }],
      ["/chat/completions", { model: owner.botId, messages: [{ role: "user", content: "Help" }] }],
      [`/tasks/${owner.taskId}/messages`, { input: "Help" }],
    ] as const) {
      const response = await api(path, { method: "POST", body: JSON.stringify(body) }, bot.key);
      expect(response.status).toBe(404);
    }
    expect((await api(`/tasks/${owner.taskId}/events`, {}, bot.key)).status).toBe(404);
    expect((await read(owner.taskId, bot.key)).status).toBe(404);
    expect((await read(owner.taskId, space.key)).status).toBe(200);
    expect((await read(other.taskId, space.key)).status).toBe(404);
    const mismatched = await owner.db.run.create({
      data: {
        spaceId: owner.spaceId,
        userId: owner.userId,
        botId: owner.botId,
        threadId: otherThread.id,
        status: "running",
        trigger: "message",
        prompt: "mismatched thread",
      },
    });
    expect((await read(mismatched.taskId, space.key)).status).toBe(404);
    const where = { id: owner.botId };
    await owner.db.bot.update({ where, data: { archivedAt: new Date() } });
    expect((await read(owner.taskId, space.key)).status).toBe(404);
    await owner.db.bot.update({ where, data: { archivedAt: null } });
    await owner.db.run.update({ where: { taskId: owner.taskId }, data: { userId: other.userId } });
    expect((await read(owner.taskId, space.key)).status).toBe(404);
    await owner.db.bot.delete({ where: { id: sibling } });
    expect((await read(owner.taskId, bot.key)).status).toBe(401);
  });

  it("stops a bot key after a move and drops all keys when membership ends", async () => {
    const owner = await fixture("move");
    const other = await fixture("destination");
    await owner.confirm();
    const key = await owner.issue(owner.botId);
    const space = await owner.issue();
    await owner.db.bot.update({ where: { id: owner.botId }, data: { spaceId: other.spaceId } });
    expect((await read(owner.taskId, key.key)).status).toBe(404);
    await owner.db.spaceMember.delete({
      where: { spaceId_userId: { spaceId: owner.spaceId, userId: owner.userId } },
    });
    expect((await read(owner.taskId, space.key)).status).toBe(401);
    expect((await read(owner.taskId, key.key)).status).toBe(401);
  });

  it("counts simultaneous reads against the same key and refuses a deactivated account", async () => {
    const owner = await fixture("rate");
    await owner.confirm();
    const key = await owner.issue();
    await owner.db.apiKey.update({ where: { id: key.id }, data: { rateLimitMax: 2 } });
    const responses = await Promise.all(
      Array.from({ length: 4 }, () => read(owner.taskId, key.key)),
    );
    expect(responses.map((r) => r.status).sort()).toEqual([200, 200, 429, 429]);
    expect(
      Number(responses.find((r) => r.status === 429)?.headers.get("retry-after")),
    ).toBeGreaterThan(0);
    const next = await owner.issue();
    await owner.db.user.update({
      where: { id: owner.userId },
      data: { deactivatedAt: new Date() },
    });
    expect((await read(owner.taskId, next.key)).status).toBe(401);
  });

  it("serializes concurrent issuance against the account limit", async () => {
    const owner = await fixture("limit");
    await owner.confirm();
    const results = await Promise.all(
      ["one", "two", "three"].map((name) => owner.call("apiKeys/create", { name, scope: "space" })),
    );
    expect(results.map((result) => result.status).sort()).toEqual([200, 200, 409]);
    expect(await owner.db.apiKey.count({ where: { referenceId: owner.userId } })).toBe(2);
  });
});
