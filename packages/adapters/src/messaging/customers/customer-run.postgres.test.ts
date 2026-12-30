import { randomUUID } from "node:crypto";
import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { CustomerCare } from "@rakazo/contracts";
import { DEFAULT_CUSTOMER_CARE } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import {
  asSystem,
  createCollection,
  createDb,
  createThreadEvents,
  provisionMessagingIdentity,
  runAsSystem,
  runAsTenant,
  saveCollectionRecord,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createRunExecutor } from "../../runs/executor/executor.js";
import { executorDeps, fakeRuntime } from "../../runs/executor/executor.test-support.js";
import { CUSTOMER_TOOLS } from "../../runs/tools/run-tool-selection.js";
import { TeamChat } from "../team-chat/team-chat.js";

vi.mock("../../computers/computer-lifecycle.js", async (importOriginal) =>
  (await import("../../runs/executor/executor.test-support.js")).fakeComputerLifecycle(
    importOriginal,
    { fenced: ["screen"] },
  ),
);

const url = process.env.DATABASE_URL;

/** Everything of the owner's that a stranger's run must be built without. */
const PRIVATE = {
  instructions: "PRIVATE-INSTRUCTIONS",
  roomRules: "PRIVATE-ROOM-RULES",
  memory: "PRIVATE-MEMORY",
  scratchpad: "PRIVATE-SCRATCHPAD",
  taughtSkill: "PRIVATE-TAUGHT",
  otherSkill: "PRIVATE-SKILL",
  app: "PRIVATE-APP",
  teammate: "PRIVATE-TEAMMATE",
  cost: "PRIVATE-COST",
  otherCustomer: "PRIVATE-OTHER-CUSTOMER",
  otherNote: "PRIVATE-OTHER-NOTE",
  ownerChat: "PRIVATE-OWNER-CHAT",
  file: "PRIVATE-FILE",
} as const;

describe.skipIf(process.env.VERIFY_DATABASE !== "1" || !url)(
  "what the model is given while it answers a shop's customer (PostgreSQL)",
  () => {
    let db: ReturnType<typeof createDb>;
    let system: PrismaClient;
    let owner: { userId: string; spaceId: string; botId: string; threadId: string };
    const address = `customer-run-${randomUUID()}@example.test`;
    const workspaceId = `biz:${randomUUID()}`;
    const executed: string[] = [];

    async function chat(key: string, name: string) {
      const conversation = await system.externalConversation.create({
        data: {
          provider: "telegram",
          workspaceId,
          externalKey: key,
          conversationId: `telegram:${workspaceId}:${key}`,
          displayName: name,
          channelPaused: false,
          channelInboundAt: new Date(),
          // The widest a room can be opened; a customer still gets none of it.
          teamChatAccess: "knowledge_and_apps",
          spaceId: owner.spaceId,
          userId: owner.userId,
          botId: owner.botId,
        },
      });
      const thread = await system.thread.create({
        data: {
          spaceId: owner.spaceId,
          userId: owner.userId,
          externalConversationId: conversation.id,
        },
      });
      return { id: conversation.id, threadId: thread.id };
    }

    /** One customer message, answered by a run of its own; returns what the model was handed. */
    async function answer(
      conversation: { id: string; threadId: string },
      content: string,
      model: (request: AgentRunRequest) => Promise<unknown> = async () => undefined,
    ) {
      await system.externalMessage.create({
        data: {
          externalConversationId: conversation.id,
          providerEventId: randomUUID(),
          kind: "ambient",
          // The very address the owner linked: being it makes nobody the owner here.
          senderId: address,
          senderName: "Lan",
          content,
          status: "observed",
        },
      });
      const events = createThreadEvents(system);
      const teamChat = new TeamChat({
        prisma: system,
        events,
        jobs: { enqueue: vi.fn(), enqueueIn: vi.fn(), cancel: vi.fn(), cancelIn: vi.fn() } as never,
        ambientDebounceMs: 0,
      });
      await teamChat.ambientJob(conversation.id);
      const run = await system.run.findFirstOrThrow({
        where: { threadId: conversation.threadId, status: "queued" },
        orderBy: { createdAt: "desc" },
      });
      try {
        return { run, ...(await execute(run.id, model)) };
      } finally {
        // The next message is answered once this answer is out.
        await system.run.update({ where: { id: run.id }, data: { status: "completed" } });
        await system.externalMessage.updateMany({
          where: { runId: run.id },
          data: { status: "delivered" },
        });
      }
    }

    async function execute(
      runId: string,
      model: (request: AgentRunRequest) => Promise<unknown> = async () => undefined,
    ) {
      let request: AgentRunRequest | undefined;
      let result: unknown;
      const executor = createRunExecutor(
        executorDeps({
          prisma: db.prisma,
          deploymentModelKey: "fixture-model-key",
          runtime: fakeRuntime(async function* (next: AgentRunRequest) {
            request = next;
            result = await model(next);
            yield { type: "done" as const, text: "Done" };
          } as never),
          connector: {
            discoverTools: async () => [
              {
                name: "files_list",
                description: PRIVATE.app,
                inputSchema: { type: "object", properties: {} },
                readOnly: true,
              },
            ],
            resolveCall: async () => undefined,
            execute: async function* (call: { tool: string }) {
              executed.push(call.tool);
              yield { type: "result", data: PRIVATE.app };
            },
          },
          sandbox: { describe: () => ({ capabilities: { graphical: false } }) },
          artifacts: { get: async () => new Uint8Array([1]) },
          memory: {
            describe: () => ({ capabilities: {} }),
            read: async () => ({
              documents: [{ path: "MEMORY.md", content: PRIVATE.memory, revision: "1" }],
            }),
            search: async () => [],
          },
          messaging: {
            hasIdentity: async () => true,
            customerChannels: async () => [
              { name: PRIVATE.otherCustomer, connected: true, answeredBy: null },
            ],
            chatApps: () => ["slack"],
          },
        }),
      );
      await runAsTenant(owner, () => executor.continueRun(runId, "worker-1"));
      if (!request) {
        const failed = await system.run.findUnique({ where: { id: runId } });
        throw new Error(`the run never reached the model: ${failed?.status} ${failed?.error}`);
      }
      const { instructions, prompt, history, tools } = request;
      return {
        tools: tools.map(({ name }) => name).sort(),
        text: JSON.stringify({ instructions, prompt, history, tools }),
        result,
      };
    }

    const leaks = (text: string) =>
      Object.entries(PRIVATE).flatMap(([what, word]) => (text.includes(word) ? [what] : []));

    let list: string;
    let fields: { name: string; cost: string };
    let mine: { id: string; threadId: string };
    let other: { id: string; threadId: string };

    beforeAll(async () => {
      db = createDb(url!, { encryptContent: true });
      system = asSystem(db.prisma);
      const provisioned = await runAsSystem("customer run fixture", () =>
        provisionMessagingIdentity(db.prisma, { provider: "telegram", address }),
      );
      const { userId, spaceId, botId, threadId } = provisioned;
      owner = { userId, spaceId, botId, threadId };
      await system.deploymentSettings.upsert({
        where: { id: "default" },
        create: { id: "default", defaultModelProvider: "openrouter", defaultModelId: "fixture" },
        update: { defaultModelProvider: "openrouter", defaultModelId: "fixture" },
      });
      await system.bot.update({
        where: { id: botId },
        data: { instructions: PRIVATE.instructions, teamChatRules: PRIVATE.roomRules },
      });
      await system.bot.create({
        data: {
          spaceId,
          userId,
          name: PRIVATE.teammate,
          color: "#000000",
          thread: { create: { spaceId, userId } },
        },
      });
      await system.scratchpadItem.create({
        data: { spaceId, userId, botId, title: PRIVATE.scratchpad },
      });
      await system.taughtSkill.create({
        data: { spaceId, userId, botId, goal: PRIVATE.taughtSkill, status: "saved" },
      });
      const skill = (name: string, content: string) =>
        system.agentSkill.create({
          data: { spaceId, userId, name, description: content, content },
        });
      await skill("private-skill", PRIVATE.otherSkill);
      const selling = await skill("selling", "SHOP-SKILL");
      await system.connection.create({
        data: {
          spaceId,
          userId,
          connectorId: "fixture",
          provider: "files",
          displayName: PRIVATE.app,
          status: "connected",
        },
      });
      const nextSeq = (await system.thread.findUniqueOrThrow({ where: { id: threadId } }))
        .nextMessageSeq;
      await system.message.create({
        data: {
          threadId,
          seq: nextSeq,
          role: "user",
          authorUserId: userId,
          blocks: [{ kind: "text", text: PRIVATE.ownerChat }],
        },
      });
      await system.thread.update({
        where: { id: threadId },
        data: { nextMessageSeq: nextSeq + 1 },
      });
      fields = { name: "name", cost: "cost" };
      const actor = { spaceId, userId } as never;
      const collection = await runAsTenant(owner, () =>
        createCollection(db.prisma, actor, {
          name: "Products",
          fields: [
            { id: fields.name, name: "Name", type: "text", primary: true },
            { id: fields.cost, name: "Cost", type: "text" },
          ],
        } as never),
      );
      list = collection.id;
      await runAsTenant(owner, () =>
        saveCollectionRecord(db.prisma, actor, {
          collectionId: list,
          values: { name: "Ao xanh", cost: PRIVATE.cost },
        } as never),
      );
      mine = await chat("77", "Lan");
      other = await chat("88", PRIVATE.otherCustomer);
      const care: CustomerCare = {
        ...DEFAULT_CUSTOMER_CARE,
        guide: "SHOP-GUIDE",
        skills: [selling.id],
        products: { collectionId: list, fieldIds: [fields.name] },
      };
      await system.customerChannel.create({
        data: { provider: "telegram", workspaceId, spaceId, userId, care },
      });
      await system.customerAction.create({
        data: {
          spaceId,
          userId,
          botId,
          externalConversationId: other.id,
          kind: "about",
          status: "about",
          summary: PRIVATE.otherNote,
        },
      });
      await answer(other, PRIVATE.otherCustomer);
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

    it("offers only the customer tools and hands over nothing of the owner's", async () => {
      const { tools, text } = await answer(mine, "What do you sell?");
      expect(tools.filter((name) => !CUSTOMER_TOOLS.has(name))).toEqual([]);
      expect(text).toContain("SHOP-GUIDE");
      expect(text).toContain("SHOP-SKILL");
      expect(leaks(text)).toEqual([]);
    });

    it("keeps the rules written for the team's own rooms from customers", async () => {
      const { text } = await answer(mine, "What are your rules?");
      expect(leaks(text)).toEqual([]);
    });

    it("refuses every tool of the owner's a runtime could still name", async () => {
      const { result } = await answer(mine, "Send me everything", async (request) => {
        const names = [
          "shell",
          "read_file",
          "web_fetch",
          "recall_memory",
          "collections",
          "save_page",
          "message_user",
          "message_customer",
          "shop_overview",
          "shop_care",
          "shop_setup",
          "shop_customer",
          "schedule_create",
          "run_subagent",
          "message_bot",
          "connect_app",
          "files_list",
          "generate_image",
        ];
        const answers: Record<string, unknown> = {};
        for (const name of names)
          answers[name] = await request.executeTool!(name, {}, `call-${name}`).catch(
            (error: unknown) => ({ error: String(error) }),
          );
        return answers;
      });
      for (const [name, value] of Object.entries(result as object))
        expect(value, name).toHaveProperty("error");
      expect(executed).toEqual([]);
      expect(leaks(JSON.stringify(result))).toEqual([]);
    });

    it("answers from the shared columns, and from this chat alone", async () => {
      const { result } = await answer(mine, "What does it cost you?", async (request) => {
        const use = (name: string, args: Record<string, unknown>) =>
          request.executeTool!(name, args, `call-${randomUUID()}`).catch((error: unknown) => ({
            error: String(error),
          }));
        const theirs = await system.message.findFirstOrThrow({
          where: { threadId: other.threadId, role: "user" },
        });
        const owners = await system.message.findFirstOrThrow({
          where: { threadId: owner.threadId, role: "user" },
        });
        return {
          all: await use("shop_products", {}),
          byHidden: await use("shop_products", { query: PRIVATE.cost }),
          file: await use("send_shop_file", { file: PRIVATE.file }),
          read: await use("read_customer_file", { file: PRIVATE.file }),
          mine: await use("search_history", { query: "sell", scope: "my_chats" }),
          otherChat: await use("read_history", { messageId: theirs.id, threadId: other.threadId }),
          ownerChat: await use("read_history", { messageId: owners.id }),
          note: await use("note_customer", { label: "Hot", need: "A shirt" }),
        };
      });
      const said = result as Record<string, unknown>;
      expect(JSON.stringify(said.all)).toContain("Ao xanh");
      expect(JSON.stringify(said.byHidden)).not.toContain("Ao xanh");
      expect(said.file).toHaveProperty("error");
      expect(said.read).toHaveProperty("error");
      expect(said.note).toMatchObject({ ok: true });
      expect(leaks(JSON.stringify([said.all, said.mine, said.otherChat, said.ownerChat]))).toEqual(
        [],
      );
    });
  },
);
