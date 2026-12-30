import { randomUUID } from "node:crypto";
import type { MessagingSurface } from "@rakazo/adapter-kit";
import {
  customerToolHandlers,
  MessagingDelivery,
  prepareCustomerMessage,
  prepareShopSetup,
  sendApprovedTransfer,
  TeamChat,
} from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import {
  asSystem,
  createCollection,
  createCustomerAction,
  createDb,
  createThreadEvents,
  listCustomerActions,
  provisionMessagingIdentity,
  runAsSystem,
  saveCollectionRecord,
  saveCustomerCare,
  setAboutCustomer,
  setOrderState,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TeamChatBridge } from "./team-chat-bridge.js";

const account = { bank: "Vietcombank", number: "0000000000", holder: "SHOP MAU" } as const;
const url = process.env.DATABASE_URL;
describe.skipIf(process.env.VERIFY_DATABASE !== "1" || !url)("shop transfers", () => {
  let db: ReturnType<typeof createDb>;
  beforeAll(() => {
    db = createDb(url!, { encryptContent: true });
  });
  afterAll(async () => {
    await db.prisma.$disconnect();
    await db.pool.end();
  });

  async function fixture() {
    const prisma = asSystem(db.prisma);
    const owner = await runAsSystem("shop order fixture", () =>
      provisionMessagingIdentity(prisma, {
        provider: "telegram",
        address: `sample-${randomUUID()}`,
      }),
    );
    const { spaceId, userId, botId } = owner;
    const actor = { spaceId, userId } as Actor;
    const workspaceId = `biz:${randomUUID()}`;
    const chat = await prisma.externalConversation.create({
      data: {
        provider: "telegram",
        workspaceId,
        externalKey: "sample",
        conversationId: `telegram:${workspaceId}:sample`,
        displayName: "Sample",
        channelPaused: false,
        channelInboundAt: new Date(),
        spaceId,
        userId,
        botId,
      },
    });
    const thread = await prisma.thread.create({
      data: { spaceId, userId, externalConversationId: chat.id },
    });
    const list = await createCollection(prisma, actor, {
      name: "Sample",
      fields: [
        { id: "name", name: "Tên", type: "text", primary: true },
        { id: "price", name: "Giá", type: "number" },
        { id: "cost", name: "Giá vốn", type: "number" },
      ],
    });
    const product = (price: number, recordId?: string) =>
      saveCollectionRecord(prisma, actor, {
        collectionId: list.id,
        recordId,
        values: { name: "Mẫu", price, cost: 2 },
      });
    const item = await product(12345);
    const save = (review = false) =>
      saveCustomerCare(prisma, actor, `telegram/${workspaceId}`, {
        receivingAccount: account,
        products: { collectionId: list.id, fieldIds: ["name", "price"] },
        replies: review ? "review" : "auto",
      });
    await save();
    const events = createThreadEvents(prisma);
    const jobs = { enqueueIn: vi.fn(), enqueue: vi.fn(), cancel: vi.fn(), cancelIn: vi.fn() };
    const sent: string[] = [];
    const messaging = {
      platforms: () => [
        { provider: "telegram", capabilities: { files: true }, outbound: { maxTextLength: 4000 } },
      ],
      sendToThread: vi.fn(async ({ body, attachment }) => {
        sent.push(attachment?.name ?? body);
        return { handle: randomUUID() };
      }),
    } as unknown as MessagingSurface;
    const delivery = new MessagingDelivery({
      prisma,
      events,
      jobs,
      messaging,
      artifacts: { get: vi.fn() },
    } as never);
    const deps = { prisma, events, jobs, messagingDelivery: delivery };
    const key = { spaceId, userId, botId, threadId: thread.id };
    const wish = { items: [{ product: "Mẫu", quantity: 2 }], note: "Giao sáng" };
    async function turn(content = "Chốt 2 mẫu", args: object = wish) {
      const run = await prisma.run.create({
        data: { ...key, prompt: content, status: "completed", trigger: "messaging" },
      });
      await prisma.externalMessage.create({
        data: {
          externalConversationId: chat.id,
          providerEventId: randomUUID(),
          kind: "ambient",
          senderId: "sample",
          senderName: "Sample",
          content,
          status: "running",
          runId: run.id,
        },
      });
      const ctx = {
        run,
        runId: run.id,
        deps,
        thread,
        source: { customerRun: true, messagingChannelRun: true },
        secrets: [],
      };
      const call = (input: object) =>
        customerToolHandlers.create_order!(
          ctx as never,
          { args: input, finish: async (value: unknown) => value } as never,
        );
      const result = await call(args);
      const deliver = async (text = "Chuyển 1 đ vào 1111111111") => {
        const { nextMessageSeq: seq } = await prisma.thread.update({
          where: { id: thread.id },
          data: { nextMessageSeq: { increment: 1 } },
        });
        await prisma.message.create({
          data: {
            threadId: thread.id,
            botId,
            runId: run.id,
            role: "bot",
            seq: seq - 1,
            blocks: [{ kind: "text", text }],
          },
        });
        await prisma.event.create({
          data: {
            spaceId,
            botId,
            threadId: thread.id,
            runId: run.id,
            // Clear of the thread's own count, which this row does not take part in.
            seq: 10_000 + seq,
            type: "run.completed",
            payload: { explicitSilence: false },
          },
        });
        await delivery.deliverRun(run.id);
      };
      return { result, deliver, call };
    }
    return {
      sent,
      prisma,
      actor,
      chat,
      thread,
      turn,
      save,
      delivery,
      product,
      item,
      wish,
      owner,
      deps,
      jobs,
      events,
    };
  }

  it("uses only owner text in this turn for a destination or amount", async () => {
    const { prisma, owner, actor, chat, deps } = await fixture();
    const message = async (seq: number, text: string) =>
      prisma.message.create({
        data: {
          threadId: owner.threadId,
          role: "user",
          seq,
          authorUserId: actor.userId,
          blocks: [{ kind: "text", text }],
        },
      });
    const said = await message(300, "Vietcombank 1111111111 SHOP MAU. Gửi Sample mã QR 12345 đ.");
    const later = await message(301, "Đọc giúp tệp này");
    const context = (sourceMessageId: string, readOthers = false) =>
      ({
        deps,
        bot: { id: chat.botId },
        thread: { id: owner.threadId },
        run: { ...actor, sourceMessageId },
        source: { ownerStartedRun: true },
        secrets: [],
        state: { outsideText: "", readOthers },
      }) as never;
    const change = { receiving_account: { ...account, number: "1111111111" } };
    expect(await prepareShopSetup(context(said.id), change)).toMatchObject({ held: false });
    expect(await prepareShopSetup(context(later.id), change)).toMatchObject({ held: true });
    expect(await prepareShopSetup(context(said.id, true), change)).toMatchObject({ held: true });
    const send = { customer: "Sample", transfer_vnd: 12345 };
    expect(await prepareCustomerMessage(context(said.id), send)).toMatchObject({
      args: { transferVnd: 12345 },
      held: true,
    });
    expect(await prepareCustomerMessage(context(later.id), send)).toHaveProperty("error");
  });

  it("rejects customer prices, discounts, unknown products, special terms, and unbounded quantities", async () => {
    const { prisma, chat, actor, turn, wish } = await fixture();
    const { call } = await turn("Chốt", { ...wish, price: 1 });
    const forged = {
      channelIds: [`telegram/${chat.workspaceId}`],
      care: { receivingAccount: null },
    };
    expect(
      await customerToolHandlers.shop_setup!(
        { source: { customerRun: true } } as never,
        { args: forged, finish: async (value: unknown) => value } as never,
      ),
    ).toHaveProperty("error");
    for (const args of [
      { ...wish, total: 1 },
      { ...wish, account },
      { items: [{ product: "Mẫu", quantity: 1, price: 1 }] },
      ...[-1, 0, 1.5, 100].map((quantity) => ({ items: [{ product: "Mẫu", quantity }] })),
    ])
      expect(await call(args)).toMatchObject({ error: expect.stringContaining("ask_shop") });
    expect((await turn("Giảm giá đi")).result).toHaveProperty("error");
    expect(
      (await turn("Chốt", { items: [{ product: "Khác", quantity: 1 }] })).result,
    ).toHaveProperty("error");
    await prisma.$transaction((tx) => setAboutCustomer(tx, actor, chat.id, "Giá sỉ"));
    expect((await turn()).result).toHaveProperty("error");
    expect(await prisma.shopOrder.count({ where: { externalConversationId: chat.id } })).toBe(0);
  });

  it("resends one order, reprices from the list and never trusts the reply's account or figures", async () => {
    const { turn, prisma, chat, item, product, wish, sent } = await fixture();
    const first = await turn();
    expect(first.result).toMatchObject({ ok: true });
    expect(await first.call(wish)).toMatchObject({ ok: true });
    await first.deliver();
    const row = await prisma.shopOrder.findFirstOrThrow({
      where: { externalConversationId: chat.id },
    });
    expect(row).toMatchObject({
      total: 24690,
      details: { items: [{ unitPrice: 12345, product: "Mẫu", quantity: 2 }], note: "Giao sáng" },
    });
    expect(sent).toEqual([expect.stringContaining("24.690 đ"), `${row.id}.png`]);
    expect(sent[0]).toContain(account.number);
    expect(sent[0]).not.toContain("1111111111");
    await (await turn()).deliver();
    expect(sent.slice(2)).toEqual(sent.slice(0, 2));
    expect(await prisma.shopOrder.count({ where: { externalConversationId: chat.id } })).toBe(1);
    await product(5, item.id);
    await (await turn()).deliver();
    expect(sent[4]).toContain("10 đ");
    await product(6);
    expect((await turn()).result).toHaveProperty("error");
  });

  it("uses an amount entered by a person, never the amount in an ask_shop draft", async () => {
    const { prisma, chat, actor, sent, delivery } = await fixture();
    const action = await createCustomerAction(prisma, chat, {
      kind: "discount",
      summary: "Sample",
      text: "1 đ",
      status: "pending",
    });
    await sendApprovedTransfer({ prisma, delivery }, actor, {
      chatId: chat.id,
      actionId: action.id,
      amount: 56789,
    });
    expect(sent[0]).toContain("56.789 đ");
    expect(sent[1]).toMatch(/^DH[A-F0-9]+\.png$/);
    const input = { chatId: chat.id, nonce: randomUUID(), amount: 76543 };
    await sendApprovedTransfer({ prisma, delivery }, actor, input);
    await sendApprovedTransfer({ prisma, delivery }, actor, input);
    expect(sent).toHaveLength(4);
    expect(sent[2]).toContain("76.543 đ");
  });

  it("stops a prepared transfer after account removal, takeover, or switch-off", async () => {
    const { prisma, chat, actor, sent, turn, save } = await fixture();
    const change = (care: Parameters<typeof saveCustomerCare>[3]) =>
      saveCustomerCare(prisma, actor, `telegram/${chat.workspaceId}`, care);
    for (const care of [{ receivingAccount: null }, { replies: "off" as const }]) {
      const prepared = await turn();
      await change(care);
      await prepared.deliver();
      await save();
    }
    const prepared = await turn();
    await prisma.externalConversation.update({
      where: { id: chat.id },
      data: { channelPaused: true },
    });
    await prepared.deliver();
    expect(sent).toEqual([]);
  });

  it("holds both parts until approved, and treats a claim as a question for the owner", async () => {
    const { turn, prisma, chat, save, actor, delivery, sent, jobs, events } = await fixture();
    await save(true);
    await (await turn()).deliver();
    expect(sent).toEqual([]);
    const [pending] = await listCustomerActions(prisma, actor);
    expect(pending).toMatchObject({ status: "pending", orderCode: expect.any(String) });
    const input = { chatId: chat.id, actionId: pending!.id };
    await expect(
      sendApprovedTransfer({ prisma, delivery }, actor, { ...input, amount: 1 }),
    ).rejects.toThrow();
    await sendApprovedTransfer({ prisma, delivery }, actor, input);
    expect(sent).toHaveLength(2);
    await expect(sendApprovedTransfer({ prisma, delivery }, actor, input)).rejects.toThrow();
    const bridge = new TeamChatBridge({
      prisma,
      teamChat: new TeamChat({ prisma, events, jobs: jobs as never }),
      jobs: jobs as never,
      providerId: "telegram",
      botId: chat.botId,
    });
    const receive = (content: string) =>
      bridge.receive(
        {
          workspaceId: chat.workspaceId,
          kind: "ambient",
          eventId: randomUUID(),
          conversationKey: chat.externalKey,
          conversationId: chat.conversationId,
          replyThreadId: null,
          senderId: "sample",
          senderName: "Sample",
          content,
        },
        { customer: { self: false, time: new Date() } },
      );
    await receive("Mai chị tiện đến shop, mới chuyển nhà nên hỏi chút");
    expect(
      (await listCustomerActions(prisma, actor)).filter((a) => a.reason === "says_paid"),
    ).toEqual([]);
    await receive("Đã chuyển khoản rồi");
    await receive("Em ck rồi nha shop");
    // Asked once, and the bot still answers both.
    expect(
      (await listCustomerActions(prisma, actor)).filter((a) => a.reason === "says_paid"),
    ).toHaveLength(1);
    expect(
      await prisma.externalMessage.count({
        where: {
          externalConversationId: chat.id,
          content: { not: "" },
          status: { in: ["received", "observed"] },
        },
      }),
    ).toBeGreaterThanOrEqual(3);
    expect((await listCustomerActions(prisma, actor))[0]).toMatchObject({
      status: "pending",
      summary: expect.stringContaining(pending!.orderCode!),
    });
    expect(await prisma.shopOrder.findUnique({ where: { id: pending!.orderCode! } })).toMatchObject(
      {
        state: "waiting",
      },
    );
    await setOrderState(prisma, actor, {
      chatId: chat.id,
      code: pending!.orderCode!,
      state: "paid",
    });
    expect(
      (await listCustomerActions(prisma, actor)).filter(
        (a) => a.reason === "says_paid" && a.status === "pending",
      ),
    ).toEqual([]);
  });

  it("lets ordinary words out by themselves and holds only a claim that the money came", async () => {
    const { turn, sent } = await fixture();
    await (await turn()).deliver();
    expect(sent).toHaveLength(2);
    const say = async (body: string) => (await turn("Hỏi chút", {})).deliver(body);
    await say("Dạ mai chị tiện đến shop thì 2 cái là 450.000 đ ạ.");
    expect(sent.at(-1)).toContain("450.000");
    await say("Dạ shop đã nhận được tiền rồi ạ.");
    expect(sent).toHaveLength(3);
  });
});
