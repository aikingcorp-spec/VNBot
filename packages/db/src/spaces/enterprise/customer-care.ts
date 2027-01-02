// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import type {
  Actor,
  CustomerAction,
  CustomerActionKind,
  CustomerCare,
  CustomerChannel,
  ShopPage,
} from "@rakazo/contracts";
import {
  CUSTOMER_WAITING_LIMIT,
  CustomerActionKindSchema,
  CustomerActionReasonSchema,
  CustomerCareSchema,
  DEFAULT_CUSTOMER_CARE,
  ZaloWaySchema,
} from "@rakazo/contracts";
import { ClientError, isTelegramProvider, keysetTake } from "@rakazo/core";
import { z } from "zod";
import { requireVisibleCollection } from "../../artifacts/collections.js";
import { zaloPlanHolds } from "../../billing/enterprise/channel-plan.js";
import { assertEditableBotInSpace, canEditBotRecord } from "../../bots/bot-access.js";
import { advisoryLock, customerCareLock } from "../../database/advisory-locks.js";
import type { Prisma, PrismaClient } from "../../database/client.js";
import { readJsonColumn } from "../../database/json-column.js";
import { runAsSystem, runAsTenant } from "../../database/row-security.js";
import type { CustomerActionChat } from "./customer-chats.js";
import {
  CUSTOMER_ABOUT,
  CUSTOMER_NOTE,
  customerChatWhere,
  customerDeliveries,
  shopAccess,
} from "./customer-chats.js";

type Db = PrismaClient | Prisma.TransactionClient;
type CareDb = Pick<PrismaClient, "customerChannel">;
type ChannelKey = { provider: string; workspaceId: string };

const RECENT_ACTIONS = 60;

const channelId = ({ provider, workspaceId }: ChannelKey) => `${provider}/${workspaceId}`;

// Rows written before "ask" was removed still carry it: their owner had switched pictures on.
const StoredCustomerCareSchema = CustomerCareSchema.extend({
  images: z
    .enum(["off", "ask", "auto"])
    .transform((value): CustomerCare["images"] => (value === "off" ? "off" : "auto")),
  // Off because the bot or its connection changed, and not by the owner's choice.
  botChanged: z.boolean(),
}).partial();

type SavedCare = CustomerCare & { botChanged?: boolean };

export async function customerCare(prisma: CareDb, channel: ChannelKey): Promise<SavedCare> {
  const { provider, workspaceId } = channel;
  const row = await prisma.customerChannel.findUnique({
    where: { provider_workspaceId: { provider, workspaceId } },
    select: { id: true, care: true },
  });
  if (!row) return DEFAULT_CUSTOMER_CARE;
  // A row saved before a setting existed takes that setting's default.
  const saved = readJsonColumn(
    StoredCustomerCareSchema,
    row.care,
    { table: "customer_channels", column: "care", id: row.id },
    "reject",
  );
  return { ...DEFAULT_CUSTOMER_CARE, ...saved };
}

/**
 * Whether this person's Space has a shop channel to speak of: one query, for every turn that needs
 * only that. Row security shows a teammate's account here once a customer has written to it.
 */
export async function hasCustomerChannel(
  prisma: Pick<PrismaClient, "$queryRaw">,
  { spaceId }: Pick<Actor, "spaceId">,
): Promise<boolean> {
  const [row] = await prisma.$queryRaw<{ found: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM messaging_installations
      WHERE "spaceId" = ${spaceId} AND "channelState" IS NOT NULL
    ) OR EXISTS (
      SELECT 1 FROM external_conversations
      WHERE "spaceId" = ${spaceId} AND "channelPaused" IS NOT NULL
    ) AS found`;
  return row?.found === true;
}

/** Only the channel metadata is shared. Installation rows also contain private login material. */
async function shopChannels(prisma: PrismaClient, actor: Actor) {
  const { spaceId, userId } = actor;
  const { owner, bot, chat } = await shopAccess(prisma, actor);
  const [installed, groups] = await Promise.all([
    runAsSystem("read shop channel metadata for accessible bots", () =>
      prisma.messagingInstallation.findMany({
        where: { spaceId, channelState: { not: null }, bot },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          provider: true,
          userId: true,
          botId: true,
          channelState: true,
          channelWay: true,
        },
      }),
    ),
    prisma.externalConversation.groupBy({
      by: ["provider", "workspaceId", "botId", "userId"],
      where: chat,
      _count: { _all: true },
      _max: { updatedAt: true, channelInboundAt: true },
      orderBy: { _max: { updatedAt: "desc" } },
    }),
  ]);
  if (!installed.length && !groups.length) return [];
  type Found = ChannelKey & { userId: string } & Pick<
      CustomerChannel,
      "way" | "botId" | "connected" | "chats"
    >;
  const channels = new Map<string, Found>();
  const held = await zaloPlanHolds(
    prisma,
    spaceId,
    installed.filter((row) => row.provider === "zalo"),
  );
  for (const row of installed) {
    const key = { provider: row.provider, workspaceId: `biz:${row.id}` };
    channels.set(channelId(key), {
      ...key,
      userId: row.userId,
      way: ZaloWaySchema.nullable().catch(null).parse(row.channelWay),
      botId: row.botId,
      connected: row.channelState === "connected" && !held.has(row.id),
      chats: 0,
    });
  }
  let left: Found | undefined;
  for (const { provider, workspaceId, botId, userId, _count } of groups) {
    const key = channelId({ provider, workspaceId });
    const known = channels.get(key);
    if (known) known.chats += _count._all;
    else {
      // An account that was disconnected keeps its chats, and has nothing left to look after.
      const installationId = provider === "zalo" ? workspaceId.slice(4) : undefined;
      if (!installationId)
        channels.set(key, {
          provider,
          workspaceId,
          way: null,
          userId,
          botId,
          connected: true,
          chats: _count._all,
        });
      else
        left ??= {
          provider,
          workspaceId,
          way: null,
          userId,
          botId,
          connected: false,
          chats: _count._all,
        };
    }
  }
  // With nothing connected any more, the last account keeps the shop and its history in reach.
  if (channels.size === 0 && left) channels.set(channelId(left), left);
  const rows = [...channels.values()];
  // A business account connected again writes through its new connection only.
  const replaced = ({ provider, workspaceId, botId, userId }: Found) => {
    const ofBot = groups.filter(
      (row) => row.provider === provider && row.botId === botId && row.userId === userId,
    );
    const servedAt = (row?: (typeof groups)[number]) => Number(row?._max.channelInboundAt ?? 0);
    const own = servedAt(ofBot.find((row) => row.workspaceId === workspaceId));
    return ofBot.some((row) => servedAt(row) > own);
  };
  // Telegram's business account goes with the owner's own link to the bot.
  const [links, bots] = await Promise.all([
    prisma.messagingIdentity.findMany({
      where: { spaceId, botId: { in: rows.map((row) => row.botId) } },
      select: { provider: true, botId: true, userId: true },
    }),
    prisma.bot.findMany({
      where: { ...bot, id: { in: rows.map((row) => row.botId) } },
      select: {
        id: true,
        name: true,
        userId: true,
        conversationMode: true,
        access: true,
        spaceRole: true,
        members: { where: { userId }, select: { role: true } },
      },
    }),
  ]);
  return Promise.all(
    rows.flatMap((row) => {
      const current = bots.find((b) => b.id === row.botId);
      if (!current) return [];
      const canEditCare = canEditBotRecord(current, userId, owner, current.members[0]?.role);
      return runAsTenant({ spaceId, userId: row.userId }, async () => {
        const care = await customerCare(prisma, row);
        const channel: CustomerChannel = {
          id: channelId(row),
          provider: row.provider,
          way: row.way,
          botId: row.botId,
          botName: current.name,
          connected:
            row.provider === "zalo"
              ? row.connected
              : !replaced(row) &&
                links.some(
                  (link) =>
                    link.provider === row.provider &&
                    link.botId === row.botId &&
                    link.userId === row.userId,
                ),
          chats: row.chats,
          canEditCare,
          botChanged: care.botChanged,
          care: canEditCare ? care : { ...DEFAULT_CUSTOMER_CARE, replies: care.replies },
        };
        return {
          channel,
          userId: row.userId,
          provider: row.provider,
          workspaceId: row.workspaceId,
        };
      });
    }),
  );
}

export async function listCustomerChannels(
  prisma: PrismaClient,
  actor: Actor,
): Promise<CustomerChannel[]> {
  return (await shopChannels(prisma, actor)).map(({ channel }) => channel);
}

export async function editableCustomerChannel(prisma: PrismaClient, actor: Actor, id: string) {
  const found = (await shopChannels(prisma, actor)).find((entry) => entry.channel.id === id);
  if (!found) throw new ClientError("NOT_FOUND", "Channel not found");
  if (!found.channel.canEditCare) throw new ClientError("FORBIDDEN", "Cannot edit this channel");
  return found;
}

/**
 * Counting a channel's allowance and changing what it may do happen one at a time, whichever
 * process does it: an answer approved during a save must not be written over by it.
 */
export async function lockCustomerChannel(
  tx: Prisma.TransactionClient,
  { provider, workspaceId }: ChannelKey,
) {
  await advisoryLock(tx, customerCareLock(provider, workspaceId));
}

type EditableChannel = Awaited<ReturnType<typeof editableCustomerChannel>>;

/** The actor authorizes a change, but the saved settings always belong to the account. */
async function updateCare(
  prisma: PrismaClient,
  actor: Actor,
  { channel, userId, provider, workspaceId }: EditableChannel,
  change: (now: SavedCare) => SavedCare,
) {
  const { spaceId } = actor;
  const key = { provider, workspaceId };
  const care = await runAsTenant({ spaceId, userId }, () =>
    prisma.$transaction(async (tx) => {
      await lockCustomerChannel(tx, key);
      await assertEditableBotInSpace(tx, actor, channel.botId);
      // A slow save must not change the care of a replacement bot.
      if (
        channel.way &&
        !(await tx.messagingInstallation.findFirst({
          where: { id: workspaceId.slice(4), provider, spaceId, userId, botId: channel.botId },
          select: { id: true },
        }))
      )
        throw new ClientError("NOT_FOUND", "Channel not found");
      const next = change(await customerCare(tx, key));
      await tx.customerChannel.upsert({
        where: { provider_workspaceId: key },
        create: { ...key, spaceId, userId, account: await channelAccount(tx, key), care: next },
        update: { care: next },
      });
      return next;
    }),
  );
  return { ...channel, care, botChanged: care.botChanged };
}

export async function saveCustomerCare(
  prisma: PrismaClient,
  actor: Actor,
  id: string,
  change: Partial<CustomerCare>,
): Promise<CustomerChannel> {
  const found = await editableCustomerChannel(prisma, actor, id);
  await requireOwnedCare(prisma, actor, change, found.channel.care);
  return updateCare(prisma, actor, found, (now) => ({
    ...(change.replies === "off" ? switchedOff(now) : now),
    ...change,
    ...(change.replies && { botChanged: undefined }),
  }));
}

/** Off, remembering how the bot answered for when it is switched on again. */
const switchedOff = (now: CustomerCare): CustomerCare => ({
  ...now,
  ...(now.replies !== "off" && { replies: "off", repliesWhenOn: now.replies }),
});

/** Switches the bot off for customers, or back to how it answered, on `ids` or everywhere. */
export async function setShopAnswering(
  prisma: PrismaClient,
  actor: Actor,
  on: boolean,
  ids?: readonly string[],
): Promise<CustomerChannel[]> {
  const editable = (await listCustomerChannels(prisma, actor)).filter(
    (channel) => channel.canEditCare,
  );
  if (ids?.some((id) => !editable.some((channel) => channel.id === id)))
    throw new ClientError("NOT_FOUND", "Channel not found");
  for (const { id, care } of editable)
    if ((!ids || ids.includes(id)) && (care.replies === "off") === on)
      await saveCustomerCare(prisma, actor, id, { replies: on ? care.repliesWhenOn : "off" });
  return listCustomerChannels(prisma, actor);
}

/** What someone sent in a chat app is a private copy of theirs, whatever it is called. */
export const notFromCustomers = {
  // The owner's own files mostly carry no nonce, and NULL fails a bare NOT.
  OR: [{ clientNonce: null }, { NOT: { clientNonce: { startsWith: "teamchat-attachment:" } } }],
} satisfies Prisma.ArtifactWhereInput;

/** The chat app account behind an installed channel; null while it signs in or for others. */
async function channelAccount(tx: Db, { provider, workspaceId }: ChannelKey) {
  const installed = await tx.messagingInstallation.findFirst({
    where: { provider, id: workspaceId.replace(/^biz:/, "") },
    select: { workspaceId: true },
  });
  return installed && !installed.workspaceId.startsWith("pending:") ? installed.workspaceId : null;
}

/**
 * An account connected again gets a new channel id. What its owner taught the bot there comes
 * back with it; another account starts with nothing, for it may be another shop. Either way it
 * stays quiet while the owner keeps every other channel of theirs switched off.
 */
export async function inheritCustomerCare(
  tx: Prisma.TransactionClient,
  { provider, workspaceId, spaceId, userId }: ChannelKey & Pick<Actor, "spaceId" | "userId">,
) {
  const account = await channelAccount(tx, { provider, workspaceId });
  if (!account) return;
  const own = { provider_workspaceId: { provider, workspaceId } };
  if (await tx.customerChannel.findUnique({ where: own, select: { id: true } })) {
    await tx.customerChannel.update({ where: own, data: { account } });
    return;
  }
  const last = await tx.customerChannel.findFirst({
    where: { provider, account, spaceId, userId },
    orderBy: { updatedAt: "desc" },
    select: { workspaceId: true },
  });
  const others = await tx.messagingInstallation.findMany({
    where: {
      spaceId,
      userId,
      channelState: { not: null },
      id: { not: workspaceId.replace(/^biz:/, "") },
    },
    select: { id: true, provider: true },
  });
  const cares = await Promise.all(
    others.map((row) => customerCare(tx, { provider: row.provider, workspaceId: `biz:${row.id}` })),
  );
  const quiet = cares.length > 0 && cares.every(({ replies }) => replies === "off");
  if (!last && !quiet) return;
  const care = last
    ? await customerCare(tx, { provider, workspaceId: last.workspaceId })
    : DEFAULT_CUSTOMER_CARE;
  await tx.customerChannel.create({
    data: {
      provider,
      workspaceId,
      spaceId,
      userId,
      account,
      care: {
        ...care,
        ...(quiet && care.replies !== "off" && { replies: "off", repliesWhenOn: care.replies }),
      },
    },
  });
}

type BusinessChannel = ChannelKey & Pick<Actor, "spaceId" | "userId">;

/** Every channel of one person's Telegram Business: one for each connection and bot. */
const businessOf = (userId: string) => ({
  userId,
  provider: { startsWith: "telegram" },
  workspaceId: { startsWith: "biz:" },
});

/**
 * Before the first customer message on a Telegram Business channel is taken. The owner's first
 * channel answers as its settings say; one that comes after another, through a new bot or a new
 * connection, answers nobody until the owner turns replies on.
 */
export async function openBusinessChannel(prisma: PrismaClient, channel: BusinessChannel) {
  const { provider, workspaceId, spaceId, userId } = channel;
  const key = { provider, workspaceId };
  const row = { where: { provider_workspaceId: key }, select: { id: true } };
  if (await prisma.customerChannel.findUnique(row)) return;
  const earlier = { ...businessOf(userId), NOT: key };
  const [used, otherRow, otherChat] = await Promise.all([
    prisma.externalConversation.findFirst({ where: key, select: { id: true } }),
    prisma.customerChannel.findFirst({ where: earlier, select: { id: true } }),
    prisma.externalConversation.findFirst({ where: earlier, select: { id: true } }),
  ]);
  const changed = !used && (otherRow || otherChat);
  // Kept in either case: the row outlives its bot, and shows the next channel it is not the first.
  await prisma.customerChannel.createMany({
    data: [{ ...key, spaceId, userId, care: changed ? { replies: "off", botChanged: true } : {} }],
    skipDuplicates: true,
  });
}

/** In the transaction that links a bot: what it answered by itself before does not come back. */
export async function silenceBusinessChannels(
  tx: Prisma.TransactionClient,
  { provider, userId, botId }: { provider: string; userId: string; botId: string },
) {
  if (!isTelegramProvider(provider)) return;
  const channels = await tx.externalConversation.findMany({
    where: { ...businessOf(userId), botId },
    distinct: ["provider", "workspaceId"],
    orderBy: [{ provider: "asc" }, { workspaceId: "asc" }],
    select: { provider: true, workspaceId: true, spaceId: true },
  });
  for (const { spaceId, ...key } of channels) {
    await lockCustomerChannel(tx, key);
    const now = await customerCare(tx, key);
    const care = { ...switchedOff(now), botChanged: true };
    await tx.customerChannel.upsert({
      where: { provider_workspaceId: key },
      create: { ...key, spaceId, userId, care },
      update: { care },
    });
  }
}

/** Refuses care that hands out a file or list which is not this person's. */
export async function requireOwnedCare(
  prisma: PrismaClient,
  actor: Actor,
  care: Partial<CustomerCare>,
  before: CustomerCare,
) {
  const artifactIds = [
    ...new Set(
      (care.files ?? [])
        .filter((file) => !before.files.some((old) => old.artifactId === file.artifactId))
        .map((file) => file.artifactId),
    ),
  ];
  const [owned] = await Promise.all([
    prisma.artifact.count({
      where: {
        id: { in: artifactIds },
        spaceId: actor.spaceId,
        userId: actor.userId,
        ...notFromCustomers,
      },
    }),
    care.products && requireVisibleCollection(prisma, actor, care.products.collectionId),
  ]);
  if (owned !== artifactIds.length) throw new ClientError("NOT_FOUND", "File not found");
}

/** Adds an approved answer to what the bot knows on this channel; the oldest gives way. */
export async function rememberCustomerAnswer(
  prisma: PrismaClient,
  actor: Actor,
  channel: EditableChannel,
  entry: CustomerCare["answers"][number],
) {
  await updateCare(prisma, actor, channel, (care) => ({
    ...care,
    answers: [...care.answers.filter(({ question }) => question !== entry.question), entry].slice(
      -200,
    ),
  }));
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
    select: {
      provider: true,
      workspaceId: true,
      displayName: true,
      participantNames: true,
      conversationId: true,
      botId: true,
      bot: { select: { name: true } },
    },
  },
} satisfies Prisma.CustomerActionSelect;

/** When the shop's day began, Vietnam time. */
export function shopDayStart(now = Date.now()): Date {
  const day = 24 * 60 * 60_000;
  const offset = 7 * 60 * 60_000;
  return new Date(Math.floor((now + offset) / day) * day - offset);
}

/** What waits for the owner, oldest first, then what happened lately. */
export async function listCustomerActions(
  prisma: PrismaClient,
  actor: Actor,
  id?: string,
): Promise<CustomerAction[]> {
  const where = {
    spaceId: actor.spaceId,
    externalConversation: await customerChatWhere(prisma, actor),
    kind: { notIn: [CUSTOMER_NOTE, CUSTOMER_ABOUT] },
    status: { not: "making" },
    ...(id && { id }),
  } satisfies Prisma.CustomerActionWhereInput;
  const waiting = { status: "pending" };
  const [pending, recent] = await Promise.all([
    prisma.customerAction.findMany({
      where: { AND: [where, waiting] },
      orderBy: { createdAt: "asc" },
      take: keysetTake(CUSTOMER_WAITING_LIMIT),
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
      rows.map((row) => row.externalConversation.conversationId),
      rows.flatMap((row) => row.messageId ?? []),
    ),
  ]);
  return rows.map((row) => ({
    id: row.id,
    chatId: row.externalConversationId,
    customer:
      row.externalConversation.displayName ?? row.externalConversation.participantNames[0] ?? "",
    provider: row.externalConversation.provider,
    channelId: channelId(row.externalConversation),
    botId: row.externalConversation.botId,
    botName: row.externalConversation.bot.name,
    kind: CustomerActionKindSchema.catch("other").parse(row.kind),
    status: row.status as CustomerAction["status"],
    reason: CustomerActionReasonSchema.nullable().catch(null).parse(row.reason),
    summary: row.summary,
    text: row.text,
    fileName:
      row.kind === "image"
        ? null
        : (files.find((file) => file.id === row.artifactId)?.name ?? null),
    pictureId: row.kind === "image" ? row.artifactId : null,
    // A message goes to the outbox only once the bot's turn ends.
    delivery: row.messageId ? (deliveries.get(row.messageId) ?? "sending") : undefined,
    dueAt: row.dueAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }));
}

type NewCustomerAction = {
  runId?: string;
  kind: CustomerActionKind;
  /** "making": a picture whose allowance is taken and which is not there yet; never listed. */
  status: CustomerAction["status"] | "making";
  reason?: CustomerAction["reason"];
  summary: string;
  text?: string;
  artifactId?: string;
  messageId?: string;
  dueAt?: Date;
};

export function createCustomerAction(tx: Db, chat: CustomerActionChat, action: NewCustomerAction) {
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
