import type {
  Actor,
  CustomerAction,
  CustomerActionKind,
  CustomerCare,
  CustomerChannel,
  CustomerChat,
  ShopPage,
} from "@rakazo/contracts";
import {
  CustomerActionKindSchema,
  CustomerCareSchema,
  DEFAULT_CUSTOMER_CARE,
} from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { requireVisibleCollection } from "../artifacts/collections.js";
import { visibleBotWhere } from "../bots/bot-access.js";
import type { Prisma, PrismaClient } from "../database/client.js";
import { customerChatWhere } from "./customer-chats.js";

type Db = PrismaClient | Prisma.TransactionClient;
type ChannelKey = { provider: string; workspaceId: string };

const NOTE = "note";
const RECENT_ACTIONS = 60;
/** Waiting longer than this, the customer has moved on. */
const PENDING_DAYS = 7;

const channelId = ({ provider, workspaceId }: ChannelKey) => `${provider}/${workspaceId}`;

export async function customerCare(prisma: Db, channel: ChannelKey): Promise<CustomerCare> {
  const { provider, workspaceId } = channel;
  const row = await prisma.customerChannel.findUnique({
    where: { provider_workspaceId: { provider, workspaceId } },
    select: { care: true },
  });
  return row
    ? CustomerCareSchema.parse({ ...DEFAULT_CUSTOMER_CARE, ...(row.care as object) })
    : DEFAULT_CUSTOMER_CARE;
}

/** Every channel this person's shop answers on, a connected one without customers included. */
export async function listCustomerChannels(
  prisma: PrismaClient,
  actor: Actor,
): Promise<CustomerChannel[]> {
  const own = { spaceId: actor.spaceId, userId: actor.userId };
  const bot = { archivedAt: null, AND: [visibleBotWhere(actor.userId, false)] };
  const [installed, groups] = await Promise.all([
    prisma.messagingInstallation.findMany({
      where: { ...own, channelState: { not: null }, bot },
      orderBy: { createdAt: "asc" },
      select: { id: true, provider: true, botId: true, channelState: true },
    }),
    prisma.externalConversation.groupBy({
      by: ["provider", "workspaceId", "botId"],
      where: customerChatWhere(actor),
      _count: { _all: true },
      _max: { updatedAt: true },
      orderBy: { _max: { updatedAt: "desc" } },
    }),
  ]);
  const channels = new Map<
    string,
    ChannelKey & { botId: string; connected: boolean; chats: number }
  >();
  for (const row of installed) {
    const key = { provider: row.provider, workspaceId: `biz:${row.id}` };
    channels.set(channelId(key), {
      ...key,
      botId: row.botId,
      connected: row.channelState === "connected",
      chats: 0,
    });
  }
  for (const { provider, workspaceId, botId, _count } of groups) {
    const key = channelId({ provider, workspaceId });
    const known = channels.get(key);
    if (known) known.chats += _count._all;
    else {
      // An account that was disconnected keeps its chats, and has nothing left to look after.
      const installationId = provider === "zalo" ? workspaceId.slice(4) : undefined;
      if (!installationId)
        channels.set(key, { provider, workspaceId, botId, connected: true, chats: _count._all });
    }
  }
  const rows = [...channels.values()];
  const [names, cares] = await Promise.all([
    prisma.bot.findMany({
      where: { id: { in: rows.map((row) => row.botId) } },
      select: { id: true, name: true },
    }),
    Promise.all(rows.map((row) => customerCare(prisma, row))),
  ]);
  return rows.map((row, index) => ({
    id: channelId(row),
    provider: row.provider,
    botId: row.botId,
    botName: names.find(({ id }) => id === row.botId)?.name ?? "",
    connected: row.connected,
    chats: row.chats,
    care: cares[index]!,
  }));
}

async function ownChannel(prisma: PrismaClient, actor: Actor, id: string) {
  const channel = (await listCustomerChannels(prisma, actor)).find((entry) => entry.id === id);
  if (!channel) throw new ClientError("NOT_FOUND", "Channel not found");
  const at = id.indexOf("/");
  return { channel, provider: id.slice(0, at), workspaceId: id.slice(at + 1) };
}

/** Saves what the owner allows, once every file and list in it is the owner's to give. */
export async function saveCustomerCare(
  prisma: PrismaClient,
  actor: Actor,
  id: string,
  care: CustomerCare,
): Promise<CustomerChannel> {
  const { channel, provider, workspaceId } = await ownChannel(prisma, actor, id);
  const artifactIds = [...new Set(care.files.map((file) => file.artifactId))];
  const [owned] = await Promise.all([
    prisma.artifact.count({
      where: { id: { in: artifactIds }, spaceId: actor.spaceId, userId: actor.userId },
    }),
    care.products && requireVisibleCollection(prisma, actor, care.products.collectionId),
  ]);
  if (owned !== artifactIds.length) throw new ClientError("NOT_FOUND", "File not found");
  await prisma.customerChannel.upsert({
    where: { provider_workspaceId: { provider, workspaceId } },
    create: { provider, workspaceId, spaceId: actor.spaceId, userId: actor.userId, care },
    update: { care, spaceId: actor.spaceId, userId: actor.userId },
  });
  return { ...channel, care };
}

/** Adds an approved answer to what the bot knows on this channel; the oldest gives way. */
export async function rememberCustomerAnswer(
  tx: Prisma.TransactionClient,
  channel: ChannelKey & { spaceId: string; userId: string },
  entry: CustomerCare["answers"][number],
) {
  const { provider, workspaceId, spaceId, userId } = channel;
  const care = await customerCare(tx, channel);
  const answers = [
    ...care.answers.filter(({ question }) => question !== entry.question),
    entry,
  ].slice(-200);
  const next = { ...care, answers };
  await tx.customerChannel.upsert({
    where: { provider_workspaceId: { provider, workspaceId } },
    create: { provider, workspaceId, spaceId, userId, care: next },
    update: { care: next },
  });
}

const ACTION = {
  id: true,
  kind: true,
  status: true,
  reason: true,
  summary: true,
  text: true,
  artifactId: true,
  messageId: true,
  dueAt: true,
  createdAt: true,
  externalConversationId: true,
  externalConversation: {
    select: { provider: true, displayName: true, participantNames: true, conversationId: true },
  },
  bot: { select: { name: true } },
} satisfies Prisma.CustomerActionSelect;

type Delivery = NonNullable<CustomerAction["delivery"]>;

/** How far each thread message got to the customer, by the least lucky of its pieces. */
export async function customerDeliveries(
  prisma: PrismaClient,
  messageIds: string[],
): Promise<Map<string, Delivery>> {
  const result = new Map<string, Delivery>();
  if (messageIds.length === 0) return result;
  const rows = await prisma.messagingOutbound.findMany({
    where: { kind: "team", sourceMessageId: { in: messageIds } },
    select: { sourceMessageId: true, status: true, providerHandle: true, deliveryStatus: true },
  });
  const worst: Delivery[] = ["sent", "sending", "unknown", "failed"];
  for (const row of rows) {
    const state: Delivery = row.providerHandle
      ? "sent"
      : row.status !== "failed"
        ? "sending"
        : row.deliveryStatus === "unknown"
          ? "unknown"
          : "failed";
    const known = result.get(row.sourceMessageId!) ?? "sent";
    result.set(row.sourceMessageId!, worst.indexOf(state) > worst.indexOf(known) ? state : known);
  }
  return result;
}

/** What waits for the owner, oldest first, then what happened lately. */
export async function listCustomerActions(
  prisma: PrismaClient,
  actor: Actor,
  id?: string,
): Promise<CustomerAction[]> {
  const where = {
    spaceId: actor.spaceId,
    userId: actor.userId,
    kind: { not: NOTE },
    ...(id && { id }),
  } satisfies Prisma.CustomerActionWhereInput;
  const since = new Date(Date.now() - PENDING_DAYS * 24 * 60 * 60_000);
  const waiting = { status: "pending", createdAt: { gt: since } };
  const [pending, recent] = await Promise.all([
    prisma.customerAction.findMany({
      where: { ...where, ...waiting },
      orderBy: { createdAt: "asc" },
      take: 200,
      select: ACTION,
    }),
    prisma.customerAction.findMany({
      where: { ...where, NOT: waiting },
      orderBy: { updatedAt: "desc" },
      take: RECENT_ACTIONS,
      select: ACTION,
    }),
  ]);
  const rows = [...pending, ...recent];
  const [files, deliveries] = await Promise.all([
    prisma.artifact.findMany({
      where: {
        id: { in: rows.flatMap((row) => row.artifactId ?? []) },
        spaceId: actor.spaceId,
      },
      select: { id: true, name: true },
    }),
    customerDeliveries(
      prisma,
      rows.flatMap((row) => row.messageId ?? []),
    ),
  ]);
  return rows.map((row) => ({
    id: row.id,
    chatId: row.externalConversationId,
    customer:
      row.externalConversation.displayName ?? row.externalConversation.participantNames[0] ?? "",
    provider: row.externalConversation.provider,
    botName: row.bot.name,
    kind: CustomerActionKindSchema.catch("other").parse(row.kind),
    status:
      row.status === "pending" && row.createdAt <= since
        ? "skipped"
        : (row.status as CustomerAction["status"]),
    reason: row.reason as CustomerAction["reason"],
    summary: row.summary,
    text: row.text,
    fileName: files.find((file) => file.id === row.artifactId)?.name ?? null,
    delivery: row.messageId ? deliveries.get(row.messageId) : undefined,
    dueAt: row.dueAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }));
}

export type NewCustomerAction = {
  runId?: string;
  kind: CustomerActionKind;
  status: CustomerAction["status"];
  reason?: CustomerAction["reason"];
  summary: string;
  text?: string;
  artifactId?: string;
  messageId?: string;
  dueAt?: Date;
};

type ActionChat = { id: string; spaceId: string; userId: string; botId: string };

export function createCustomerAction(tx: Db, chat: ActionChat, action: NewCustomerAction) {
  return tx.customerAction.create({
    data: {
      spaceId: chat.spaceId,
      userId: chat.userId,
      botId: chat.botId,
      externalConversationId: chat.id,
      ...action,
    },
    select: { id: true },
  });
}

/** Where a customer stands, one note a chat: `need` and `nextStep` are the bot's own words. */
export async function noteCustomer(
  tx: Prisma.TransactionClient,
  chat: ActionChat,
  note: NonNullable<CustomerChat["note"]>,
) {
  await tx.customerAction.deleteMany({
    where: { externalConversationId: chat.id, kind: NOTE },
  });
  await tx.customerAction.create({
    data: {
      spaceId: chat.spaceId,
      userId: chat.userId,
      botId: chat.botId,
      externalConversationId: chat.id,
      kind: NOTE,
      status: note.heat,
      summary: note.need,
      text: note.nextStep ?? null,
    },
  });
}

export async function customerNotes(
  prisma: PrismaClient,
  chatIds: string[],
): Promise<Map<string, NonNullable<CustomerChat["note"]>>> {
  const rows = await prisma.customerAction.findMany({
    where: { externalConversationId: { in: chatIds }, kind: NOTE },
    select: { externalConversationId: true, status: true, summary: true, text: true },
  });
  return new Map(
    rows.map((row) => [
      row.externalConversationId,
      {
        heat: row.status as "hot" | "warm" | "cold",
        need: row.summary,
        ...(row.text && { nextStep: row.text }),
      },
    ]),
  );
}

/** The owner's own pages, those on the shop screen first. */
export async function listShopPages(prisma: PrismaClient, actor: Actor): Promise<ShopPage[]> {
  const rows = await prisma.page.findMany({
    where: { spaceId: actor.spaceId, userId: actor.userId },
    orderBy: [{ shopPinnedAt: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }],
    take: 60,
    select: {
      id: true,
      title: true,
      icon: true,
      iconColor: true,
      shopPinnedAt: true,
      updatedAt: true,
    },
  });
  return rows.map(({ shopPinnedAt, updatedAt, iconColor, ...row }) => ({
    ...row,
    iconColor: iconColor as ShopPage["iconColor"],
    pinned: shopPinnedAt !== null,
    updatedAt: updatedAt.toISOString(),
  }));
}
