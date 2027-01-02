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
import { businessConnection } from "../../bots/business-chats.js";
import { advisoryLock, customerCareLock } from "../../database/advisory-locks.js";
import type { Prisma, PrismaClient } from "../../database/client.js";
import { readJsonColumn } from "../../database/json-column.js";
import { runAsSystem, runAsSystemInTransaction, runAsTenant } from "../../database/row-security.js";
import type { CustomerActionChat } from "./customer-chats.js";
import {
  businessAccounts,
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
}).partial();

export async function customerCare(prisma: CareDb, channel: ChannelKey): Promise<CustomerCare> {
  const { provider, workspaceId } = channel;
  const row = await prisma.customerChannel.findUnique({
    where: { provider_workspaceId: { provider, workspaceId } },
    select: { id: true, care: true },
  });
  // A row saved before a setting existed takes that setting's default.
  return { ...DEFAULT_CUSTOMER_CARE, ...(row && savedCare(row)) };
}

const savedCare = (row: { id: string; care: unknown }) =>
  readJsonColumn(
    StoredCustomerCareSchema,
    row.care,
    { table: "customer_channels", column: "care", id: row.id },
    "reject",
  );

type OwnedChannel = ChannelKey & Pick<Actor, "spaceId" | "userId">;

/** The owner's side first: what to keep when nothing says which of several settings is right. */
const quietFirst = ({ replies, newCustomers }: Partial<CustomerCare>) =>
  replies === "off" ? 0 : replies === "review" ? 1 : newCustomers === "wait" ? 2 : 3;

/**
 * A channel's care as its next message finds it. Telegram gives each bot and each connection its
 * own channel, while who answers is the business account's: it comes from the channel that served
 * the account last, unless this one was saved after that. `account` names it when a message does.
 */
async function currentCare(db: Db, channel: OwnedChannel, account?: string) {
  const { provider, workspaceId, spaceId, userId } = channel;
  if (!isTelegramProvider(provider)) return { care: await customerCare(db, channel) };
  const business = { provider, userId, workspaceId: { startsWith: "biz:" } };
  const [rows, served] = await Promise.all([
    db.customerChannel.findMany({
      where: business,
      select: {
        id: true,
        workspaceId: true,
        spaceId: true,
        account: true,
        care: true,
        updatedAt: true,
      },
    }),
    db.externalConversation.groupBy({
      by: ["workspaceId"],
      where: business,
      _max: { channelInboundAt: true, createdAt: true },
    }),
  ]);
  const servedAt = (id: string) => {
    const last = served.find((row) => row.workspaceId === id)?._max;
    return (last?.channelInboundAt ?? last?.createdAt)?.getTime() ?? 0;
  };
  const channels = rows.map(({ updatedAt, care, ...row }) => ({
    ...row,
    connection: businessConnection(row.workspaceId),
    saved: savedCare({ id: row.id, care }),
    savedAt: updatedAt.getTime(),
    servedAt: servedAt(row.workspaceId),
  }));
  const accounts = businessAccounts(rows);
  const connection = businessConnection(workspaceId);
  const mine = account ?? accounts.get(connection);
  const own = channels.find((row) => row.workspaceId === workspaceId);
  // A channel whose owner never chose who answers has no choice to hand on.
  const others = channels.filter((row) => row !== own && row.saved.replies);
  let from = others
    .filter(
      (row) => row.connection === connection || (mine && accounts.get(row.connection) === mine),
    )
    .sort((a, b) => b.servedAt - a.servedAt)[0];
  if (from) {
    const moved =
      from.servedAt > servedAt(workspaceId) &&
      Math.max(from.servedAt, from.savedAt) > (own?.savedAt ?? 0);
    if (!moved) from = undefined;
  } else if (!own && !servedAt(workspaceId)) {
    // A new connection, beside older ones no message has named the account of yet.
    from = others
      .filter((row) => !accounts.has(row.connection))
      .sort((a, b) => quietFirst(a.saved) - quietFirst(b.saved))[0];
  }
  if (!from) return { own, care: { ...DEFAULT_CUSTOMER_CARE, ...own?.saved } };
  const sameShop = from.connection === connection && from.spaceId === spaceId;
  const { replies, repliesWhenOn, newCustomers } = { ...DEFAULT_CUSTOMER_CARE, ...from.saved };
  const care: CustomerCare = {
    ...DEFAULT_CUSTOMER_CARE,
    ...(own?.saved ?? (sameShop ? from.saved : undefined)),
    replies,
    repliesWhenOn,
    newCustomers,
  };
  return { own, care, moved: true };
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
        const { care } = await currentCare(prisma, { ...row, spaceId });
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
  change: (now: CustomerCare) => CustomerCare,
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
      const { care: now } = await runAsSystemInTransaction(
        tx,
        "read who answers on the account's other channels",
        () => currentCare(tx, { ...key, spaceId, userId }),
      );
      const next = change(now);
      await tx.customerChannel.upsert({
        where: { provider_workspaceId: key },
        create: { ...key, spaceId, userId, account: await channelAccount(tx, key), care: next },
        update: { care: next },
      });
      return next;
    }),
  );
  return { ...channel, care };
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
    ...now,
    ...(change.replies === "off" && now.replies !== "off" && { repliesWhenOn: now.replies }),
    ...change,
  }));
}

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

/**
 * Before a Telegram Business message is taken: keeps whose account this channel serves, and the
 * answer mode that account was last given, wherever its owner gave it.
 */
export async function inheritBusinessCare(
  prisma: PrismaClient,
  channel: OwnedChannel,
  account: string,
) {
  const { provider, workspaceId, spaceId, userId } = channel;
  const key = { provider, workspaceId };
  await prisma.$transaction(async (tx) => {
    await lockCustomerChannel(tx, key);
    const { own, care, moved } = await currentCare(tx, channel, account);
    if (own?.account === account && !moved) return;
    await tx.customerChannel.upsert({
      where: { provider_workspaceId: key },
      create: { ...key, spaceId, userId, account, care: moved ? care : {} },
      update: { account, ...(moved && { care }) },
    });
  });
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
