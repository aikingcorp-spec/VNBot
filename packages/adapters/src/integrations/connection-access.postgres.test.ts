import { randomUUID } from "node:crypto";
import type { ConnectorProvider } from "@rakazo/adapter-kit";
import { BACKGROUND_HELPER_TRIGGER } from "@rakazo/core";
import {
  APP_ACCESS_REFUSAL,
  asSystem,
  connectionListIn,
  createDb,
  provisionMessagingIdentity,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { calendarTool } from "../personal-calendar/run-calendar-tool.js";
import { AppTriggerRegistry } from "../providers/triggers/configured.js";
import type { RoutineWatchDeps } from "../routines/routine-watch.js";
import { checkRoutineWatch } from "../routines/routine-watch.js";
import { assemblyTiming } from "../runs/assembly/assembly-timing.js";
import { connectRun } from "../runs/assembly/run-assembly-records.js";
import type { RunContext } from "../runs/assembly/run-context.js";
import type { ToolCall } from "../runs/tools/run-tool-gate.js";
import { searchRunTools } from "../runs/tools/run-tool-search.js";
import { connectorTool } from "../runs/tools/run-tools-integrations.js";
import { AppTriggerService } from "../triggers/app-triggers.js";
import { connectedContextFor, loadAppConnections } from "./connection-context.js";

const url = process.env.DATABASE_URL;
describe.skipIf(!url || process.env.VERIFY_DATABASE !== "1")("app access during a run", () => {
  let db: ReturnType<typeof createDb>;
  let owner: { userId: string; spaceId: string };
  let chosen: string;
  let other: string;
  let connectionId: string;
  const address = `access-${randomUUID()}`;
  const app = {
    connectorId: "fixture",
    provider: "files",
    displayName: "Personal",
    providerRef: "account",
    status: "connected",
  };
  const tool = "files_list";
  const executed: string[] = [];
  const connector: ConnectorProvider = {
    describe: () => ({
      id: app.connectorId,
      contractVersion: "1",
      adapterVersion: "1",
      capabilities: { discover: true, oauth: false, secretsBrokered: true },
    }),
    discoverTools: async (ctx) =>
      (ctx.connectedConnections ?? []).map(({ id }) => ({
        name: tool,
        description: "List files",
        inputSchema: {},
        readOnly: true,
        route: { connectorId: app.connectorId, toolName: tool, connectionId: id },
      })),
    async *execute(call) {
      executed.push(call.tool);
      yield { type: "result", data: [] };
    },
  };

  beforeAll(async () => {
    db = createDb(url!);
    const system = asSystem(db.prisma);
    const { userId, spaceId, botId } = await runAsSystem("seed app access", () =>
      provisionMessagingIdentity(db.prisma, { provider: "test", address }),
    );
    owner = { userId, spaceId };
    chosen = botId;
    other = (await system.bot.create({ data: { ...owner, name: "Other", color: "blue" } })).id;
    const row = await system.connection.create({
      data: {
        ...owner,
        ...app,
        allBots: false,
        assignments: { create: { botId, spaceId } },
      },
    });
    connectionId = row.id;
  });
  afterAll(async () => {
    const system = asSystem(db.prisma);
    if (owner) {
      await system.externalTriggerAccount.deleteMany({ where: owner });
      await system.messagingIdentity.deleteMany({ where: { address } });
      await system.organization.deleteMany({ where: { id: owner.spaceId } });
      await system.user.deleteMany({ where: { id: owner.userId } });
    }
    await db.prisma.$disconnect();
    await db.pool.end();
  });

  async function assemble(botId: string, trigger: string) {
    const prisma = db.prisma;
    const run = { ...owner, botId, trigger, id: "run" };
    const storedConnections = await loadAppConnections(
      prisma,
      run,
      await connectionListIn(prisma, run),
    );
    type Args = Parameters<typeof connectRun>;
    const connected = await connectRun(
      { executorDeps: {} } as unknown as Args[0],
      {
        deps: { prisma, connector, events: { append: async () => undefined } },
        run,
        runId: run.id,
        fence: 1,
        current: { startedAt: null },
        lease: { valid: true },
        abort: { controller: null },
      } as unknown as Args[1],
      {
        records: {
          bot: { id: botId },
          thread: { id: "thread" },
          storedConnections,
        } as unknown as Args[2]["records"],
        timing: assemblyTiming(),
      },
    );
    return { context: connected.context, tools: await connected.discoveredPromise };
  }

  it("offers the chosen bot its tools and does not lend them to another helper or peer", () =>
    runAsTenant(owner, async () => {
      expect((await assemble(chosen, "user")).tools).toHaveLength(1);
      for (const trigger of [BACKGROUND_HELPER_TRIGGER, "bot_message", "routine"]) {
        const { context, tools } = await assemble(other, trigger);
        expect(tools).toEqual([]);
        expect(context.restrictedApps).toEqual([
          { connectorId: app.connectorId, externalId: app.provider },
        ]);
      }
      expect((await connectedContextFor(db.prisma, owner)).connectedConnections).toEqual([]);
    }));

  it("refuses a saved tool call after the bot loses access during the turn", () =>
    runAsTenant(owner, async () => {
      const { context, tools } = await assemble(chosen, "user");
      const route = tools[0]!.route;
      const call = {
        name: tool,
        args: {},
        effectKey: "call",
        connectorCall: { tool, route, args: {}, executionId: "call" },
        finish: (value: unknown) => value,
      } as unknown as ToolCall;
      const ctx = {
        deps: { prisma: db.prisma, connector },
        run: { ...owner, botId: chosen, trigger: "user" },
        context,
        providers: {},
        source: {},
        state: {},
        tools: { offered: tools, connector: new Map(tools.map((item) => [item.name, item])) },
        secrets: [],
      } as unknown as RunContext;
      const grant = { connectionId, botId: chosen, spaceId: owner.spaceId };
      await db.prisma.botConnection.deleteMany({ where: grant });
      try {
        const before = executed.length;
        await expect(
          searchRunTools(ctx, {
            query: "files",
            limit: 3,
            alongside: [{ id: tool, name: tool, description: "List files", next: "use_tool" }],
          }),
        ).resolves.toEqual({ hits: [] });
        await expect(connectorTool(ctx, call)).resolves.toEqual({ error: APP_ACCESS_REFUSAL });
        expect(executed).toHaveLength(before);
      } finally {
        await db.prisma.botConnection.create({ data: grant });
      }
    }));

  it("stops calendar reads after the Space removes the app or the account changes", () =>
    runAsTenant(owner, async () => {
      const { context } = await assemble(chosen, "user");
      let reads = 0;
      const calendarProvider = {
        supportsCalendar: () => true,
        calendar: async () => {
          reads++;
          return { status: "ok", data: { calendars: [] } };
        },
      };
      const ctx = {
        context,
        run: { ...owner, botId: chosen, trigger: "user", id: "run" },
        bot: { userId: owner.userId },
        thread: {},
        source: { ownerStartedRun: true },
        trust: { receivedOutsideMessage: async () => false },
        deps: { prisma: db.prisma, connectors: { managed: () => ({ calendarProvider }) } },
      } as unknown as RunContext;
      const read = () =>
        calendarTool(ctx, {
          name: "list_calendars",
          args: { source: "connected", accountId: connectionId },
          finish: (result: unknown) => result,
        } as unknown as ToolCall);
      await expect(read()).resolves.toMatchObject({ status: "ok" });
      const system = asSystem(db.prisma);
      const where = { spaceId: owner.spaceId };
      await system.spacePolicy.create({
        data: { ...where, restrictTools: true, allowedTools: [] },
      });
      try {
        await expect(read()).resolves.toMatchObject({ status: "unavailable" });
        await system.spacePolicy.delete({ where });
        await system.connection.update({
          where: { id: connectionId },
          data: { providerRef: "replacement" },
        });
        await expect(read()).resolves.toMatchObject({ status: "unavailable" });
        expect(reads).toBe(1);
      } finally {
        await system.spacePolicy.deleteMany({ where });
        await system.connection.update({
          where: { id: connectionId },
          data: { providerRef: app.providerRef },
        });
      }
    }));

  it("checks the bot again when a routine reads an app", () =>
    runAsTenant(owner, async () => {
      const watch = (botId: string) =>
        checkRoutineWatch({ prisma: db.prisma, connector } as RoutineWatchDeps, {
          ...owner,
          botId,
          id: "watch",
          watch: { kind: "tool", tool },
          watchState: null,
        });
      const before = executed.length;
      await watch(chosen);
      await expect(watch(other)).rejects.toThrow(APP_ACCESS_REFUSAL);
      expect(executed).toHaveLength(before + 1);
    }));

  it("matches trigger accounts by their provider identity, keeping a different account available", () =>
    runAsTenant(owner, async () => {
      const service = new AppTriggerService(db.prisma, new AppTriggerRegistry(), {
        encryptionKey: "fixture",
        apiOrigin: "https://example.test",
      });
      await db.prisma.externalTriggerAccount.createMany({
        data: [app.providerRef, "separate"].map((externalAccountId) => ({
          ...owner,
          provider: app.connectorId,
          app: app.provider,
          externalAccountId,
          label: externalAccountId,
          credentialsCiphertext: "fixture",
        })),
      });
      expect(await service.listAccounts({ ...owner, botId: chosen })).toHaveLength(2);
      expect(await service.listAccounts({ ...owner, botId: other })).toMatchObject([
        { label: "separate" },
      ]);
    }));
});
