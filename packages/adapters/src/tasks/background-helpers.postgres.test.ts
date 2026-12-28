import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { SandboxProvider } from "@rakazo/adapter-kit";
import type { MessageBlock } from "@rakazo/contracts";
import { MCP_APP_MIME_TYPE } from "@rakazo/contracts";
import { BACKGROUND_HELPER_TRIGGER, stuckWorkStatusMessages } from "@rakazo/core";
import {
  asSystem,
  createDb,
  createThreadEvents,
  createThreadMessage,
  expireStuckRun,
  provisionMessagingIdentity,
  runAsSystem,
  storedMessageBlocks,
} from "@rakazo/db";
import { afterAll, describe, expect, it, vi } from "vitest";
import { fakeJobs } from "../phone-calls/phone-call.test-support.js";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import { claimRunAttempt, holdRun, releaseRunHold } from "../runs/lifecycle/run-attempt.js";
import { loadRunOrigin } from "../runs/lifecycle/run-origin.js";
import { cancelThreadRuns, finishThreadStop } from "../runs/lifecycle/thread-stop.js";
import { createJobReconciler } from "../runs/wakeups/job-reconciler.js";
import { createArtifactStore } from "../storage/artifact-store-factory.js";
import { storeMcpAppHtml } from "../storage/thread-artifacts.js";
import { releaseHelperReport, returnHelperOutcome } from "./background-helpers.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("a helper's widgets and cards in its parent chat (PostgreSQL)", () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "rakazo-helper-widgets-"));
  const db = createDb(databaseUrl!);
  const system = asSystem(db.prisma);
  const artifacts = createArtifactStore(dataDir, db.prisma, {});
  afterAll(async () => {
    await db.pool.end();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const provision = (name: string) =>
    runAsSystem("helper widgets fixture", () =>
      provisionMessagingIdentity(db.prisma, {
        provider: "email",
        address: `${name}-${randomUUID()}@example.test`,
      }),
    );
  type Identity = Awaited<ReturnType<typeof provision>>;

  /** A helper the bot started from `parentThreadId`, its card there and its own thread. */
  async function helper(
    me: Identity,
    parentThreadId: string,
    delegatedFromRunId?: string,
    name = "scout",
  ) {
    return runAsSystem("helper widgets fixture", async () => {
      const card = await createThreadMessage(db.prisma, {
        threadId: parentThreadId,
        botId: me.botId,
        role: "bot",
        blocks: [{ kind: "subagent", agentId: randomUUID(), name, task: "t", status: "running" }],
      });
      const thread = await system.thread.create({
        data: { spaceId: me.spaceId, userId: me.userId, helperBotId: me.botId },
      });
      const task = await system.task.create({
        data: {
          spaceId: me.spaceId,
          botId: me.botId,
          userId: me.userId,
          threadId: thread.id,
          prompt: "t",
          status: "running",
        },
      });
      const run = await system.run.create({
        data: {
          spaceId: me.spaceId,
          botId: me.botId,
          userId: me.userId,
          threadId: thread.id,
          taskId: task.id,
          status: "running",
          trigger: BACKGROUND_HELPER_TRIGGER,
          delegatedFromRunId,
          sourceMessageId: card.id,
        },
      });
      return { run, threadId: thread.id };
    });
  }

  const post = (me: Identity, h: Awaited<ReturnType<typeof helper>>, blocks: MessageBlock[]) =>
    runAsSystem("helper widgets fixture", () =>
      createThreadMessage(db.prisma, {
        threadId: h.threadId,
        botId: me.botId,
        role: "bot",
        runId: h.run.id,
        blocks,
      }),
    );

  /** Ends the helper and returns what its parent chat was shown. */
  async function finish(
    h: Awaited<ReturnType<typeof helper>>,
    status: "completed" | "stopped" = "completed",
  ) {
    return runAsSystem("helper widgets fixture", async () => {
      await system.run.update({
        where: { id: h.run.id },
        data: { status: status === "stopped" ? "cancelled" : "completed" },
      });
      await returnHelperOutcome(
        { prisma: db.prisma, events: { notify: vi.fn(async () => undefined) }, jobs: fakeJobs() },
        { ...h.run, sourceMessageId: h.run.sourceMessageId },
        { status, text: "done" },
      );
      const wake = await system.run.findFirst({ where: { delegatedFromRunId: h.run.id } });
      if (!wake) return null;
      const messages = await system.message.findMany({
        where: { runId: wake.id },
        orderBy: { seq: "asc" },
        select: { id: true, blocks: true },
      });
      return messages.flatMap((message) => storedMessageBlocks(message));
    });
  }

  const widget = (me: Identity, runId: string, html: string, groupId?: string) =>
    runAsSystem("helper widgets fixture", () =>
      storeMcpAppHtml(
        { prisma: db.prisma, artifacts },
        {
          spaceId: me.spaceId,
          userId: me.userId,
          botId: me.botId,
          groupId,
          runId,
          server: "CRM",
          html,
          operationId: randomUUID(),
        },
      ),
    );
  const app = (artifactId: string): MessageBlock => ({
    kind: "app",
    artifactId,
    server: "CRM",
    tool: "account",
    toolArguments: {},
    toolResult: {},
  });
  const page = (
    me: Identity,
    data: { groupId?: string; botId?: string; memberUserId?: string } = {},
  ) =>
    system.page.create({
      data: {
        spaceId: me.spaceId,
        userId: me.userId,
        botId: data.botId ?? me.botId,
        groupId: data.groupId,
        memberUserId: data.memberUserId,
        title: "Plan",
      },
    });
  const products: MessageBlock = {
    kind: "products",
    items: [{ title: "Kettle", images: ["https://images.example.test/kettle.png"] }],
  };
  const chart: MessageBlock = { kind: "chart", name: "Results", spec: {}, data: [] };

  async function batch(names: string[]) {
    const me = await provision("report");
    const { spaceId, botId, userId, threadId } = me;
    const scope = { spaceId, botId, userId, threadId };
    const message = await createThreadMessage(system, {
      threadId,
      role: "user",
      authorUserId: userId,
      blocks: [{ kind: "text", text: "Compare the options" }],
    });
    const task = await system.task.create({
      data: { ...scope, prompt: "Compare", status: "completed" },
    });
    const parent = await system.run.create({
      data: {
        ...scope,
        taskId: task.id,
        trigger: "user",
        status: "completed",
        sourceMessageId: message.id,
      },
    });
    const helpers: Awaited<ReturnType<typeof helper>>[] = [];
    for (const name of names) helpers.push(await helper(me, threadId, parent.id, name));
    const deps = { prisma: db.prisma, events: createThreadEvents(db.prisma), jobs: fakeJobs() };
    const reports = () =>
      system.run.findMany({
        where: { threadId, trigger: "helper_result" },
        include: { task: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
    const deliver = (index: number, status: "completed" | "failed" | "stopped" = "completed") =>
      runAsSystem("return helper report", async () => {
        const { run } = helpers[index]!;
        await system.run.update({
          where: { id: run.id },
          data: { status: status === "stopped" ? "cancelled" : status },
        });
        await returnHelperOutcome(deps, run, { status, text: `finding-${index}` });
      });
    const stop = (cardId?: string) =>
      runAsSystem("stop chat or helper", async () => {
        const target = { kind: "bot" as const, botId, threadId };
        const stopped = await system.$transaction(cancelThreadRuns(me, target, undefined, cardId));
        await finishThreadStop({ ...deps, sandbox: {} as SandboxProvider }, me, target, stopped);
      });
    return { me, helpers, deps, parent, reports, deliver, stop };
  }

  it.each([[0], [0, 1], [1, 0], [1, 2, 0], [2, 0, 1]].map((order) => ({ order })))(
    "settles cards in order $order and wakes once in delegation order",
    async ({ order }) => {
      const { helpers, deps, reports, deliver, parent } = await batch(
        order.map((_, i) => `scout-${i}`),
      );
      for (const index of order) {
        expect(await reports()).toHaveLength(0);
        await deliver(index);
        const card = await system.message.findUniqueOrThrow({
          where: { id: helpers[index]!.run.sourceMessageId! },
        });
        expect(storedMessageBlocks(card)).toMatchObject([
          { status: "completed", result: `finding-${index}` },
        ]);
      }
      const rows = await reports();
      expect(rows).toHaveLength(1);
      const wake = rows[0]!;
      expect(wake.task.prompt.match(/finding-\d/g)).toEqual(helpers.map((_, i) => `finding-${i}`));
      expect(deps.jobs.enqueue).toHaveBeenCalledOnce();
      const origin = await loadRunOrigin(system, wake);
      expect(origin?.id).toBe(parent.id);
      expect(origin?.reportedHelperIds?.sort()).toEqual(helpers.map(({ run }) => run.id).sort());
    },
  );

  it.each(["before", "after"])(
    "releases ready results when approval starts %s completion",
    async (when) => {
      const { me, helpers, parent, deps, reports, deliver } = await batch(["ready", "approval"]);
      const { run } = helpers[1]!;
      if (when === "after") await deliver(0);
      expect(await reports()).toHaveLength(0);
      await runAsSystem("pause helper for approval", async () => {
        const leaseOwner = "worker";
        await system.run.update({ where: { id: run.id }, data: { leaseOwner } });
        const attempt = await system.attempt.create({
          data: { runId: run.id, fence: run.leaseFence, status: "running" },
        });
        expect(
          await deps.events.pauseRunForInput({
            runId: run.id,
            botId: me.botId,
            spaceId: me.spaceId,
            requestThreadId: me.threadId,
            threadId: run.threadId,
            attemptId: attempt.id,
            leaseOwner,
            leaseFence: run.leaseFence,
            blocks: [
              { kind: "ask", text: "Send?", approvalEffectId: "approval", status: "pending" },
            ],
          }),
        ).toBeTruthy();
        await releaseHelperReport(deps, parent.id);
      });
      if (when === "before") await deliver(0);
      const ready = await reports();
      expect(ready).toHaveLength(1);
      expect(ready[0]!.task.prompt).toContain("finding-0");
      await deliver(1);
      const all = await reports();
      expect(all).toHaveLength(2);
      const resumed = all.find(({ id }) => id !== ready[0]!.id)!;
      expect(resumed.task.prompt).toContain("finding-1");
      expect(resumed.task.prompt).not.toContain("finding-0");
    },
  );

  it("releases the report on a screen takeover and attributes it to the helper that answered privately", async () => {
    const { me, helpers, reports, deliver, deps } = await batch(["first", "second", "screen"]);
    await post(me, helpers[1]!, [
      { kind: "ask", text: "Where?", status: "answered", answer: "Here" },
    ]);
    await deliver(0);
    await deliver(1);
    expect(await reports()).toHaveLength(0);
    await runAsSystem("shut down during screen takeover", async () => {
      const run = await system.run.update({
        where: { id: helpers[2]!.run.id },
        data: { status: "queued" },
      });
      const shutdown = new AbortController();
      const executor = {
        ...deps,
        secrets: [],
        shutdownSignal: shutdown.signal,
      } as unknown as ExecutorDeps;
      const claim = await claimRunAttempt(
        executor,
        { ...run, sourceMessage: null, routine: null },
        "worker",
      );
      const hold = holdRun(executor, claim!);
      hold.takeover.heldForTakeover = true;
      shutdown.abort();
      await releaseRunHold(hold, vi.fn());
      expect((await system.run.findUniqueOrThrow({ where: { id: run.id } })).status).toBe(
        "waiting_takeover",
      );
    });
    const rows = await reports();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.delegatedFromRunId).toBe(helpers[1]!.run.id);
    expect(rows[0]!.task.prompt.match(/finding-\d/g)).toEqual(["finding-0", "finding-1"]);
  });

  it.each([false, true])(
    "prefers a live origin over an expired helper unless it answered privately (%s)",
    async (answeredPrivately) => {
      const { me, parent, helpers, deps, deliver, reports } = await batch(["expired", "ready"]);
      if (answeredPrivately)
        await post(me, helpers[0]!, [
          { kind: "ask", text: "Where?", status: "answered", answer: "Here" },
        ]);
      const { run } = helpers[0]!;
      const error = stuckWorkStatusMessages()[0]!;
      await system.run.update({ where: { id: run.id }, data: { status: "cancelled", error } });
      await runAsSystem("return expired helper", () =>
        returnHelperOutcome(deps, run, { status: "failed", text: error }),
      );
      await deliver(1);
      const rows = await reports();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.task.prompt).toContain('from="expired" status="failed"');
      expect(rows[0]!.delegatedFromRunId).toBe(helpers[answeredPrivately ? 0 : 1]!.run.id);
      expect((await loadRunOrigin(system, rows[0]!))?.id).toBe(parent.id);
    },
  );

  it("a stop releases the ready report and never contributes its own work", async () => {
    const { reports, deliver, stop, helpers, deps } = await batch(["ready", "stopped"]);
    await deliver(0);
    expect(await reports()).toHaveLength(0);
    await stop(helpers[1]!.run.sourceMessageId!);
    expect(deps.jobs.enqueue).toHaveBeenCalledOnce();
    const rows = await reports();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.task.prompt).toContain("finding-0");
    expect(rows[0]!.task.prompt).not.toContain("finding-1");
  });

  it.each(["chat", "parent", "expiry"])(
    "drops held results and attachments on %s cancellation",
    async (kind) => {
      const { me, helpers, deps, parent, deliver, stop, reports } = await batch([
        "ready",
        "working",
      ]);
      const { threadId } = me;
      await post(me, helpers[0]!, [chart]);
      if (kind !== "chat")
        await system.run.update({ where: { id: parent.id }, data: { status: "running" } });
      await deliver(0);
      const held = () =>
        system.run.count({ where: { delegatedFromRunId: parent.id, helperReport: "pending" } });
      expect(await held()).toBe(1);
      if (kind === "chat") await stop();
      else {
        if (kind === "expiry") {
          const queued = await system.run.update({
            where: { id: parent.id },
            data: { status: "queued" },
          });
          expect(
            await system.$transaction((tx) =>
              expireStuckRun(tx, {
                threadId,
                runId: parent.id,
                status: "queued",
                updatedAt: queued.updatedAt,
                now: new Date(),
              }),
            ),
          ).toBeTruthy();
        } else await system.run.update({ where: { id: parent.id }, data: { status: "cancelled" } });
        await runAsSystem("release on cancellation", () => releaseHelperReport(deps, parent.id));
        expect(await held()).toBe(0);
        await deliver(1);
      }
      await runAsSystem("recover after stop", () => releaseHelperReport(deps, parent.id));
      expect(await held()).toBe(0);
      expect(await reports()).toHaveLength(0);
      expect(deps.jobs.enqueue).not.toHaveBeenCalled();
      const chat = await system.message.findMany({ where: { threadId } });
      expect(chat.flatMap(storedMessageBlocks)).not.toContainEqual(chart);
    },
  );

  it("settles without posting when Stop lands between completion and the worker returning its card", async () => {
    const { me, helpers, reports, stop, deliver, deps } = await batch(["ready", "finishing"]);
    await deliver(0);
    const last = helpers[1]!;
    await post(me, last, [chart]);
    await system.run.update({ where: { id: last.run.id }, data: { status: "completed" } });
    await stop();
    await runAsSystem("late delivery after stop", () =>
      returnHelperOutcome(deps, last.run, { status: "completed", text: "finished" }),
    );
    expect(await reports()).toHaveLength(0);
    expect(deps.jobs.enqueue).not.toHaveBeenCalled();
    const card = await system.message.findUniqueOrThrow({
      where: { id: last.run.sourceMessageId! },
    });
    expect(storedMessageBlocks(card)).toMatchObject([{ status: "completed", result: "finished" }]);
    expect(
      (await system.run.findUniqueOrThrow({ where: { id: last.run.id } })).helperReport,
    ).toBeNull();
  });

  it("keeps a delegation when a typed answer retires the waiting parent", async () => {
    const { me, parent, reports, deliver } = await batch(["ready"]);
    await createThreadMessage(system, {
      threadId: me.threadId,
      botId: me.botId,
      runId: parent.id,
      role: "bot",
      blocks: [
        {
          kind: "ask",
          text: "Which?",
          status: "answered",
          answer: "Both",
          answerMessageId: randomUUID(),
        },
      ],
    });
    await system.run.update({ where: { id: parent.id }, data: { status: "cancelled" } });
    await deliver(0);
    const [report] = await reports();
    expect((await loadRunOrigin(system, report!))?.id).toBe(parent.id);
  });

  it.each(["deleted", "unreadable", "running", "invalid"])(
    "discards only the %s settled card, including its attachments, on replay",
    async (kind) => {
      const { me, helpers, parent, deps, reports, deliver } = await batch([
        "broken",
        "ready",
        "last",
      ]);
      const broken = helpers[0]!;
      const id = broken.run.sourceMessageId!;
      await post(me, broken, [chart]);
      await post(me, helpers[1]!, [products]);
      await deliver(0);
      await deliver(1);
      if (kind === "deleted") await system.message.delete({ where: { id } });
      else
        await system.message.update({
          where: { id },
          data: {
            blocks:
              kind === "unreadable"
                ? [false]
                : [
                    {
                      kind: "subagent",
                      name: "broken",
                      agentId: "broken",
                      task: "t",
                      status: kind === "running" ? "running" : "completed",
                      result: kind === "invalid" ? 42 : "stale",
                    },
                  ],
          },
        });
      await deliver(2);
      await runAsSystem("replay after broken card", () => releaseHelperReport(deps, parent.id));
      const rows = await reports();
      expect(rows).toHaveLength(1);
      const report = rows[0]!;
      expect(report.task.prompt.match(/finding-\d/g)).toEqual(["finding-1", "finding-2"]);
      expect(report.delegatedFromRunId).toBe(helpers[1]!.run.id);
      expect(
        (await system.run.findUniqueOrThrow({ where: { id: broken.run.id } })).helperReport,
      ).toBeNull();
      expect(
        (await system.message.findMany({ where: { runId: report.id } })).flatMap(
          storedMessageBlocks,
        ),
      ).toEqual([products]);
      expect(deps.jobs.enqueue).toHaveBeenCalledOnce();
    },
  );

  it("brings a failure, every helper's late reply and shown cards into the joint turn", async () => {
    const { helpers, me, reports, deliver } = await batch(["failed", "ready"]);
    for (const [index, h] of helpers.entries()) {
      await post(me, h, [index ? chart : products]);
      const message = await createThreadMessage(system, {
        threadId: me.threadId,
        authorUserId: me.userId,
        role: "user",
        replyToMessageId: h.run.sourceMessageId!,
        blocks: [{ kind: "text", text: "Include details" }],
      });
      await system.steeringMessage.create({
        data: {
          botId: me.botId,
          userId: me.userId,
          runId: h.run.id,
          messageId: message.id,
          claimedAt: index ? null : new Date(),
        },
      });
    }
    await deliver(0, "failed");
    await deliver(1);
    const rows = await reports();
    expect(rows).toHaveLength(1);
    const wake = rows[0]!;
    expect(wake.task.prompt).toContain('from="failed" status="failed">\nfinding-0');
    expect(wake.task.prompt).toContain('from="ready" status="completed">\nfinding-1');
    expect(await system.steeringMessage.count({ where: { runId: wake.id, claimedAt: null } })).toBe(
      2,
    );
    const shown = await system.message.findMany({ where: { runId: wake.id } });
    expect(shown.flatMap(storedMessageBlocks)).toEqual(expect.arrayContaining([products, chart]));
  });

  it("serializes concurrent deliveries and replays before and after the joint commit", async () => {
    const { reports, deliver, deps } = await batch(["first", "second", "third"]);
    await Promise.all([deliver(0), deliver(0)]);
    expect(await reports()).toHaveLength(0);
    await Promise.all([deliver(1), deliver(2), deliver(2)]);
    await deliver(0);
    const rows = await reports();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.task.prompt.match(/finding-\d/g)).toEqual([
      "finding-0",
      "finding-1",
      "finding-2",
    ]);
    expect(deps.jobs.enqueue).toHaveBeenCalledOnce();
  });

  it("recovers a held card after the previous worker separately returned the last sibling", async () => {
    const { reports, deliver, deps, helpers } = await batch(["first", "second"]);
    await deliver(0);
    expect(await reports()).toHaveLength(0);
    await system.run.update({
      where: { id: helpers[1]!.run.id },
      data: { status: "completed", botOutcomeReturnedAt: new Date() },
    });
    const recovery = createJobReconciler(deps);
    await recovery.reconcileOnce();
    await deliver(1);
    const rows = await reports();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.task.prompt.match(/finding-\d/g)).toEqual(["finding-0"]);
    deps.jobs.enqueue.mockClear();
    await recovery.reconcileOnce();
    expect(deps.jobs.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ payload: { runId: rows[0]!.id } }),
    );
    expect(await reports()).toHaveLength(1);
  });

  it("leaves a new user turn free while a report waits and keeps its own original request", async () => {
    const { me, reports, parent, deps, deliver } = await batch(["first", "second"]);
    await deliver(0);
    const text = "A different question";
    const sent = await runAsSystem("send during delegation", () =>
      deps.events.sendUserMessage({
        botId: me.botId,
        spaceId: me.spaceId,
        userId: me.userId,
        threadId: me.threadId,
        authorUserId: me.userId,
        prompt: text,
        trigger: "user",
        blocks: [{ kind: "text", text }],
      }),
    );
    expect(sent.runId).toBeTruthy();
    expect(await reports()).toHaveLength(0);
    await deliver(1);
    const rows = await reports();
    expect(rows).toHaveLength(1);
    expect((await loadRunOrigin(system, rows[0]!))?.id).toBe(parent.id);
  });

  it("holds even a fast first result until its parent finishes starting helpers", async () => {
    const { parent, deps, reports, deliver } = await batch(["fast"]);
    await system.run.update({ where: { id: parent.id }, data: { status: "running" } });
    await deliver(0);
    expect(await reports()).toHaveLength(0);
    await system.run.update({ where: { id: parent.id }, data: { status: "completed" } });
    await runAsSystem("release on parent completion", () => releaseHelperReport(deps, parent.id));
    expect(await reports()).toHaveLength(1);
  });

  it.each(["archive", "depart", "clear"])("discards held work after %s", async (action) => {
    const { me, parent, deps, reports, deliver } = await batch(["ready", "other"]);
    await deliver(0);
    if (action === "archive")
      await system.bot.update({ where: { id: me.botId }, data: { archivedAt: new Date() } });
    if (action === "depart")
      await system.spaceMember.deleteMany({ where: { userId: me.userId, spaceId: me.spaceId } });
    if (action === "clear") await system.message.deleteMany({ where: { threadId: me.threadId } });
    await deliver(1);
    await runAsSystem("replay after removal", () => releaseHelperReport(deps, parent.id));
    expect(await reports()).toHaveLength(0);
    expect(
      await system.run.count({ where: { delegatedFromRunId: parent.id, helperReport: "pending" } }),
    ).toBe(0);
  });

  it("hands a reply arriving after the last helper turn to that helper's result", async () => {
    const me = await provision("late-reply");
    const h = await helper(me, me.threadId);
    const message = await createThreadMessage(system, {
      threadId: me.threadId,
      authorUserId: me.userId,
      role: "user",
      replyToMessageId: h.run.sourceMessageId!,
      blocks: [{ kind: "text", text: "For twelve" }],
    });
    const steering = await system.steeringMessage.create({
      data: { botId: me.botId, userId: me.userId, runId: h.run.id, messageId: message.id },
    });
    await finish(h);
    const pending = await system.steeringMessage.findUniqueOrThrow({
      where: { id: steering.id },
      include: { run: true },
    });
    expect(pending.run).toMatchObject({ trigger: "helper_result", delegatedFromRunId: h.run.id });
  });

  it("shows the parent chat its widgets, cards and latest page, never its private text", async () => {
    const me = await provision("helper-widgets");
    const first = await helper(me, me.threadId);
    const html = "<html>Account</html>";
    const artifactId = await widget(me, first.run.id, html);
    const plan = await page(me);
    const v1: MessageBlock = { kind: "page", pageId: plan.id, version: 1, title: "Plan" };
    const v2: MessageBlock = { kind: "page", pageId: plan.id, version: 2, title: "Plan" };
    await post(me, first, [{ kind: "text", text: "private notes" }, app(artifactId)]);
    await post(me, first, [
      v1,
      products,
      { kind: "steps", steps: [{ label: "Searched", count: 1 }] },
    ]);
    await post(me, first, [chart, v2]);

    expect(await finish(first)).toEqual([app(artifactId), products, chart, v2]);

    // Identical widget HTML is stored once, so a later helper shows the earlier run's artifact.
    const second = await helper(me, me.threadId);
    expect(await widget(me, second.run.id, html)).toBe(artifactId);
    await post(me, second, [app(artifactId)]);
    expect(await finish(second)).toEqual([app(artifactId)]);
  });

  it("shows a page's newest version even when an older card came after it", async () => {
    const me = await provision("helper-widgets-versions");
    const h = await helper(me, me.threadId);
    const plan = await page(me);
    const v1: MessageBlock = { kind: "page", pageId: plan.id, version: 1, title: "Plan" };
    const v2: MessageBlock = { kind: "page", pageId: plan.id, version: 2, title: "Plan" };
    await post(me, h, [v2]);
    await post(me, h, [v1]);

    expect(await finish(h)).toEqual([v2]);
  });

  it("shows a group chat the widget a helper filed under that group", async () => {
    const me = await provision("helper-widgets-group");
    const thread = await runAsSystem("helper widgets fixture", async () => {
      const group = await system.chatGroup.create({
        data: { spaceId: me.spaceId, userId: me.userId, name: "Team" },
      });
      await system.chatGroupMember.create({ data: { groupId: group.id, botId: me.botId } });
      return system.thread.create({
        data: { spaceId: me.spaceId, userId: me.userId, groupId: group.id },
      });
    });
    const h = await helper(me, thread.id);
    const artifactId = await widget(me, h.run.id, "<html>Group</html>", thread.groupId!);
    await post(me, h, [app(artifactId)]);

    expect(await finish(h)).toEqual([app(artifactId)]);
    await expect(
      system.artifact.findFirst({
        where: { id: artifactId, spaceId: me.spaceId, groupId: thread.groupId },
      }),
    ).resolves.not.toBeNull();
  });

  it("forwards no widget or page this bot did not make for this chat", async () => {
    const me = await provision("helper-widgets-reject");
    const stranger = await provision("helper-widgets-stranger");
    const h = await helper(me, me.threadId);
    const other = await system.bot.create({
      data: { userId: me.userId, spaceId: me.spaceId, color: "ink", name: "Other" },
    });
    const group = await system.chatGroup.create({
      data: { spaceId: me.spaceId, userId: me.userId, name: "Elsewhere" },
    });
    const file = (owner: Identity, data: { groupId?: string; botId?: string; mimeType?: string }) =>
      system.artifact.create({
        data: {
          spaceId: owner.spaceId,
          userId: owner.userId,
          botId: data.botId ?? owner.botId,
          groupId: data.groupId,
          name: "app.html",
          mimeType: data.mimeType ?? MCP_APP_MIME_TYPE,
          size: 1,
          hash: randomUUID(),
          storageKey: randomUUID(),
        },
      });
    const wrong = await Promise.all([
      file(me, { groupId: group.id }),
      file(stranger, {}),
      file(me, { botId: other.id }),
      file(me, { mimeType: "image/png" }),
    ]);
    const foreignPage = await page(stranger);
    await post(me, h, [
      ...wrong.map(({ id }) => app(id)),
      { kind: "page", pageId: foreignPage.id, version: 1, title: "Plan" },
      products,
    ]);

    expect(await finish(h)).toEqual([products]);
  });

  it("keeps a page made in a member's private chat out of the shared chat", async () => {
    const me = await provision("helper-widgets-private-page");
    const h = await helper(me, me.threadId);
    const privatePage = await page(me, { memberUserId: me.userId });
    await post(me, h, [
      { kind: "page", pageId: privatePage.id, version: 1, title: "Plan" },
      products,
    ]);

    expect(await finish(h)).toEqual([products]);
  });

  it("shows a page made in a member's private chat in that private chat", async () => {
    const me = await provision("helper-widgets-own-private-page");
    const privateChat = await system.thread.create({
      data: {
        spaceId: me.spaceId,
        userId: me.userId,
        memberBotId: me.botId,
        memberUserId: me.userId,
      },
    });
    const h = await helper(me, privateChat.id);
    const privatePage = await page(me, { memberUserId: me.userId });
    const card: MessageBlock = { kind: "page", pageId: privatePage.id, version: 1, title: "Plan" };
    await post(me, h, [card]);

    expect(await finish(h)).toEqual([card]);
  });

  it("forwards a member's widget only into its private parent chat", async () => {
    const me = await provision("helper-private-widget");
    const chat = await system.thread.create({
      data: {
        spaceId: me.spaceId,
        userId: me.userId,
        memberBotId: me.botId,
        memberUserId: me.userId,
      },
    });
    const privateHelper = await helper(me, chat.id);
    const block = app(await widget(me, privateHelper.run.id, "<html>Personal</html>"));
    await post(me, privateHelper, [block]);
    expect(await finish(privateHelper)).toEqual([block]);
    const shared = await helper(me, me.threadId);
    await post(me, shared, [block]);
    expect(await finish(shared)).toEqual([]);
  });

  it("shows nothing for a helper that was stopped", async () => {
    const me = await provision("helper-widgets-stopped");
    const h = await helper(me, me.threadId);
    await post(me, h, [app(await widget(me, h.run.id, "<html>Stopped</html>")), products]);

    expect(await finish(h, "stopped")).toBeNull();
  });
});
