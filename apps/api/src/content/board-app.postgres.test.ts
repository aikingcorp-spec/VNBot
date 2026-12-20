import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runAsSystem } from "@rakazo/db";
import { describe, expect, it } from "vitest";
import { sessionCookieHeader } from "../../../../packages/testkit/src/index.js";
import { createApp } from "../app.js";

const describePostgres =
  process.env.VERIFY_DATABASE === "1" && process.env.DATABASE_URL ? describe : describe.skip;

describePostgres("ticket board app wiring", () => {
  it("serves the board over HTTP with either Labs preference", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "rakazo-board-test-"));
    const handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
      signupsEnabled: "true",
      webOrigin: "http://127.0.0.1:5173",
      authUrl: "http://127.0.0.1:5173",
    });
    try {
      const signup = await handles.app.request("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://127.0.0.1:5173" },
        body: JSON.stringify({
          email: `board-${Date.now()}@rakazo.test`,
          password: "test-password-123",
          name: "Board tester",
        }),
      });
      expect(signup.status).toBeLessThan(400);
      const cookie = sessionCookieHeader(signup);
      const call = (procedure: string, json: unknown = {}) =>
        handles.app.request(`/rpc/${procedure}`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie, origin: "http://127.0.0.1:5173" },
          body: JSON.stringify({ json }),
        });
      const createBot = async (name: string) => {
        const bot = await call("bots/create", {
          name,
          title: "",
          description: "",
          instructions: "Review assigned work.",
          notifyOnFinish: false,
        });
        expect(bot.status).toBe(200);
        return ((await bot.json()) as { json: { id: string } }).json.id;
      };
      const botId = await createBot("Board helper");
      const reviewerId = await createBot("Reviewer");
      const countRuns = (botId: string) =>
        runAsSystem("verify board dispatch", () =>
          handles.prisma.run.count({ where: { botId, trigger: "tickets" } }),
        );
      for (const enabled of [false, true]) {
        if (enabled) {
          const saved = await call("preferences/update", {
            labToggle: { feature: "board", enabled: true },
          });
          expect(saved.status).toBe(200);
        }
        const me = await call("me");
        expect(me.status).toBe(200);
        expect(await me.json()).toMatchObject({
          json: { labs: enabled ? ["board"] : [], ticketBoardEnabled: enabled },
        });
        const bootstrap = await call("bootstrap");
        expect(bootstrap.status).toBe(200);
        expect(await bootstrap.json()).toMatchObject({
          json: { me: { ticketBoardEnabled: enabled } },
        });
        const boards = await call("boards/list");
        expect(boards.status).toBe(200);
        expect(await boards.json()).toMatchObject({ json: expect.any(Array) });
        const created = await call("tickets/create", { title: "Review", assigneeBotId: botId });
        expect(created.status).toBe(200);
        const { json } = (await created.json()) as { json: { id: string; assignment?: string } };
        expect(await countRuns(botId)).toBe(enabled ? 1 : 0);
        expect(json.assignment).toBe(enabled ? "queued" : "board_disabled");
        const move = { id: json.id, assigneeBotId: reviewerId };
        const reassigned = await call("tickets/update", move);
        expect(reassigned.status).toBe(200);
        expect((await reassigned.json()).json.assignment).toBe(json.assignment);
        const repeated = await call("tickets/update", move);
        expect(repeated.status).toBe(200);
        expect((await repeated.json()).json).not.toHaveProperty("assignment");
        expect(await countRuns(reviewerId)).toBe(enabled ? 1 : 0);
        const updated = await call("tickets/update", { id: json.id, status: "done" });
        expect(updated.status).toBe(200);
        expect((await updated.json()).json).not.toHaveProperty("assignment");
        const read = await call("tickets/get", { id: json.id });
        expect(read.status).toBe(200);
        expect((await read.json()).json).not.toHaveProperty("assignment");
        expect(await countRuns(botId)).toBe(enabled ? 1 : 0);
        expect(await countRuns(reviewerId)).toBe(enabled ? 1 : 0);
      }
    } finally {
      await handles.stop();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});
