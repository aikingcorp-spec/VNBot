import { randomUUID } from "node:crypto";
import { createRouterClient } from "@orpc/server";
import type { MessagingSurface } from "@rakazo/adapter-kit";
import {
  EncryptedSecretStore,
  InMemoryRealtimeFanout,
  MessagingDelivery,
  TeamChat,
  ZaloChannel,
} from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { DEFAULT_CUSTOMER_CARE } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import {
  asSystem,
  createCustomerAction,
  createDb,
  createThreadEvents,
  migrateContent,
  noteCustomer,
  provisionMessagingIdentity,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
import { MarkdownMemoryStore } from "@rakazo/memory";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { deleteAccountContent } from "../account/account-deletion.js";
import { storeInboundAttachment } from "../content/artifacts.js";
import { pageCollections } from "../content/page-collections.js";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";
import { TeamChatBridge } from "./team-chat-bridge.js";

// Needs DATABASE_URL as the runtime login and DATABASE_MIGRATION_URL as the owner: a superuser
// passes every policy, so nothing here would be shown by one.
const runtimeUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const enabled =
  process.env.VERIFY_DATABASE === "1" && runtimeUrl && migrationUrl && runtimeUrl !== migrationUrl;

type Person = { spaceId: string; userId: string; botId: string };

describe.skipIf(!enabled)("who reaches a shop and its customers (restricted role)", () => {
  let db: ReturnType<typeof createDb>;
  let owner: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let router: ReturnType<typeof createRouter>;
  let channel: ZaloChannel;
  let teamChat: TeamChat;
  let shop: Person;
  let stranger: Person;
  let colleague: Person;
  const jobs = { enqueue: vi.fn(), enqueueIn: vi.fn(), cancel: vi.fn(), cancelIn: vi.fn() };
  const artifacts = { get: vi.fn(async () => new Uint8Array([1])), put: vi.fn(), remove: vi.fn() };

  const person = async (): Promise<Person> => {
    const { spaceId, userId, botId } = await runAsSystem("shop fixture", () =>
      provisionMessagingIdentity(db.prisma, {
        provider: "email",
        address: `shop-access-${randomUUID()}@example.test`,
      }),
    );
    return { spaceId, userId, botId };
  };
  /** The API as this person's requests reach it: every query under their own policies. */
  const api = ({ spaceId, userId }: Person) =>
    createRouterClient(router, {
      context: {
        actor: {
          spaceId,
          userId,
          email: "shop@example.test",
          isDeploymentOwner: false,
        } as Actor,
      },
    }).messaging;

  /** Someone else who co-owns the shop's Space. */
  async function coOwner(space: Person): Promise<Person> {
    const { userId } = await person();
    const { organizationId } = await system.space.findUniqueOrThrow({
      where: { id: space.spaceId },
    });
    const createdAt = new Date();
    await system.member.create({
      data: { id: randomUUID(), organizationId, userId, role: "owner", createdAt },
    });
    await system.spaceMember.upsert({
      where: { spaceId_userId: { spaceId: space.spaceId, userId } },
      create: {
        id: randomUUID(),
        spaceId: space.spaceId,
        organizationId,
        userId,
        role: "owner",
        createdAt,
      },
      update: { role: "owner" },
    });
    const bot = await system.bot.create({
      data: { spaceId: space.spaceId, userId, name: "Colleague", color: "#000000" },
    });
    return { spaceId: space.spaceId, userId, botId: bot.id };
  }

  /** A connected Zalo Bot of `person`, without a real one behind it. */
  async function connected(person: Person) {
    const { id } = await api(person).zalo.begin({ way: "bot", botId: person.botId });
    await system.messagingInstallation.update({
      where: { id },
      data: { channelState: "connected", workspaceId: `bot:${id}` },
    });
    return { id, workspaceId: `biz:${id}`, channelId: `zalo/biz:${id}` };
  }

  /** What a customer wrote, taken in as the channel does. */
  async function wrote(
    { botId }: Person,
    { id, workspaceId }: { id: string; workspaceId: string },
    customer: string,
    content: string,
    name = "Lan",
    file?: string,
    event = randomUUID(),
    history = false,
  ) {
    const bridge = new TeamChatBridge({
      prisma: system,
      teamChat,
      jobs,
      storeAttachment: ({ spaceId, userId, ...input }) =>
        storeInboundAttachment(
          { prisma: system, artifacts: artifacts as never },
          { spaceId, userId },
          input,
        ),
      providerId: "zalo",
      botId,
      workspaceId,
    });
    await bridge.receive(
      {
        workspaceId,
        kind: "ambient",
        conversationKey: `user:${customer}`,
        conversationId: `zalo~${id}:biz:user:${customer}`,
        replyThreadId: null,
        conversationName: name,
        senderName: name,
        senderId: customer,
        eventId: `${id}:user:${customer}:${event}`,
        content,
        attachments: file
          ? [
              {
                name: file,
                mimeType: "text/plain",
                fetch: async () => new TextEncoder().encode("order"),
              },
            ]
          : [],
      },
      { customer: { self: false, history, time: new Date(Date.now() - (history ? 3600000 : 0)) } },
    );
    return system.externalConversation.findFirstOrThrow({
      where: { provider: "zalo", workspaceId, externalKey: `user:${customer}` },
    });
  }

  /** Where `word` can be read in the database as it is stored. */
  async function readable(word: string): Promise<string[]> {
    const { rows } = await owner.pool.query<{ name: string }>(
      `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
       WHERE schemaname IN ('public', 'graphile_worker', 'rakazo_private')`,
    );
    const found: string[] = [];
    for (const { name } of rows) {
      const hit = await owner.pool.query(
        `SELECT 1 FROM ${name} AS r WHERE r::text LIKE $1 LIMIT 1`,
        [`%${word}%`],
      );
      if (hit.rowCount) found.push(name);
    }
    return found.sort();
  }

  beforeAll(async () => {
    artifacts.put.mockImplementation(async () => ({ id: randomUUID() }));
    owner = createDb(migrationUrl!);
    db = createDb(runtimeUrl!, { encryptContent: true });
    system = asSystem(db.prisma);
    const encryptionKey = "shop-access-key";
    const realtime = new InMemoryRealtimeFanout();
    channel = new ZaloChannel({
      prisma: db.prisma,
      secrets: new EncryptedSecretStore(encryptionKey),
      jobs: jobs as never,
      realtime,
      encryptionKey,
      origin: undefined,
    });
    const events = createThreadEvents(db.prisma);
    teamChat = new TeamChat({
      prisma: system,
      events: createThreadEvents(system),
      jobs: jobs as never,
      isInstallationActive: async () => true,
      ambientDebounceMs: 0,
    });
    const messaging = {
      platforms: () => [
        { provider: "zalo", capabilities: { files: true }, outbound: { maxTextLength: 2000 } },
      ],
      sendToThread: vi.fn(async () => ({ handle: randomUUID() })),
    } as unknown as MessagingSurface;
    router = createRouter({
      prisma: db.prisma,
      events,
      jobs,
      zalo: channel,
      messagingDelivery: new MessagingDelivery({
        prisma: db.prisma,
        messaging,
        events,
        jobs,
        artifacts,
      } as never),
      artifacts,
      env: {},
      memory: new MarkdownMemoryStore(db.prisma),
      memoryProviders: { resolve: vi.fn(async () => null) },
    } as unknown as RouterDeps);
    shop = await person();
    stranger = await person();
    colleague = await coOwner(shop);
  });
  afterAll(async () => {
    for (const handle of [db, owner]) {
      await handle?.prisma.$disconnect();
      await handle?.pool.end();
    }
  });

  it("gives the shop's owner their shop through their own policies, and nobody else any of it", async () => {
    const zalo = await connected(shop);
    const chat = await wrote(shop, zalo, "c1", "Do you have a blue one?");
    const page = await system.page.create({
      data: { spaceId: shop.spaceId, userId: shop.userId, title: "Shop" },
    });
    const asked = await createCustomerAction(system, chat, {
      kind: "question",
      status: "pending",
      summary: "How much for ten?",
      text: "I will ask",
    });
    const mine = api(shop).customers;
    expect((await mine.list()).map(({ id }) => id)).toEqual([chat.id]);
    expect((await mine.messages({ chatId: chat.id })).messages).toHaveLength(1);
    expect((await mine.actions()).map(({ id }) => id)).toEqual([asked.id]);
    expect((await mine.channels()).map(({ id }) => id)).toEqual([zalo.channelId]);
    await mine.saveCare({ channelId: zalo.channelId, care: { guide: "We sell shirts" } });
    expect(await mine.setAbout({ chatId: chat.id, about: "Old friend" })).toMatchObject({
      about: "Old friend",
    });
    expect(await mine.pinPage({ pageId: page.id, pinned: true })).toHaveLength(1);

    for (const other of [stranger, colleague]) {
      const { customers, zalo: connections } = api(other);
      expect(await customers.list()).toEqual([]);
      expect(await customers.channels()).toEqual([]);
      expect(await customers.actions()).toEqual([]);
      expect((await customers.pages()).map(({ id }) => id)).not.toContain(page.id);
      expect((await connections.list()).connections).toEqual([]);
      const chatId = chat.id;
      const connectionId = zalo.id;
      const refused = await Promise.allSettled([
        customers.messages({ chatId }),
        customers.reply({ chatId, text: "Hello", nonce: randomUUID() }),
        customers.setAbout({ chatId, about: "x" }),
        customers.setPaused({ chatId, paused: true }),
        customers.decide({ actionId: asked.id, send: true, text: "x" }),
        customers.saveCare({ channelId: zalo.channelId, care: { guide: "x" } }),
        customers.pinPage({ pageId: page.id, pinned: false }),
        connections.changeBot({ connectionId, botId: other.botId }),
        connections.reconnect({ connectionId }),
        connections.disconnect({ connectionId }),
        connections.pollQr({ connectionId }),
      ]);
      expect(refused.map(({ status }) => status)).toEqual(refused.map(() => "rejected"));
      await customers.setAnswering({ on: false });
    }
    expect((await mine.channels())[0]?.care).toMatchObject({
      guide: "We sell shirts",
      replies: "auto",
    });
    const decided = await mine.decide({ actionId: asked.id, send: true, remember: true });
    expect(decided).toMatchObject({ status: "sent" });
  });

  it("holds the same line in the database itself for every table new in this release", async () => {
    const zalo = await connected(shop);
    const chat = await wrote(shop, zalo, "c2", "Hi");
    await api(shop).customers.saveCare({ channelId: zalo.channelId, care: { guide: "g" } });
    const action = await createCustomerAction(system, chat, {
      kind: "question",
      status: "pending",
      summary: "s",
    });
    const connection = await system.connection.create({
      data: {
        spaceId: shop.spaceId,
        userId: shop.userId,
        connectorId: "fixture",
        provider: "files",
        displayName: "Files",
        status: "connected",
        allBots: false,
        assignments: { create: { botId: shop.botId, spaceId: shop.spaceId } },
      },
    });
    await system.aiDataDecision.create({
      data: {
        userId: shop.userId,
        spaceId: shop.spaceId,
        recipientKey: `test-${randomUUID()}`,
        version: "v",
        decision: "ALLOWED",
        revision: 1,
      },
    });
    await system.messagingInstallSession.create({
      data: {
        id: randomUUID(),
        provider: "zalo",
        spaceId: shop.spaceId,
        userId: shop.userId,
        botId: shop.botId,
        installationId: zalo.id,
        channelCiphertext: "sealed",
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const { spaceId, userId } = shop;
    const seen = () =>
      Promise.all([
        db.prisma.customerChannel.count({ where: { spaceId, userId } }),
        db.prisma.customerAction.count({ where: { id: action.id } }),
        db.prisma.botConnection.count({ where: { connectionId: connection.id } }),
        db.prisma.messagingInstallation.count({ where: { id: zalo.id } }),
        db.prisma.messagingInstallSession.count({ where: { installationId: zalo.id } }),
      ]);
    const all = await runAsTenant(shop, seen);
    expect(all.every((count) => count > 0)).toBe(true);
    expect(await runAsTenant(colleague, seen)).toEqual([0, 0, 0, 0, 0]);
    expect(await runAsTenant(stranger, seen)).toEqual([0, 0, 0, 0, 0]);
    const decisions = () => db.prisma.aiDataDecision.count({ where: { spaceId } });
    expect(await runAsTenant(shop, decisions)).toBeGreaterThan(0);
    expect(await runAsTenant(stranger, decisions)).toBe(0);

    await runAsTenant(stranger, async () => {
      const { prisma } = db;
      expect(
        await prisma.customerAction.updateMany({
          where: { id: action.id },
          data: { status: "sent" },
        }),
      ).toEqual({ count: 0 });
      expect(await prisma.customerChannel.deleteMany({ where: { spaceId } })).toEqual({ count: 0 });
      await expect(
        prisma.customerChannel.create({
          data: {
            provider: "zalo",
            workspaceId: "biz:planted",
            spaceId,
            userId,
            care: DEFAULT_CUSTOMER_CARE,
          },
        }),
      ).rejects.toThrow(/row-level security/);
      await expect(
        prisma.botConnection.create({
          data: { connectionId: connection.id, botId: stranger.botId, spaceId: stranger.spaceId },
        }),
      ).rejects.toThrow(/row-level security/);
      await expect(
        prisma.aiDataDecision.create({
          data: {
            userId,
            spaceId,
            recipientKey: "planted",
            version: "v",
            decision: "ALLOWED",
            revision: 1,
          },
        }),
      ).rejects.toThrow(/row-level security/);
    });
  });

  it("shows a shared page's reader none of the customers on it", async () => {
    const seller = await person();
    const reader = await coOwner(seller);
    const chat = await wrote(seller, await connected(seller), "c6", "Hi", "Mai");
    const sources = {
      customers: { collection: "shop-customers" },
      journal: { collection: "shop-actions" },
    };
    const source = `/* page-sources\n${JSON.stringify(sources)}\n*/\nexport default function App(){return null}`;
    const page = await system.page.create({
      data: {
        spaceId: seller.spaceId,
        userId: seller.userId,
        title: "Shop",
        visibility: "people",
        spaceAccess: "edit",
        spaceFirstVersion: 1,
        versions: { create: { version: 1, title: "Shop", source, code: "x" } },
      },
    });
    const lists = pageCollections({ prisma: db.prisma, events: createThreadEvents(db.prisma) });
    const read = (viewer: Person, sourceId: string) => {
      const { spaceId, userId } = viewer;
      return runAsTenant(viewer, () =>
        lists.read({ spaceId, userId }, { pageId: page.id, sourceId }),
      );
    };
    expect(await read(seller, "customers")).toMatchObject({
      records: [{ id: chat.id, values: { name: "Mai" } }],
      can: [],
    });
    for (const viewer of [reader, stranger])
      for (const sourceId of Object.keys(sources))
        await expect(read(viewer, sourceId)).rejects.toThrow();
  });

  it("cannot join an app to a bot of another Space", async () => {
    const app = await system.connection.create({
      data: {
        spaceId: shop.spaceId,
        userId: shop.userId,
        connectorId: "fixture",
        provider: "mail",
        displayName: "Mail",
        status: "connected",
      },
    });
    // Even past the policies: the bot and the Space are one foreign key.
    await expect(
      system.botConnection.create({
        data: { connectionId: app.id, botId: stranger.botId, spaceId: shop.spaceId },
      }),
    ).rejects.toThrow();
    expect(app.allBots).toBe(true);
  });

  it("stores what customers wrote and what the owner noted about them sealed", async () => {
    const word = (what: string) => `Canary${what}${randomUUID().replaceAll("-", "")}`;
    const words = {
      message: word("Message"),
      need: word("Need"),
      next: word("Next"),
      question: word("Question"),
      about: word("About"),
      reply: word("Reply"),
    };
    // Until this has run once, what chat apps send and receive is stored as it was written.
    await runAsSystem("seal content", () => migrateContent(db.prisma, { mode: "encrypt" }));
    const seller = await person();
    const zalo = await connected(seller);
    const chat = await wrote(seller, zalo, "c3", words.message);
    await teamChat.ambientJob(chat.id);
    await runAsSystem("note", () =>
      db.prisma.$transaction((tx) =>
        noteCustomer(tx, chat, { label: "Hot", need: words.need, nextStep: words.next }),
      ),
    );
    const { customers } = api(seller);
    await customers.setAbout({ chatId: chat.id, about: words.about });
    await createCustomerAction(system, chat, {
      kind: "reply",
      status: "pending",
      summary: words.question,
      text: words.reply,
    });
    const stored: Record<string, string[]> = {};
    for (const [what, said] of Object.entries(words)) stored[what] = await readable(said);
    expect(stored).toEqual({
      message: [],
      need: [],
      next: [],
      question: [],
      about: [],
      reply: [],
    });
  });

  it("still shows what waits for the owner after another bot takes the account over", async () => {
    const seller = await person();
    const zalo = await connected(seller);
    const chat = await wrote(seller, zalo, "c5", "Can you do 10% off?");
    const { id } = await createCustomerAction(system, chat, {
      kind: "discount",
      status: "pending",
      summary: "10% off?",
      text: "Yes, 10% off",
    });
    const next = await system.bot.create({
      data: { spaceId: seller.spaceId, userId: seller.userId, name: "Second", color: "#000000" },
    });
    await api(seller).zalo.changeBot({ connectionId: zalo.id, botId: next.id });
    const { customers } = api(seller);
    expect(await customers.list()).toHaveLength(1);
    expect(await customers.actions()).toMatchObject([
      { id, botId: next.id, summary: "10% off?", text: "Yes, 10% off" },
    ]);
    expect(await customers.decide({ actionId: id, send: true })).toMatchObject({ status: "sent" });
  });

  it("keeps an hour-old recovery out of the answer when a new customer is approved", async () => {
    const seller = await person();
    const zalo = await connected(seller);
    const { customers } = api(seller);
    await customers.saveCare({ channelId: zalo.channelId, care: { newCustomers: "wait" } });
    const chat = await wrote(seller, zalo, "buyer", "Current order");
    await wrote(seller, zalo, "buyer", "Old order", "Lan", undefined, randomUUID(), true);
    expect(await customers.list()).toMatchObject([{ isNew: true, paused: true }]);
    await customers.setPaused({ chatId: chat.id, paused: false });
    await teamChat.ambientJob(chat.id);
    const trigger = await system.externalMessage.findFirstOrThrow({
      where: { externalConversationId: chat.id, batchContext: { not: null } },
    });
    expect(trigger.content).toBe("Current order");
  });

  it("records a live event replayed during catch-up once", async () => {
    const seller = await person();
    const zalo = await connected(seller);
    const event = randomUUID();
    const deliver = () => wrote(seller, zalo, "buyer", "Order", "Lan", undefined, event);
    const chat = await deliver();
    await teamChat.ambientJob(chat.id);
    await deliver();
    await teamChat.ambientJob(chat.id);
    const messages = await system.externalMessage.findMany({
      where: { externalConversationId: chat.id },
    });
    expect(messages).toHaveLength(1);
    expect(messages[0]?.runId).toBeTruthy();
    expect(await system.run.count({ where: { thread: { externalConversationId: chat.id } } })).toBe(
      1,
    );
  });

  it("keeps one consistent bot and readable notes, files and messages through competing changes", async () => {
    const seller = await person();
    const zalo = await connected(seller);
    const file = randomUUID() + ".txt";
    const chat = await wrote(seller, zalo, "buyer", "Order form", "Lan", file);
    const original = await system.externalMessage.findFirstOrThrow({
      where: { externalConversationId: chat.id },
      include: { externalConversation: true },
    });
    expect((await teamChat.storedFiles(original)).artifacts).toMatchObject([{ name: file }]);
    const note = { label: "Hot", need: "Two", nextStep: "Call" };
    await runAsSystem("note", () => db.prisma.$transaction((tx) => noteCustomer(tx, chat, note)));
    const { customers, zalo: account } = api(seller);
    await customers.setAbout({ chatId: chat.id, about: "Regular" });
    await createCustomerAction(system, chat, {
      kind: "question",
      status: "pending",
      summary: "Two?",
      text: "Yes",
    });
    const next = await Promise.all(
      ["Second", "Third"].map((name) =>
        system.bot.create({
          data: { spaceId: seller.spaceId, userId: seller.userId, name, color: "#000000" },
        }),
      ),
    );
    const result = await Promise.allSettled(
      next.map((bot) => account.changeBot({ connectionId: zalo.id, botId: bot.id })),
    );
    expect(result.some((r) => r.status === "fulfilled")).toBe(true);
    const { botId } = await system.messagingInstallation.findUniqueOrThrow({
      where: { id: zalo.id },
    });
    expect(next.map((b) => b.id)).toContain(botId);
    expect(await customers.list()).toMatchObject([{ botId, note, about: "Regular" }]);
    expect(await customers.actions()).toMatchObject([{ botId, summary: "Two?", text: "Yes" }]);
    const actions = await system.customerAction.findMany({
      where: { externalConversationId: chat.id },
    });
    expect(actions.map((a) => a.botId)).toEqual([botId, botId, botId]);
    const messages = await customers.messages({ chatId: chat.id });
    expect(JSON.stringify(messages)).toContain("Order form");
    expect(JSON.stringify(messages)).toContain(file);
    const message = await system.externalMessage.findFirstOrThrow({
      where: { externalConversationId: chat.id },
      include: { externalConversation: true },
    });
    expect(message.content).toBe("Order form");
    expect((await teamChat.storedFiles(message)).artifacts).toMatchObject([{ name: file }]);
  });

  it.each(["owner", "member"])(
    "takes a deleted %s's shop with it, and no one else's",
    async (role) => {
      const leaver = await coOwner(shop);
      const kept = await connected(shop);
      const keptFile = randomUUID() + ".txt";
      const goneFile = randomUUID() + ".txt";
      const keptChat = await wrote(shop, kept, "kept", "Staying", "Mai", keptFile);
      const zalo = await connected(leaver);
      const chat = await wrote(leaver, zalo, "gone", "Leaving", "Customer of the leaver", goneFile);
      const keep = await system.artifact.findFirstOrThrow({ where: { name: keptFile } });
      const gone = await system.artifact.findFirstOrThrow({ where: { name: goneFile } });
      const remove = vi.fn();
      await api(leaver).customers.setAbout({ chatId: chat.id, about: "Private" });
      await api(leaver).customers.saveCare({ channelId: zalo.channelId, care: { guide: "g" } });
      await system.spaceMember.updateMany({
        where: { userId: leaver.userId, spaceId: shop.spaceId },
        data: { role },
      });
      await runAsSystem("delete an account", () =>
        deleteAccountContent(
          {
            prisma: db.prisma,
            memoryProviders: { resolve: async () => null },
            sandbox: { describe: () => ({ capabilities: {} }), destroy: vi.fn() },
            home: { remove: vi.fn(), removePaths: vi.fn(), exportHome: async function* () {} },
            jobs: { ...jobs, enqueueManyIn: vi.fn() },
            artifacts: { remove },
            billing: { cancelForDeletedUser: vi.fn() },
            events: createThreadEvents(db.prisma),
          } as never,
          leaver.userId,
        ),
      );
      await system.user.delete({ where: { id: leaver.userId } });
      expect(remove.mock.calls.map(([key]) => key)).toContain(gone.storageKey);
      expect(remove.mock.calls.map(([key]) => key)).not.toContain(keep.storageKey);
      expect(await system.artifact.count({ where: { id: keep.id } })).toBe(1);
      expect(await system.artifact.count({ where: { id: gone.id } })).toBe(0);
      expect(await system.externalConversation.count({ where: { id: keptChat.id } })).toBe(1);
      expect(await system.messagingInstallation.count({ where: { id: kept.id } })).toBe(1);
      expect(await system.messagingInstallation.count({ where: { id: zalo.id } })).toBe(0);
      expect(await system.customerChannel.count({ where: { userId: leaver.userId } })).toBe(0);
      expect(await system.customerAction.count({ where: { userId: leaver.userId } })).toBe(0);
      // Their customers' words were private to them, so nobody is left to read or delete them.
      expect({
        chats: await system.externalConversation.count({ where: { id: chat.id } }),
        messages: await system.externalMessage.count({
          where: { externalConversationId: chat.id },
        }),
      }).toEqual({ chats: 0, messages: 0 });
    },
  );
});
