// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { randomUUID } from "node:crypto";
import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { DEFAULT_CUSTOMER_CARE } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import {
  asSystem,
  createDb,
  createThreadEvents,
  provisionMessagingIdentity,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { KeylessHttpWebProvider } from "../../../providers/web/keyless-http/keyless-http-web.js";
import { createRunExecutor } from "../../../runs/executor/executor.js";
import { executorDeps, fakeRuntime } from "../../../runs/executor/executor.test-support.js";
import { TeamChat } from "../../team-chat/team-chat.js";

const url = process.env.DATABASE_URL;

/** A customer's run and the web, through the real executor, gate and page reader. */
describe.skipIf(process.env.VERIFY_DATABASE !== "1" || !url)(
  "a shop's customer and the web (PostgreSQL)",
  () => {
    let db: ReturnType<typeof createDb>;
    let system: PrismaClient;
    let owner: { userId: string; spaceId: string; botId: string; threadId: string };
    let teamChat: TeamChat;
    let conversation: { id: string; threadId: string };
    const jobs = { enqueue: vi.fn(), enqueueIn: vi.fn(), cancel: vi.fn(), cancelIn: vi.fn() };
    const notify = vi.fn(async (..._args: unknown[]) => undefined);
    const address = `customer-web-${randomUUID()}@example.test`;
    const requested: string[] = [];
    const web = new KeylessHttpWebProvider({
      resolveHostname: async () => [{ address: "93.184.216.34", family: 4 }],
      fetch: (async (input: string) => {
        requested.push(String(input));
        return new Response("Opening hours of the museum: 8 to 17.", {
          headers: { "content-type": "text/plain" },
        });
      }) as never,
    });

    async function ask(content: string, urls: string[]) {
      await system.externalMessage.create({
        data: {
          externalConversationId: conversation.id,
          providerEventId: randomUUID(),
          kind: "ambient",
          senderId: "77",
          senderName: "Lan",
          content,
          status: "observed",
        },
      });
      await teamChat.ambientJob(conversation.id);
      const run = await system.run.findFirstOrThrow({
        where: { threadId: conversation.threadId, status: "queued" },
        orderBy: { createdAt: "desc" },
      });
      const results: unknown[] = [];
      const executor = createRunExecutor(
        executorDeps({
          prisma: db.prisma,
          events: createThreadEvents(db.prisma),
          jobs,
          web,
          notifications: { send: notify },
          deploymentModelKey: "fixture-model-key",
          // A working approval model that agrees to everything it is shown.
          autoReview: {
            describe: () => ({ id: "fixture", capabilities: {} }),
            review: async () => ({ decision: "pass", reason: "fine" }),
          },
          runtime: fakeRuntime(async function* (next: AgentRunRequest) {
            for (const url of urls)
              results.push(
                await next.executeTool!(
                  url.startsWith("search:") ? "web_search" : "web_fetch",
                  url.startsWith("search:") ? { query: url.slice(7) } : { url },
                  `call-${randomUUID()}`,
                ).catch((error: unknown) => ({ error: String(error) })),
              );
            yield { type: "done" as const, text: "Done" };
          } as never),
          messaging: { hasIdentity: async () => false, customerChannels: async () => [] },
        }),
      );
      await runAsTenant(owner, () => executor.continueRun(run.id, "worker-1"));
      return { runId: run.id, results };
    }

    beforeAll(async () => {
      db = createDb(url!);
      system = asSystem(db.prisma);
      owner = await runAsSystem("customer web fixture", () =>
        provisionMessagingIdentity(db.prisma, { provider: "telegram", address }),
      );
      const { userId, spaceId, botId } = owner;
      await system.deploymentSettings.upsert({
        where: { id: "default" },
        create: { id: "default", defaultModelProvider: "openrouter", defaultModelId: "fixture" },
        update: { defaultModelProvider: "openrouter", defaultModelId: "fixture" },
      });
      teamChat = new TeamChat({
        prisma: system,
        events: createThreadEvents(system),
        jobs: jobs as never,
        ambientDebounceMs: 0,
      });
      await system.customerChannel.create({
        data: {
          provider: "telegram",
          workspaceId: `biz:${userId}`,
          spaceId,
          userId,
          care: { ...DEFAULT_CUSTOMER_CARE, guide: "A travel club" },
        },
      });
      expect(botId).toBeTruthy();
    });
    beforeEach(async () => {
      requested.length = 0;
      notify.mockClear();
      const { userId, spaceId, botId } = owner;
      const key = randomUUID();
      const workspaceId = `biz:${userId}`;
      const chat = await system.externalConversation.create({
        data: {
          provider: "telegram",
          workspaceId,
          externalKey: key,
          conversationId: `telegram:${workspaceId}:${key}`,
          displayName: "Lan",
          channelPaused: false,
          channelInboundAt: new Date(),
          spaceId,
          userId,
          botId,
        },
      });
      const thread = await system.thread.create({
        data: { spaceId, userId, externalConversationId: chat.id },
      });
      conversation = { id: chat.id, threadId: thread.id };
    });
    afterAll(async () => {
      if (owner) {
        await system.messagingIdentity.deleteMany({ where: { address } });
        await system.organization.deleteMany({ where: { id: owner.spaceId } });
        await system.user.deleteMany({ where: { id: owner.userId } });
      }
      await db?.prisma.$disconnect();
      await db?.pool.end();
    });

    it("opens no page for a customer, and finishes its answer instead of waiting for the owner", async () => {
      const { runId, results } = await ask("When does the museum open?", [
        "https://museum.example.com/hours",
      ]);
      const run = await system.run.findUniqueOrThrow({ where: { id: runId } });
      expect(run.status).toBe("completed");
      expect(
        notify.mock.calls.filter(([sent]) => (sent as { kind: string }).kind !== "completion"),
      ).toEqual([]);
      expect(results).toEqual([{ error: expect.any(String) }]);
      expect(requested).toEqual([]);
    });

    it("searches the web for a customer without asking anybody", async () => {
      const { runId } = await ask("When does the museum open?", ["search:museum hours"]);
      const run = await system.run.findUniqueOrThrow({ where: { id: runId } });
      expect(run.status).toBe("completed");
      expect(requested).toHaveLength(1);
    });
  },
);
