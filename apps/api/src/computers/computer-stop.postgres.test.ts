import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { RPCHandler } from "@orpc/server/fetch";
import type {
  AdapterContext,
  ComputerRef,
  JobPublisher,
  PortableFile,
  SandboxProvider,
} from "@rakazo/adapter-kit";
import { SandboxDamagedError, SandboxRateLimitError } from "@rakazo/adapter-kit";
import {
  createIdleComputerSweeper,
  FakeSandboxProvider,
  LocalAgentHomeStore,
  provisionComputer,
  resolveBotUploadPath,
} from "@rakazo/adapters";
import { emulatedInstabox } from "@rakazo/adapters/instabox-test-support";
import type { Actor } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import type { PrismaClient } from "@rakazo/db";
import {
  asSystem,
  createDb,
  createThreadEvents,
  reconcileComputerRuns,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";

const describePostgres =
  process.env.VERIFY_DATABASE === "1" && process.env.DATABASE_URL ? describe : describe.skip;

const DAY_MS = 24 * 60 * 60 * 1000;

class FailingSandbox extends FakeSandboxProvider {
  saveError: Error | undefined;
  stopError: Error | undefined;
  exported = vi.fn();
  stopped = vi.fn();

  override async *exportWorkspace(
    computer: ComputerRef,
    context: AdapterContext,
  ): AsyncIterable<PortableFile> {
    this.exported();
    if (this.saveError) throw this.saveError;
    yield* super.exportWorkspace(computer, context);
  }

  override async stop(
    computer: ComputerRef,
    context: AdapterContext,
    options?: { discardUnsaved?: boolean },
  ): Promise<void> {
    this.stopped(options);
    if (this.stopError) throw this.stopError;
    await super.stop(computer, context);
  }
}

describePostgres("computer stop (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  let system: PrismaClient;
  let dataDir: string;
  const organizations: string[] = [];

  beforeAll(async () => {
    db = createDb(process.env.DATABASE_URL!);
    prisma = db.prisma;
    system = asSystem(prisma);
    dataDir = await mkdtemp(join(process.cwd(), ".computer-stop-test-"));
  });

  afterAll(async () => {
    if (prisma) {
      await system.computerRun.deleteMany({ where: { spaceId: { in: organizations } } });
      await system.organization.deleteMany({ where: { id: { in: organizations } } });
      await system.user.deleteMany({ where: { id: { in: organizations } } });
      await prisma.$disconnect();
      await db.pool.end();
    }
    if (dataDir) await rm(dataDir, { recursive: true, force: true });
  });

  async function runningComputer(trialProvider?: ReturnType<typeof emulatedInstabox>) {
    const id = randomUUID();
    organizations.push(id);
    await system.user.create({
      data: { id, name: "Stop fixture", email: `${id}@example.test`, emailVerified: true },
    });
    await system.organization.create({
      data: { id, name: "Stop fixture", slug: id, createdAt: new Date() },
    });
    await system.space.create({ data: { id, organizationId: id, name: "Fixture" } });
    const computer = await system.computer.create({
      data: {
        spaceId: id,
        userId: id,
        scopeKey: id,
        homeKey: id,
        kind: trialProvider ? "instabox" : "fake",
      },
    });
    const bot = await system.bot.create({
      data: { spaceId: id, userId: id, name: "Fixture", color: "test", computerId: computer.id },
    });
    await system.thread.create({ data: { spaceId: id, userId: id, botId: bot.id } });
    const sandbox = new FailingSandbox();
    const provider: SandboxProvider = trialProvider?.provider() ?? sandbox;
    const enqueue = vi.fn<JobPublisher["enqueue"]>(async () => undefined);
    const jobs: JobPublisher = {
      ...(trialProvider && { durableTransactions: true }),
      enqueue,
      enqueueIn: vi.fn(),
      enqueueManyIn: vi.fn(),
      cancelIn: vi.fn(),
      cancel: vi.fn(),
      close: async () => undefined,
    };
    const events = createThreadEvents(prisma);
    const home = new LocalAgentHomeStore(dataDir);
    const actor: Actor = {
      spaceId: id,
      userId: id,
      email: `${id}@example.test`,
      isDeploymentOwner: false,
    };
    const boot = () =>
      runAsTenant(actor, () =>
        provisionComputer({ prisma, sandbox: provider, home, jobs, events, dataDir }, computer.id, {
          ...actor,
          botId: bot.id,
          operationId: "fixture",
          traceId: "fixture",
          signal: new AbortController().signal,
        }),
      );
    await boot();
    // Runs once, right after Stop reads the bot and its computer.
    let afterRead: (() => Promise<unknown>) | undefined;
    const reading = new Proxy(prisma, {
      get(target, key) {
        const value = Reflect.get(target, key);
        if (key !== "bot") return typeof value === "function" ? value.bind(target) : value;
        return new Proxy(value, {
          get(bots, method) {
            const found = Reflect.get(bots, method);
            if (method !== "findFirst")
              return typeof found === "function" ? found.bind(bots) : found;
            return async (...args: unknown[]) => {
              const bot = await found.apply(bots, args);
              const hook = afterRead;
              afterRead = undefined;
              await hook?.();
              return bot;
            };
          },
        });
      },
    });
    const router = createRouter({
      prisma: reading,
      events,
      jobs,
      sandbox: provider,
      home,
      dataDir,
      env: {},
    } as unknown as RouterDeps);
    const call = async (action: string, input: Record<string, unknown> = {}) => {
      const { response } = await new RPCHandler(router).handle(
        new Request(`https://api.example.test/rpc/computer/${action}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ json: { botId: bot.id, ...input } }),
        }),
        { prefix: "/rpc", context: { actor } },
      );
      return response;
    };
    const staleRead = (change: () => Promise<unknown>) => {
      afterRead = change;
    };
    const stop = async () => (await call("stop"))?.status;
    return {
      id,
      bot,
      computer,
      sandbox,
      provider,
      home,
      enqueue,
      jobs,
      stop,
      call,
      boot,
      staleRead,
    };
  }

  it.each([
    { cohort: "a hosted unpaid trial", pending: true },
    { cohort: "a paid account", status: "active", pending: false },
    { cohort: "an account that previously paid", previouslyPaid: true, pending: false },
    { cohort: "a paid order with a stale account", paidOrder: true, pending: false },
    { cohort: "a self-hosted account", selfHosted: true, pending: false },
    { cohort: "a customer-owned provider", ownConnection: true, pending: false },
  ])("stops $cohort while an upload finishes after the checkpoint", async (scenario) => {
    const commerce = join(dataDir, "trial-stop-commerce.json");
    const resources = { computerAllowanceCents: 100, computerHours: 10, storageGB: 1 };
    await writeFile(
      commerce,
      JSON.stringify({
        benefits: [],
        prepaid: {
          trial: { ...resources, days: 10, referralDays: 1, idleMachineDays: 4 },
          standard: { ...resources, monthlyVnd: 200 },
          pro: { ...resources, monthlyVnd: 400 },
        },
      }),
    );
    vi.stubEnv("COMMERCE_CONFIG_PATH", commerce);
    vi.stubEnv("VNBOT_HOSTED_ACCOUNT_SERVICES", scenario.selfHosted ? "" : "1");
    vi.stubEnv("RAKAZO_DESKTOP_STACK_TOKEN", "");
    try {
      const { id, bot, computer, provider, home, call, stop, boot } = await runningComputer(
        emulatedInstabox(),
      );
      const endsAt = new Date(Date.now() + DAY_MS);
      await system.billingAccount.create({
        data: {
          organizationId: id,
          customerId: `trial-stop-${id}`,
          prepaid: true,
          status: scenario.status ?? "trialing",
          paidAt: scenario.previouslyPaid ? new Date() : null,
          trialEndsAt: endsAt,
          currentPeriodEndsAt: endsAt,
        },
      });
      if (scenario.paidOrder) {
        await system.billingOrder.create({
          data: {
            organizationId: id,
            orderCode: id,
            status: "paid",
            amountMinor: 100,
            currency: "vnd",
            tier: "standard",
            interval: "month",
            expiresAt: endsAt,
          },
        });
      }
      await system.computer.update({
        where: { id: computer.id },
        data: {
          ownConnection: scenario.ownConnection ?? false,
          controlHolder: "user",
          controlBotId: bot.id,
          controlUserId: id,
          controlLeaseId: randomUUID(),
          controlLeaseExpiresAt: endsAt,
        },
      });
      const entered = deferred<void>();
      const release = deferred<void>();
      const write = provider.writeFile.bind(provider);
      vi.spyOn(provider, "writeFile").mockImplementationOnce(async (ref, file, context) => {
        entered.resolve();
        await release.promise;
        return write(ref, file, context);
      });
      const path = "late.txt";
      const upload = call("uploadFile", { path, contentBase64: "dGVzdA==" });
      const providerStop = provider.stop.bind(provider);
      vi.spyOn(provider, "stop").mockImplementationOnce(async (ref, context, options) => {
        release.resolve();
        expect(await (await upload)?.json()).toEqual({ json: { ok: true } });
        return providerStop(ref, context, options);
      });
      try {
        await Promise.race([entered.promise, upload]);
        expect(await stop()).toBe(200);
        const row = await system.computer.findUniqueOrThrow({ where: { id: computer.id } });
        expect(row).toMatchObject({
          state: "stopped",
          providerRef: expect.any(String),
          homeBackupPendingAt: scenario.pending ? expect.any(Date) : null,
        });
        const context = {
          spaceId: id,
          userId: id,
          operationId: "fixture",
          traceId: "fixture",
          signal: new AbortController().signal,
        };
        const storedPath = resolveBotUploadPath("team", bot.id, path);
        await expect(home.readFile(row.homeKey, storedPath, context)).rejects.toMatchObject({
          code: "ENOENT",
        });
        if (scenario.pending) {
          const resumed = await boot();
          expect(resumed.providerRef).toBe(row.providerRef);
          expect(await provider.readFile(resumed, storedPath, context)).toEqual(
            new Uint8Array([116, 101, 115, 116]),
          );
        }
      } finally {
        release.resolve();
        await upload;
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each([
    { when: "its save fails", saveError: new Error("export failed"), stops: false },
    {
      when: "the provider puts its stop off",
      stopError: new SandboxRateLimitError({ retryAfterMs: DAY_MS }),
      stops: true,
    },
  ])("keeps a computer running, slept when idle and metered when $when", async (failure) => {
    const { computer, sandbox, enqueue, jobs, stop } = await runningComputer();
    sandbox.saveError = failure.saveError;
    sandbox.stopError = failure.stopError;
    enqueue.mockClear();
    const startedAt = Date.now();

    expect(await stop()).toBe(500);

    expect(sandbox.stopped).toHaveBeenCalledTimes(failure.stops ? 1 : 0);
    expect(await system.computer.findUniqueOrThrow({ where: { id: computer.id } })).toMatchObject({
      state: "running",
      providerRef: expect.any(String),
    });
    // Not before the provider said it takes requests again.
    const check = enqueue.mock.calls[0]?.[0];
    expect(check).toMatchObject({ name: "computer.sleep", payload: { computerId: computer.id } });
    expect((check?.availableAt?.getTime() ?? 0) >= startedAt + DAY_MS).toBe(failure.stops);
    await runAsSystem("test reconcile", () => reconcileComputerRuns(system));
    expect(
      await system.computerRun.count({ where: { computerId: computer.id, endedAt: null } }),
    ).toBe(1);
    enqueue.mockClear();
    await runAsSystem("test sweep", () => createIdleComputerSweeper({ prisma: system, jobs })());
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ name: "computer.sleep", payload: { computerId: computer.id } }),
    );
  });

  it.each([
    { from: "stopped", stopError: undefined, status: 200, state: "stopped" },
    { from: "suspended", stopError: new SandboxRateLimitError(), status: 500, state: "suspended" },
    {
      from: "suspended",
      stopError: new Error("Boat refused the stop"),
      status: 500,
      state: "error",
    },
  ])("stops a $from computer without waking it to save it (ends $state)", async (outcome) => {
    const { computer, sandbox, stop } = await runningComputer();
    await system.computer.update({ where: { id: computer.id }, data: { state: outcome.from } });
    sandbox.stopError = outcome.stopError;

    expect(await stop()).toBe(outcome.status);

    expect(sandbox.exported).not.toHaveBeenCalled();
    expect(sandbox.stopped).toHaveBeenCalledOnce();
    expect(await system.computer.findUniqueOrThrow({ where: { id: computer.id } })).toMatchObject({
      state: outcome.state,
    });
  });

  it.each([
    { when: "damaged", saveError: new SandboxDamagedError(), restorePending: false, exports: 1 },
    { when: "half restored", saveError: undefined, restorePending: true, exports: 0 },
  ])("stops an errored $when computer that is still up", async (row) => {
    const { computer, sandbox, stop } = await runningComputer();
    await system.computer.update({
      where: { id: computer.id },
      data: { state: "error", restorePending: row.restorePending },
    });
    sandbox.saveError = row.saveError;

    expect(await stop()).toBe(200);

    expect(sandbox.exported).toHaveBeenCalledTimes(row.exports);
    expect(sandbox.stopped).toHaveBeenCalledExactlyOnceWith(
      row.saveError ? { discardUnsaved: true } : undefined,
    );
    expect(await system.computer.findUniqueOrThrow({ where: { id: computer.id } })).toMatchObject({
      state: "stopped",
    });
  });

  it("refuses a Stop whose computer started after it was read", async () => {
    const { computer, sandbox, stop, boot, staleRead } = await runningComputer();
    await system.computer.update({ where: { id: computer.id }, data: { state: "suspended" } });
    staleRead(boot);

    expect(await stop()).toBe(409);

    expect(sandbox.stopped).not.toHaveBeenCalled();
    expect(await system.computer.findUniqueOrThrow({ where: { id: computer.id } })).toMatchObject({
      state: "running",
    });
  });

  it.each([
    { chat: "a private chat", conversationMode: "private", status: 200, state: "stopped" },
    { chat: "a shared chat", conversationMode: "shared", status: 409, state: "running" },
  ])("lets Stop pass another bot's run in $chat only when that chat is private", async (row) => {
    const { id, computer, stop } = await runningComputer();
    const other = await system.bot.create({
      data: {
        spaceId: id,
        userId: id,
        name: "Other",
        color: "test",
        computerId: computer.id,
        conversationMode: row.conversationMode,
      },
    });
    const thread = await system.thread.create({
      data:
        row.conversationMode === "private"
          ? { spaceId: id, userId: id, memberBotId: other.id, memberUserId: id }
          : { spaceId: id, userId: id, botId: other.id },
    });
    const task = await system.task.create({
      data: {
        spaceId: id,
        botId: other.id,
        threadId: thread.id,
        userId: id,
        prompt: "Hi",
        status: "running",
      },
    });
    await system.run.create({
      data: {
        spaceId: id,
        botId: other.id,
        threadId: thread.id,
        taskId: task.id,
        userId: id,
        status: "running",
        trigger: "message",
      },
    });

    expect(await stop()).toBe(row.status);

    expect(await system.computer.findUniqueOrThrow({ where: { id: computer.id } })).toMatchObject({
      state: row.state,
    });
  });

  it("still marks a computer errored when the provider fails its stop", async () => {
    const { computer, sandbox, stop } = await runningComputer();
    sandbox.stopError = new Error("Boat refused the stop");

    expect(await stop()).toBe(500);

    expect(sandbox.stopped).toHaveBeenCalledOnce();
    expect(await system.computer.findUniqueOrThrow({ where: { id: computer.id } })).toMatchObject({
      state: "error",
    });
  });
});
