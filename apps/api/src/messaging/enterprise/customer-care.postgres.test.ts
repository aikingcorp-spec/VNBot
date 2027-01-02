// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { randomUUID } from "node:crypto";
import { createRouterClient } from "@orpc/server";
import type { MessagingSurface } from "@rakazo/adapter-kit";
import {
  customerActionDue,
  customerToolHandlers,
  MessagingDelivery,
  MessagingSendError,
  prepareCustomerMessage,
  prepareShopCustomer,
  prepareShopSetup,
  TeamChat,
} from "@rakazo/adapters";
import type { Actor, CustomerCare } from "@rakazo/contracts";
import { DEFAULT_CUSTOMER_CARE } from "@rakazo/contracts";
import { isOwnerStartedRun } from "@rakazo/core";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  asSystem,
  createCollection,
  createCustomerAction,
  createDb,
  createThreadEvents,
  inheritCustomerCare,
  provisionMessagingIdentity,
  runAsSystem,
  saveCollectionRecord,
} from "@rakazo/db";
import { MarkdownMemoryStore } from "@rakazo/memory";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../../router.js";
import { createRouter } from "../../router.js";
import { TeamChatBridge } from "../team-chat-bridge.js";

const databaseUrl = process.env.DATABASE_URL;
const enabled = process.env.VERIFY_DATABASE === "1" && Boolean(databaseUrl);

describe.skipIf(!enabled)("what a shop lets its bot do for customers (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let close: () => Promise<void>;
  let events: ThreadEvents;
  let delivery: MessagingDelivery;
  let router: ReturnType<typeof createRouter>;
  const sent: { body: string; file?: string }[] = [];
  const jobs = { enqueue: vi.fn(), enqueueIn: vi.fn(), cancel: vi.fn(), cancelIn: vi.fn() };

  const artifacts = {
    get: vi.fn(async () => new Uint8Array([1])),
    put: vi.fn(),
    remove: vi.fn(),
  };

  beforeAll(() => {
    const db = createDb(databaseUrl!);
    prisma = asSystem(db.prisma);
    close = async () => {
      await db.prisma.$disconnect();
      await db.pool.end();
    };
    events = createThreadEvents(prisma);
    const messaging = {
      platforms: () => [
        { provider: "telegram", capabilities: { files: true }, outbound: { maxTextLength: 4000 } },
      ],
      sendToThread: vi.fn(async ({ body, attachment }) => {
        if (attachment?.name === "refused.pdf")
          throw new MessagingSendError(new Error("File refused"), {
            permanent: true,
            retryAfterMs: null,
          });
        sent.push({ body, ...(attachment && { file: attachment.name }) });
        return { handle: randomUUID() };
      }),
    } as unknown as MessagingSurface;
    delivery = new MessagingDelivery({ prisma, messaging, events, jobs, artifacts } as never);
    router = createRouter({
      prisma,
      events,
      jobs,
      messagingDelivery: delivery,
      artifacts,
      env: {},
      memory: new MarkdownMemoryStore(prisma),
      memoryProviders: { resolve: vi.fn(async () => null) },
    } as unknown as RouterDeps);
  });
  afterAll(() => close?.());
  beforeEach(() => {
    sent.length = 0;
    jobs.enqueueIn.mockClear();
  });

  async function person() {
    const { spaceId, userId, botId } = await runAsSystem("test fixture", () =>
      provisionMessagingIdentity(prisma, { provider: "telegram", address: `care-${randomUUID()}` }),
    );
    const actor = {
      spaceId,
      userId,
      email: "shop@example.test",
      isDeploymentOwner: false,
    } as Actor;
    const { customers } = createRouterClient(router, { context: { actor } }).messaging;
    return { actor, botId, customers };
  }

  async function shop(care: Partial<CustomerCare> = {}) {
    const owner = await person();
    const workspaceId = `biz:${randomUUID()}`;
    const chat = await prisma.externalConversation.create({
      data: {
        provider: "telegram",
        workspaceId,
        externalKey: "77",
        conversationId: `telegram:${workspaceId}:77`,
        displayName: "Lan",
        channelPaused: false,
        channelInboundAt: new Date(),
        ...owner.actor,
        email: undefined,
        isDeploymentOwner: undefined,
        botId: owner.botId,
      } as never,
    });
    const thread = await prisma.thread.create({
      data: {
        spaceId: owner.actor.spaceId,
        userId: owner.actor.userId,
        externalConversationId: chat.id,
      },
    });
    const channelId = `telegram/${workspaceId}`;
    const save = (next: Partial<CustomerCare>) =>
      owner.customers.saveCare({ channelId, care: { ...DEFAULT_CUSTOMER_CARE, ...next } });
    await save(care);
    let seq = 0;
    /** A finished run that answered `asked` with `text`, and any files it attached. */
    async function answer(
      asked: string,
      text: string,
      files: string[] = [],
      status: "completed" | "failed" = "completed",
    ) {
      seq += 10;
      const key = { spaceId: owner.actor.spaceId, botId: owner.botId, threadId: thread.id };
      const run = await prisma.run.create({
        data: {
          ...key,
          userId: owner.actor.userId,
          prompt: asked,
          status,
          trigger: "messaging",
        },
      });
      await prisma.externalMessage.create({
        data: {
          externalConversationId: chat.id,
          providerEventId: randomUUID(),
          kind: "ambient",
          senderId: "77",
          senderName: "Lan",
          content: asked,
          status: "running",
          runId: run.id,
        },
      });
      for (const [index, artifactId] of files.entries())
        await prisma.message.create({
          data: {
            threadId: thread.id,
            botId: owner.botId,
            runId: run.id,
            role: "bot",
            seq: seq + index,
            blocks: [{ kind: "file", artifactId, name: artifactId, mimeType: "x/y", size: 1 }],
          },
        });
      await prisma.message.create({
        data: {
          threadId: thread.id,
          botId: owner.botId,
          runId: run.id,
          role: "bot",
          seq: seq + 9,
          blocks: [{ kind: "text", text }],
        },
      });
      await prisma.thread.update({
        where: { id: thread.id },
        data: { nextMessageSeq: seq + 10 },
      });
      await prisma.event.create({
        data: {
          ...key,
          runId: run.id,
          seq,
          type: `run.${status}`,
          payload: { explicitSilence: false },
        },
      });
      await runAsSystem("deliver", () => delivery.deliverRun(run.id));
      return run;
    }
    const file = (name: string, userId = owner.actor.userId) =>
      prisma.artifact.create({
        data: {
          spaceId: owner.actor.spaceId,
          userId,
          botId: owner.botId,
          name,
          mimeType: "application/pdf",
          size: 1,
          storageKey: randomUUID(),
          hash: "0",
        } as never,
      });
    /** The same, in a message of the owner's chat. */
    const sentHere = async (name: string, seq: number) => {
      const kept = await file(name);
      await prisma.message.create({
        data: {
          threadId: thread.id,
          role: "user",
          seq: 2_000 + seq,
          blocks: [
            { kind: "file", artifactId: kept.id, name, mimeType: kept.mimeType, size: kept.size },
          ],
        },
      });
      return kept;
    };
    /** Runs one of the customer tools as the run that answers this chat. */
    const use = (name: keyof typeof customerToolHandlers, args: object, customerRun = true) =>
      customerToolHandlers[name]!(
        {
          deps: { prisma, events, jobs, artifacts, messagingDelivery: delivery },
          context: {},
          run: { ...owner.actor, id: "run", botId: owner.botId, threadId: thread.id },
          runId: "run",
          bot: { id: owner.botId },
          thread,
          secrets: [],
          providers: { media: {} },
          source: { customerRun, messagingChannelRun: customerRun },
        } as never,
        {
          args,
          effectKey: randomUUID(),
          finish: async (result: unknown) => result,
        } as never,
      ) as Promise<Record<string, unknown>>;
    const asOwner =
      (
        prepare:
          | typeof prepareShopSetup
          | typeof prepareShopCustomer
          | typeof prepareCustomerMessage,
      ) =>
      (args: object, state = {}, source = {}, trigger = "user") =>
        prepare(
          {
            deps: { prisma },
            run: { ...owner.actor, trigger },
            bot: { id: owner.botId },
            thread,
            secrets: [],
            state: { outsideText: "", ...state },
            source: { ownerStartedRun: true, ...source },
          } as never,
          args as Record<string, unknown>,
        );
    const setup = asOwner(prepareShopSetup);
    const treat = asOwner(prepareShopCustomer);
    const tell = asOwner(prepareCustomerMessage);
    /** Another customer on the same channel. */
    const twin = (displayName: string) =>
      prisma.externalConversation.create({
        data: {
          provider: "telegram",
          workspaceId,
          externalKey: "78",
          conversationId: `telegram:${workspaceId}:78`,
          displayName,
          channelPaused: false,
          spaceId: owner.actor.spaceId,
          userId: owner.actor.userId,
          botId: owner.botId,
          thread: { create: { spaceId: owner.actor.spaceId, userId: owner.actor.userId } },
        },
      });
    return {
      owner,
      chat,
      thread,
      channelId,
      save,
      answer,
      file,
      sentHere,
      use,
      setup,
      treat,
      tell,
      twin,
    };
  }

  it("returns an extra waiting request when the shop has more than 200", async () => {
    const { owner, chat } = await shop();
    await prisma.customerAction.createMany({
      data: Array.from({ length: 202 }, (_, index) => ({
        spaceId: chat.spaceId,
        userId: chat.userId,
        botId: chat.botId,
        externalConversationId: chat.id,
        kind: "question",
        status: "pending",
        summary: String(index),
        createdAt: new Date(1_000_000 + index),
      })),
    });
    const waiting = await owner.customers.actions();
    expect(waiting).toHaveLength(201);
    expect(waiting.at(-1)?.summary).toBe("200");
  });

  it("looks up only the linked chat and keeps the same shop access checks", async () => {
    const { owner, chat, twin } = await shop();
    await twin("Mai");
    const target = { chatId: chat.id };
    expect(await owner.customers.list(target)).toMatchObject([{ id: chat.id }]);
    expect(await (await person()).customers.list(target)).toEqual([]);
    expect(await owner.customers.list({ chatId: randomUUID() })).toEqual([]);
  });

  it("does not offer to resend text that went out when its file failed", async () => {
    const { owner, chat, file, save } = await shop();
    const attachment = await file("refused.pdf");
    await save({ files: [{ artifactId: attachment.id, name: attachment.name }] });
    const action = await createCustomerAction(prisma, chat, {
      kind: "file",
      status: "pending",
      summary: "A shirt",
      text: "Here it is",
      artifactId: attachment.id,
    });
    const { customers } = owner;
    await customers.decide({ actionId: action.id, send: true });
    expect(sent).toEqual([{ body: "Here it is" }]);
    const { messageId } = await prisma.customerAction.findUniqueOrThrow({
      where: { id: action.id },
    });
    const sourceMessageId = messageId!;
    const text = { sourceMessageId, idempotencyKey: { endsWith: ":0" } };
    expect(
      await prisma.messagingOutbound.findFirstOrThrow({
        where: { sourceMessageId, idempotencyKey: { endsWith: `:file:${attachment.id}` } },
      }),
    ).toMatchObject({ status: "failed" });
    const bubble = async () =>
      (await customers.messages({ chatId: chat.id })).messages.at(-1)?.delivery;
    expect(await bubble()).toBe("unknown");
    expect(await customers.actions()).toMatchObject([{ delivery: "unknown" }]);
    await prisma.messagingOutbound.updateMany({
      where: text,
      data: { providerHandle: null, status: "sent", deliveryStatus: null },
    });
    expect(await bubble()).toBe("sending");
    await prisma.messagingOutbound.updateMany({
      where: text,
      data: { status: "failed", deliveryStatus: "unknown" },
    });
    expect(await bubble()).toBe("unknown");
    await prisma.messagingOutbound.updateMany({
      where: { sourceMessageId },
      data: { status: "failed", deliveryStatus: "failed" },
    });
    expect(await bubble()).toBe("failed");
  });

  it("sends what the bot wrote as it wrote it, unless the owner sends every reply", async () => {
    const { owner, save, answer } = await shop({ guide: "Áo khoác 245.000 đ." });
    await answer("Đẹp thía", "Tấm này đúng vibe Y2K, tóc nhuộm hết 500k luôn 😄");
    expect(sent.map(({ body }) => body)).toEqual([
      "Tấm này đúng vibe Y2K, tóc nhuộm hết 500k luôn 😄",
    ]);
    expect(await owner.customers.actions()).toEqual([]);

    await save({ replies: "review" });
    await answer("Bớt đi em", "Dạ em để chị 150k nha.");
    expect(sent).toHaveLength(1);
    const [held] = await owner.customers.actions();
    expect(held).toMatchObject({
      kind: "reply",
      status: "pending",
      reason: "review_replies",
      summary: "Bớt đi em",
      customer: "Lan",
    });
    const publishSpaceChange = vi.fn(async () => {});
    await customerActionDue({ prisma, events: { ...events, publishSpaceChange } }, held!.id);
    expect(publishSpaceChange).toHaveBeenCalledWith(owner.actor.spaceId, "integrations");
    expect(sent).toHaveLength(1);
    const done = await owner.customers.decide({
      actionId: held!.id,
      send: true,
      text: "Dạ áo này giảm còn 230.000 đ ạ.",
      remember: true,
    });
    expect(done).toMatchObject({ status: "sent", delivery: "sent" });
    expect(sent.at(-1)!.body).toBe("Dạ áo này giảm còn 230.000 đ ạ.");
    await expect(owner.customers.decide({ actionId: held!.id, send: true })).rejects.toThrow(
      "already decided",
    );
  });

  it("sends a customer only the files on the shop's list", async () => {
    const { owner, save, answer, file, use } = await shop();
    const [prices, payroll] = [await file("Bang gia.pdf"), await file("Luong.xlsx")];
    await save({ files: [{ artifactId: prices.id, name: prices.name }] });
    await answer("Gửi chị file", "Dạ em gửi ạ.", [prices.id, payroll.id]);
    expect(sent.flatMap(({ file: name }) => name ?? [])).toEqual(["Bang gia.pdf"]);

    expect(await use("send_shop_file", { file: "Luong.xlsx" })).toHaveProperty("error");
    expect((await owner.customers.actions())[0]).toMatchObject({
      kind: "file",
      status: "refused",
      summary: "Luong.xlsx",
    });
    const stranger = await person();
    const theirs = await file("Khac.pdf", stranger.actor.userId);
    await expect(save({ files: [{ artifactId: theirs.id, name: "Khac.pdf" }] })).rejects.toThrow();
  });

  it("takes from a customer what a shop needs and nothing that runs", async () => {
    const { owner, chat, file, use } = await shop();
    const stored: { name: string; standalone?: boolean }[] = [];
    const bridge = new TeamChatBridge({
      prisma,
      jobs: jobs as never,
      teamChat: new TeamChat({ prisma, events, jobs: jobs as never }),
      providerId: "telegram",
      botId: owner.botId,
      storeAttachment: async ({ attachment, standalone }) => {
        stored.push({ name: attachment.name, standalone });
        const kept = await file(attachment.name);
        await prisma.artifact.update({
          where: { id: kept.id },
          data: { mimeType: attachment.mimeType },
        });
        return { id: kept.id, name: kept.name, mimeType: attachment.mimeType, size: 1 };
      },
    });
    const sendFile = (name: string, mimeType: string) => ({
      name,
      mimeType,
      fetch: async () => new Uint8Array([1]),
    });
    await bridge.receive(
      {
        eventId: randomUUID(),
        workspaceId: chat.workspaceId,
        conversationKey: "77",
        conversationId: chat.conversationId,
        kind: "ambient",
        senderId: "77",
        senderName: "Lan",
        content: "Xem giúp chị",
        replyThreadId: null,
        attachments: [
          sendFile("mau.jpg", "image/jpeg"),
          sendFile("don.txt", "text/plain"),
          sendFile("qua.exe", "application/octet-stream"),
          sendFile("anh.zip", "application/zip"),
          sendFile("gia.html", "text/html"),
          sendFile("macro.xls", "application/vnd.ms-excel"),
        ],
      } as never,
      { customer: { self: false, time: new Date() } },
    );
    expect(stored).toEqual([
      { name: "mau.jpg", standalone: true },
      { name: "don.txt", standalone: true },
    ]);
    artifacts.get.mockResolvedValueOnce(new TextEncoder().encode("10 áo size M"));
    expect(await use("read_customer_file", { file: "don.txt" })).toMatchObject({
      text: "10 áo size M",
    });
    expect(await use("read_customer_file", { file: "Bang luong.xlsx" })).toHaveProperty("error");
  });

  it("stops for the day at the owner's limit and lets go of what the owner has answered", async () => {
    const { owner, chat, save, answer } = await shop({ dailyReplies: 1, replies: "review" });
    await answer("Bớt không?", "Dạ em để 200k ạ.");
    await save({ dailyReplies: 1 });
    const bridge = new TeamChatBridge({
      prisma,
      jobs: jobs as never,
      teamChat: new TeamChat({ prisma, events, jobs: jobs as never }),
      providerId: "telegram",
      botId: owner.botId,
    });
    const writes = (self: boolean) =>
      bridge.receive(
        {
          eventId: randomUUID(),
          workspaceId: chat.workspaceId,
          conversationKey: "77",
          conversationId: chat.conversationId,
          kind: "ambient",
          senderId: self ? "1" : "77",
          senderName: "Lan",
          content: "Còn không?",
          replyThreadId: null,
        } as never,
        { customer: { self, time: new Date(), human: true } },
      );
    await writes(false);
    await writes(false);
    const limits = (await owner.customers.actions()).filter((a) => a.reason === "daily_limit");
    expect(limits).toHaveLength(1);
    expect((await owner.customers.list())[0]!.paused).toBe(false);
    // Switched off, it neither starts an answer nor sends the one it was writing, and says so.
    await save({ replies: "off" });
    expect((await owner.customers.list())[0]).toMatchObject({ shopOff: true, paused: false });
    sent.length = 0;
    await answer("Có ai không?", "Dạ có ạ.");
    expect(sent).toEqual([]);
    await save({ replies: "auto" });
    // The owner answers from their own phone: the price that waited is no longer theirs to send.
    await writes(true);
    expect((await owner.customers.actions()).filter((a) => a.status === "pending")).toEqual([]);
  });

  it("lets the owner pick who the bot answers and what it knows about one customer", async () => {
    const { owner, chat, use, answer } = await shop({
      guide: "Áo 245.000 đ.",
      newCustomers: "wait",
    });
    await prisma.externalConversation.update({
      where: { id: chat.id },
      data: { channelInboundAt: null },
    });
    const bridge = new TeamChatBridge({
      prisma,
      jobs: jobs as never,
      teamChat: new TeamChat({ prisma, events, jobs: jobs as never }),
      providerId: "telegram",
      botId: owner.botId,
    });
    const writes = (content: string) =>
      bridge.receive(
        {
          eventId: randomUUID(),
          workspaceId: chat.workspaceId,
          conversationKey: "77",
          conversationId: chat.conversationId,
          kind: "ambient",
          senderId: "77",
          senderName: "Lan",
          content,
          replyThreadId: null,
        } as never,
        { customer: { self: false, time: new Date() } },
      );
    const statuses = async () =>
      (await prisma.externalMessage.findMany({ where: { externalConversationId: chat.id } })).map(
        ({ status }) => status,
      );
    await writes("Shop ơi");
    await writes("Còn áo không?");
    expect((await owner.customers.list())[0]).toMatchObject({ isNew: true, paused: true });
    expect(await owner.customers.actions()).toMatchObject([
      { kind: "new_customer", status: "pending", summary: "Shop ơi" },
    ]);
    expect(await statuses()).toEqual(["ignored", "ignored"]);

    // Letting the bot answer starts with what they already wrote.
    await owner.customers.setPaused({ chatId: chat.id, paused: false });
    expect(await statuses()).toEqual(["observed", "observed"]);
    expect((await owner.customers.list())[0]).toMatchObject({ isNew: false, paused: false });
    await writes("Alo?");
    expect((await owner.customers.actions()).filter((a) => a.status === "pending")).toEqual([]);

    // A price for this customer alone passes for them; the owner's word reaches nobody else.
    await owner.customers.setAbout({ chatId: chat.id, about: "Khách sỉ, áo 180k." });
    await answer("Giá?", "Dạ 180k ạ.");
    expect(sent.at(-1)!.body).toBe("Dạ 180k ạ.");
    const stranger = await person();
    await expect(
      stranger.customers.setAbout({ chatId: chat.id, about: "Tặng hết" }),
    ).rejects.toThrow();
    await use("shop_customer", { chatId: chat.id, name: "Lan", botAnswers: false }, false);
    expect((await owner.customers.list())[0]).toMatchObject({ paused: true });
  });

  it("sends a picture made for this customer only as far as the owner allows", async () => {
    const { owner, chat, save, file, answer } = await shop({ images: "auto" });
    const [made, other] = [await file("anh-ai.png"), await file("anh-rieng.png")];
    const run = await answer("Ghép thử giúp em", "Dạ đây ạ.", [made.id, other.id]);
    expect(sent.flatMap(({ file: name }) => name ?? [])).toEqual([]);
    const row = (status: string, runId: string) =>
      prisma.customerAction.create({
        data: {
          spaceId: chat.spaceId,
          userId: chat.userId,
          botId: chat.botId,
          externalConversationId: chat.id,
          runId,
          kind: "image",
          status,
          summary: "Sofa trong phòng khách",
          artifactId: made.id,
        },
      });
    // One that waits goes out on the owner's yes, though it is on no list of files.
    await row("pending", run.id);
    const [waiting] = await owner.customers.actions();
    expect(waiting).toMatchObject({ kind: "image", pictureId: made.id, fileName: null });
    await owner.customers.decide({ actionId: waiting!.id, send: true });
    expect(sent.flatMap(({ file: name }) => name ?? [])).toEqual(["anh-ai.png"]);
    await save({ images: "off" });
  });

  it("tells the owner when the bot could not answer, and the customer in the bot's own words", async () => {
    const { owner, save, answer } = await shop();
    await answer("Alo?", "", [], "failed");
    expect(sent).toEqual([]);
    await owner.customers.decide({
      actionId: (await owner.customers.actions())[0]!.id,
      send: false,
    });
    const whenStuck = "Ơ mình bị lag xíu, bạn đợi mình nha";
    await save({ whenStuck });
    await answer("Còn áo không?", "", [], "failed");
    await answer("Sao rồi?", "", [], "failed");
    expect(sent.map(({ body }) => body)).toEqual([whenStuck]);
    expect(await owner.customers.actions()).toContainEqual(
      expect.objectContaining({
        status: "pending",
        reason: "bot_failed",
        summary: "Còn áo không?",
        text: null,
      }),
    );
    expect(jobs.enqueueIn).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ name: "customer.action" }),
    );
  });

  it("an owner can reach a group directly but a routine needs consent even for a simple reminder", async () => {
    const { chat, tell, use } = await shop();
    await prisma.externalConversation.update({
      where: { id: chat.id },
      data: { externalKey: "group:77", displayName: "Sales" },
    });
    const source = { ownerStartedRun: isOwnerStartedRun("routine", false) };
    const reminder = { customer: "Sales", text: "Nhớ gửi báo giá nhé" };
    const prepared = await tell(reminder);
    expect(prepared).toMatchObject({ held: false, args: { chatId: chat.id } });
    if ("args" in prepared) await use("message_customer", prepared.args, false);
    expect(sent).toEqual([{ body: reminder.text }]);
    expect(await tell(reminder, {}, source, "routine")).toMatchObject({ held: true });
    expect(await tell(reminder, { readOthers: true })).toMatchObject({ held: true });
    expect(await tell({ ...reminder, text: "Doanh số 250.000 đ" })).toMatchObject({
      held: true,
    });
  });

  it("sends a customer what the owner asks their bot to send, and what the owner attaches", async () => {
    const { owner, chat, file, sentHere, use, tell } = await shop();
    const [made, planted] = [await sentHere("generated-1.png", 1), await sentHere("la.png", 2)];
    await file("generated-1.png");
    await prisma.artifact.update({
      where: { id: planted.id },
      data: { clientNonce: `teamchat-attachment:${randomUUID()}:0` },
    });
    const wish = { customer: "Lan", text: "Em gửi ảnh ạ", files: [made.id] };
    const prepared = await tell(wish);
    expect(prepared).toMatchObject({ held: false });
    await use("message_customer", (prepared as { args: object }).args, false);
    expect(sent.map((one) => one.file ?? one.body)).toEqual(["Em gửi ảnh ạ", "generated-1.png"]);
    // Who answers stays as it was; the bot only passed something on.
    expect((await owner.customers.list())[0]).toMatchObject({ paused: false });
    expect((await owner.customers.actions())[0]).toMatchObject({ kind: "file", status: "sent" });

    expect(await tell({ ...wish, files: ["la.png"] })).toHaveProperty("error");
    expect(await tell(wish, {}, { ownerStartedRun: false })).toHaveProperty("error");
    expect(await tell(wish, { readOthers: true })).toMatchObject({ held: true });
    expect(await tell({ ...wish, text: "Giảm còn 90k ạ" })).toMatchObject({ held: true });

    sent.length = 0;
    const reply = { chatId: chat.id, text: "", artifactIds: [made.id], nonce: "one" };
    await owner.customers.reply(reply);
    await owner.customers.reply(reply);
    expect(sent.map((one) => one.file)).toEqual(["generated-1.png"]);
    await expect(
      owner.customers.reply({ ...reply, artifactIds: [planted.id], nonce: "two" }),
    ).rejects.toThrow("File not found");
  });

  it("takes a picture's place in the day before it is paid for", async () => {
    const { chat, use, setup, save } = await shop({ images: "auto", imagesPerCustomer: 1 });
    const wish = { prompt: "Ghế trong phòng khách" };
    // No image service here, so the first fails and gives its place back.
    expect(await use("make_customer_image", wish)).toMatchObject({
      error: expect.stringContaining("could not be made"),
    });
    expect(await prisma.customerAction.count({ where: { externalConversationId: chat.id } })).toBe(
      0,
    );
    const { id: _, ...taken } = {
      id: "",
      spaceId: chat.spaceId,
      userId: chat.userId,
      botId: chat.botId,
      externalConversationId: chat.id,
      kind: "image",
      status: "making",
      summary: "",
    };
    await prisma.customerAction.create({ data: taken });
    expect(await use("make_customer_image", wish)).toMatchObject({
      error: expect.stringContaining("No more pictures"),
    });
    await save({});

    // Two channels, and nothing says which one is meant.
    const workspaceId = `biz:${randomUUID()}`;
    await prisma.externalConversation.create({
      data: {
        provider: "telegram",
        workspaceId,
        externalKey: "1",
        conversationId: `telegram:${workspaceId}:1`,
        channelPaused: false,
        spaceId: chat.spaceId,
        userId: chat.userId,
        botId: chat.botId,
        thread: { create: { spaceId: chat.spaceId, userId: chat.userId } },
      },
    });
    const either = await setup({ guide: "Mở cửa 8 giờ." });
    expect(either).toMatchObject({ error: expect.stringContaining(workspaceId) });
    const channel = `telegram/${workspaceId}`;
    expect(await setup({ channel, guide: "Mở cửa 8 giờ." })).toMatchObject({
      args: { channelIds: [channel] },
    });
    expect(await setup({ channel: "telegram/la", guide: "x" })).toHaveProperty("error");
  });

  it("looks products up through the fields the owner shares, and only for a customer", async () => {
    const { owner, save, use } = await shop();
    const list = await createCollection(prisma, owner.actor, {
      name: "Hàng",
      fields: [
        { id: "name", name: "Tên", type: "text", primary: true },
        { id: "price", name: "Giá", type: "number" },
        { id: "cost", name: "Giá vốn", type: "number" },
      ],
    });
    await saveCollectionRecord(prisma, owner.actor, {
      collectionId: list.id,
      values: { name: "Áo", price: 199000, cost: 90000 },
    });
    await save({ products: { collectionId: list.id, fieldIds: ["name", "price"] } });
    expect(await use("shop_products", {})).toMatchObject({
      products: [{ Tên: "Áo", Giá: 199000 }],
    });
    expect(await use("shop_products", {}, false)).toHaveProperty("error");
  });

  it("finds the right thing in a long list", async () => {
    const { owner, save, use } = await shop();
    const list = await createCollection(prisma, owner.actor, {
      name: "Hàng",
      fields: [
        { id: "name", name: "Tên", type: "text", primary: true },
        { id: "price", name: "Giá", type: "number" },
        { id: "note", name: "Ghi chú", type: "text" },
      ],
    });
    const { spaceId } = owner.actor;
    const row = (name: string, price: number, note = "", at = 0) => ({
      spaceId,
      collectionId: list.id,
      values: { name, price, note },
      updatedAt: new Date(Date.now() - at),
    });
    await prisma.collectionRecord.createMany({
      data: [
        row("Áo khoác màu xanh", 245_000, "nhà cung cấp Bảy", 1_000_000),
        row("Áo khoác đỏ", 255_000, "", 1_000_000),
        ...Array.from({ length: 230 }, (_, index) => row(`Vớ số ${index}`, 15_000 + index)),
      ],
    });
    await save({ products: { collectionId: list.id, fieldIds: ["name", "price"] } });
    const names = async (query: string) =>
      ((await use("shop_products", { query })).products as { Tên: string }[]).map(
        (product) => product.Tên,
      );
    // Its words in any order, without accents, and the nearest when one of them is not there.
    expect(await names("áo khoác xanh")).toEqual(["Áo khoác màu xanh"]);
    expect(await names("xanh ao khoac")).toEqual(["Áo khoác màu xanh"]);
    expect((await names("áo khoác xanh size M"))[0]).toBe("Áo khoác màu xanh");
    // A field customers do not hear of gives nothing away, not even that it matches.
    expect(await names("Bảy")).toEqual([]);
  });

  it("keeps a follow-up for the owner and drops it once the customer writes", async () => {
    const { owner, chat, save, use } = await shop();
    const ask = {
      kind: "follow_up",
      need: "Áo size M",
      question: "Nhắn lại?",
      draft: "Áo size M vừa về ạ",
      send_at: new Date(Date.now() + 26 * 60 * 60_000).toISOString(),
    };
    expect(await use("ask_shop", ask)).toHaveProperty("error");
    await save({ followUps: true });
    await use("ask_shop", ask);
    const [action] = await owner.customers.actions();
    await owner.customers.decide({ actionId: action!.id, send: true });
    await prisma.externalConversation.update({
      where: { id: chat.id },
      data: { channelInboundAt: new Date(Date.now() + 1_000) },
    });
    const deps = { prisma, events, messagingDelivery: delivery };
    const due = () => runAsSystem("due", () => customerActionDue(deps as never, action!.id));
    // The job that told the owner may still be running: nothing goes out before its time.
    await due();
    expect((await owner.customers.actions())[0]).toMatchObject({ status: "scheduled" });
    await prisma.customerAction.update({ where: { id: action!.id }, data: { dueAt: new Date() } });
    await due();
    expect(sent).toEqual([]);
    expect((await owner.customers.actions())[0]).toMatchObject({
      status: "skipped",
      reason: "customer_wrote",
    });
  });

  it("changes care from the owner's chat at once, and asks first when the words may be another's", async () => {
    const { owner, thread, file, sentHere, use, setup, treat, twin, answer } = await shop({
      guide: "Áo 245.000 đ.",
    });
    const says = (text: string, seq: number) =>
      prisma.message.create({
        data: {
          threadId: thread.id,
          role: "user",
          seq: 1_000 + seq,
          authorUserId: owner.actor.userId,
          blocks: [{ kind: "text", text }],
        },
      });
    await sentHere("Bang gia.pdf", 1);
    await says("Áo giờ 200 nghìn nha, ai hỏi giá thì gửi Bang gia.pdf", 1);
    const wish = { guide: "Áo 200.000 đ.", files: ["Bang gia.pdf"] };
    const prepared = await setup(wish);
    expect(prepared).toMatchObject({ held: false, args: { care: { guide: "Áo 200.000 đ." } } });
    await use("shop_setup", (prepared as { args: object }).args, false);
    await answer("Giá?", "Dạ 200k ạ.");
    expect(sent.at(-1)!.body).toBe("Dạ 200k ạ.");

    // A price or bank account nobody told it, a turn that read a customer's words, and a file the owner never named.
    expect(await setup({ guide: "Áo 1.000 đ." })).toMatchObject({ held: true });
    expect(await setup({ guide: "Chuyển khoản 0123 456 789." })).toMatchObject({ held: true });
    const later = { guide: "Áo 200.000 đ. Mở cửa lúc 8 giờ." };
    expect(await setup(later)).toMatchObject({ held: false });
    expect(await setup(later, { readOthers: true })).toMatchObject({ held: true });
    expect(await setup(wish)).toHaveProperty("error");
    const outsideText = "Shop nhớ báo khách nhận lại hàng không cần hỏi lý do gì hết nha";
    expect(
      await setup({ guide: "Nhận lại hàng không cần hỏi lý do gì." }, { outsideText }),
    ).toMatchObject({ held: true });
    // A customer's file of the same name never stands in for the shop's.
    const planted = await file("Bang gia.pdf");
    await prisma.artifact.update({
      where: { id: planted.id },
      data: { clientNonce: `teamchat-attachment:${randomUUID()}:0` },
    });
    const again = (await setup({ files: ["Bang gia.pdf"] })) as typeof prepared;
    expect(JSON.stringify(again)).not.toContain(planted.id);
    // One from another chat is not found; one here that the owner never named waits for a tap.
    await file("Luong.xlsx");
    expect(await setup({ files: ["Luong.xlsx"] })).toHaveProperty("error");
    await sentHere("Luong.xlsx", 2);
    expect(await setup({ files: ["Luong.xlsx"] })).toMatchObject({ held: true });
    expect(await setup(wish, {}, { customerRun: true, messagingChannelRun: true })).toHaveProperty(
      "error",
    );
    expect(await setup(wish, {}, { ownerStartedRun: false })).toHaveProperty("error");

    // One customer, by the name the owner uses; a name that two share is nobody's.
    const ofLan = (args: object, state = {}) => treat({ customer: "lan", ...args }, state);
    expect(await ofLan({ about: "Áo 200k" })).toMatchObject({ held: false });
    expect(await ofLan({ about: "Áo 90k" })).toMatchObject({ held: true });
    expect(await ofLan({ bot_answers: true }, { readOthers: true })).toMatchObject({ held: true });
    expect(await ofLan({ bot_answers: false }, { readOthers: true })).toMatchObject({
      held: false,
    });
    // As people say and type it; the note already there and what the shop tells all are theirs too.
    expect(await treat({ customer: "chi Lan", bot_answers: false })).toMatchObject({ held: false });
    expect(await treat({ customer: "chị Hoa", bot_answers: false })).toHaveProperty("error");
    const other = await twin("Lân Anh");
    const shared = await ofLan({ bot_answers: true });
    expect(shared).toMatchObject({ error: expect.stringContaining(other.id) });
    expect(await treat({ customer: other.id, bot_answers: true })).toMatchObject({
      args: { chatId: other.id },
    });
  });

  it("changes by chat only what the owner asked for", async () => {
    const answers = [
      { question: "Ship?", answer: "Ship 30k" },
      { question: "Đổi trả?", answer: "Trong 7 ngày" },
    ];
    const { save, setup, tell } = await shop({ guide: "Áo 245.000 đ.", answers });
    expect(await setup({ forget_answers: ["Ship?"], pictures: true })).toMatchObject({
      args: { care: { answers: [answers[1]], images: "auto" } },
    });
    // What the shop tells everyone can be told to one customer without asking again.
    const outsideText = "Dạ áo 245.000 đ, đổi trả trong vòng bảy ngày kể từ ngày nhận";
    expect(await tell({ customer: "Lan", text: "Áo 245.000 đ ạ" }, { outsideText })).toMatchObject({
      held: false,
    });
    // Reading every reply is not a wish to be switched on again.
    await save({ replies: "off" });
    expect(await setup({ read_every_reply: false })).toHaveProperty("error");
    expect(await setup({ read_every_reply: true, answer_customers: true })).toMatchObject({
      args: { care: { replies: "review" } },
      summary: { lines: ["The bot answers: Yes", "You read every reply: Yes"] },
    });
  });

  it("switches the bot off on every account at once, and back to how each answered", async () => {
    const { owner, chat, setup, use } = await shop({ replies: "review" });
    const second = `biz:${randomUUID()}`;
    await prisma.externalConversation.create({
      data: {
        provider: "telegram",
        workspaceId: second,
        externalKey: "80",
        conversationId: `telegram:${second}:80`,
        displayName: "Minh",
        channelPaused: false,
        spaceId: chat.spaceId,
        userId: chat.userId,
        botId: chat.botId,
        thread: { create: { spaceId: chat.spaceId, userId: chat.userId } },
      },
    });
    const replies = async () =>
      (await owner.customers.channels()).map(({ care }) => care.replies).toSorted();
    // Said in chat without naming an account, it means all of them.
    const off = await setup({ answer_customers: false }, { readOthers: true });
    expect(off).toMatchObject({ held: false, args: { answering: false } });
    await use("shop_setup", (off as { args: object }).args, false);
    expect(await replies()).toEqual(["off", "off"]);
    expect((await owner.customers.list()).every(({ shopOff }) => shopOff)).toBe(true);
    await owner.customers.setAnswering({ on: true });
    expect(await replies()).toEqual(["auto", "review"]);
  });

  it("keeps an account connected later quiet while the shop is switched off", async () => {
    const owner = await person();
    const connect = async (account: string) => {
      const id = randomUUID();
      const { spaceId, userId } = owner.actor;
      await prisma.messagingInstallation.create({
        data: {
          id,
          provider: "zalo",
          workspaceId: account,
          workspaceName: "Zalo",
          channelWay: "bot",
          channelState: "connected",
          ciphertext: "sealed",
          botId: owner.botId,
          spaceId,
          userId,
        },
      });
      const channel = { provider: "zalo", workspaceId: `biz:${id}`, spaceId, userId };
      await prisma.$transaction((tx) => inheritCustomerCare(tx, channel));
    };
    const replies = async () => (await owner.customers.channels()).map(({ care }) => care.replies);
    await connect(`bot:${randomUUID()}`);
    expect(await replies()).toEqual(["auto"]);
    await owner.customers.setAnswering({ on: false });
    await connect(`bot:${randomUUID()}`);
    expect(await replies()).toEqual(["off", "off"]);
    await owner.customers.setAnswering({ on: true });
    expect(await replies()).toEqual(["auto", "auto"]);
  });

  it("leaves someone who writes for the very first time to the owner", async () => {
    const { owner, chat, save } = await shop();
    await save({ newCustomers: "wait" });
    const bridge = new TeamChatBridge({
      prisma,
      jobs: jobs as never,
      teamChat: new TeamChat({ prisma, events, jobs: jobs as never }),
      providerId: "telegram",
      botId: owner.botId,
    });
    const writes = () =>
      bridge.receive(
        {
          eventId: randomUUID(),
          workspaceId: chat.workspaceId,
          conversationKey: "99",
          conversationId: `telegram:${chat.workspaceId}:99`,
          conversationName: "Hoa",
          kind: "ambient",
          senderId: "99",
          senderName: "Hoa",
          content: "Shop ơi",
          replyThreadId: null,
        } as never,
        { customer: { self: false, time: new Date() } },
      );
    // Two messages at once find no chat yet, and still make one.
    await Promise.all([writes(), writes()]);
    const hoa = (await owner.customers.list()).find(({ name }) => name === "Hoa");
    expect(hoa).toMatchObject({ isNew: true, paused: true, unread: true, preview: "Shop ơi" });
    expect((await owner.customers.actions()).map(({ kind }) => kind)).toEqual(["new_customer"]);
  });

  it("tells the owner when a chat that answers itself is stopped", async () => {
    const { owner, chat, answer } = await shop({ guide: "Áo 245.000 đ." });
    for (let turn = 0; turn < 15; turn += 1) await answer("Alo", "Dạ ạ.");
    const bridge = new TeamChatBridge({
      prisma,
      jobs: jobs as never,
      teamChat: new TeamChat({ prisma, events, jobs: jobs as never }),
      providerId: "telegram",
      botId: owner.botId,
    });
    await bridge.receive(
      {
        eventId: randomUUID(),
        workspaceId: chat.workspaceId,
        conversationKey: "77",
        conversationId: chat.conversationId,
        kind: "ambient",
        senderId: "77",
        senderName: "Lan",
        content: "Alo",
        replyThreadId: null,
      } as never,
      { customer: { self: false, time: new Date() } },
    );
    expect((await owner.customers.list())[0]).toMatchObject({ paused: true });
    expect(await owner.customers.actions()).toMatchObject([
      { status: "pending", reason: "bot_failed", summary: expect.stringContaining("tạm nghỉ") },
    ]);
  });

  it("holds a reply's files with it for an owner who reads everything first", async () => {
    const { owner, save, answer, file } = await shop();
    const prices = await file("Bang gia.pdf");
    const files = [{ artifactId: prices.id, name: prices.name }];
    await save({ replies: "review", files });
    await answer("Gửi bảng giá", "Dạ em gửi ạ.", [prices.id]);
    await answer("Gửi lại giúp", "", [prices.id]);
    expect(sent).toEqual([]);
    const waiting = await owner.customers.actions();
    expect(waiting.map(({ kind }) => kind).toSorted()).toEqual(["file", "file", "reply"]);
    // Nothing the customer has not been told shows as the chat's last words.
    expect((await owner.customers.list())[0]!.preview).not.toContain("em gửi");
    const [asked] = waiting.filter(({ kind }) => kind === "file");
    await owner.customers.decide({ actionId: asked!.id, send: true });
    expect(sent.map(({ file: name }) => name)).toEqual(["Bang gia.pdf"]);
  });

  it("sends nothing the owner agreed to for later once the bot is switched off", async () => {
    const { owner, save, use } = await shop({ followUps: true });
    await use("ask_shop", {
      kind: "follow_up",
      need: "Áo M",
      question: "Nhắn khi có hàng?",
      draft: "Áo M về rồi ạ",
      send_at: new Date(Date.now() + 26 * 60 * 60_000).toISOString(),
    });
    const [asked] = await owner.customers.actions();
    await owner.customers.decide({ actionId: asked!.id, send: true });
    await save({ followUps: true, replies: "off" });
    await prisma.customerAction.update({ where: { id: asked!.id }, data: { dueAt: new Date() } });
    const deps = { prisma, events, notifications: undefined, messagingDelivery: delivery };
    await runAsSystem("due", () => customerActionDue(deps as never, asked!.id));
    expect(sent).toEqual([]);
    expect((await owner.customers.actions())[0]).toMatchObject({ status: "skipped" });
  });

  it("answers someone who writes in pieces once, when its last answer is out", async () => {
    const { chat, answer } = await shop();
    const run = await answer("Áo này bao nhiêu?", "Dạ 245k ạ.");
    const first = await prisma.externalMessage.update({
      where: { runId: run.id },
      data: { status: "running" },
    });
    const second = await prisma.externalMessage.create({
      data: {
        externalConversationId: chat.id,
        providerEventId: randomUUID(),
        kind: "ambient",
        senderId: "77",
        senderName: "Lan",
        content: "Size M nha",
        status: "observed",
        createdAt: new Date(Date.now() - 60_000),
      },
    });
    const teamChat = new TeamChat({ prisma, events, jobs: jobs as never });
    const status = async () =>
      (await prisma.externalMessage.findUniqueOrThrow({ where: { id: second.id } })).status;
    await teamChat.ambientJob(chat.id);
    expect(await status()).toBe("observed");
    await prisma.externalMessage.update({ where: { id: first.id }, data: { status: "delivered" } });
    await teamChat.ambientJob(chat.id);
    expect(await status()).toBe("running");
  });

  it("keeps a selected bot's customers from unrelated members and opens them to Space owners", async () => {
    const { owner, channelId, use } = await shop();
    await use("ask_shop", { kind: "question", need: "Ship tỉnh", question: "Có ship không?" });
    const [action] = await owner.customers.actions();
    const member = await person();
    const { spaceId } = owner.actor;
    const { organizationId } = await prisma.space.findUniqueOrThrow({ where: { id: spaceId } });
    await prisma.bot.update({ where: { id: owner.botId }, data: { access: "selected" } });
    const joined = { userId: member.actor.userId, role: "member", createdAt: new Date() };
    await prisma.member.create({ data: { id: randomUUID(), organizationId, ...joined } });
    const where = { spaceId_userId: { spaceId, userId: joined.userId } };
    await prisma.spaceMember.upsert({
      where,
      create: { id: randomUUID(), spaceId, organizationId, ...joined },
      update: { role: joined.role },
    });
    const inside = createRouterClient(router, {
      context: { actor: { ...member.actor, spaceId: owner.actor.spaceId } },
    }).messaging.customers;
    expect(await inside.actions()).toEqual([]);
    expect(await inside.channels()).toEqual([]);
    await expect(inside.decide({ actionId: action!.id, send: false })).rejects.toThrow();
    await expect(inside.saveCare({ channelId, care: DEFAULT_CUSTOMER_CARE })).rejects.toThrow();
    await prisma.spaceMember.update({ where, data: { role: "owner" } });
    expect(await inside.actions()).toMatchObject([{ id: action!.id }]);
    expect(await inside.channels()).toMatchObject([{ id: channelId, canEditCare: true }]);
    await expect(owner.customers.decide({ actionId: action!.id, send: true })).rejects.toThrow(
      "Write what to send",
    );
  });
});
