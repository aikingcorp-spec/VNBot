// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { Actor, CustomerAction, CustomerChat } from "@rakazo/contracts";
import { ClientError, isTelegramProvider } from "@rakazo/core";
import { safeIsSpaceOwner, visibleBotWhere } from "../../bots/bot-access.js";
import { businessConnection } from "../../bots/business-chats.js";
import type { Prisma, PrismaClient } from "../../database/client.js";
import { runAsSystem, runAsSystemInTransaction, runAsTenant } from "../../database/row-security.js";
import { contentEncryptionOf } from "../../encryption/content-encryption.js";
import { storedMessageBlocks } from "../../threads/message-blocks.js";
import { loadMessageAuthors } from "../../threads/messages.js";
import type { SidebarPreviewMessage } from "../../threads/preview-messages.js";
import { withNewestThreadMessages } from "../../threads/preview-messages.js";
import { previewFromBlocks } from "../../threads/thread-listing.js";
import { readStateFor, unreadFor } from "../../threads/thread-reads.js";

const LIST_SIZE = 200;
/** A run leaves its prompt and notes in the thread too, so the last words said are further back. */
const PREVIEW_FROM = 8;
const TRANSCRIPT_KEY = "teamchat-transcript:";

/** Customer access follows the current answering bot, including for a system-run tool. */
export async function shopAccess(db: Pick<PrismaClient, "spaceMember">, actor: Actor) {
  const { spaceId, userId } = actor;
  const owner = await safeIsSpaceOwner(db, actor);
  const bot = {
    spaceId,
    archivedAt: null,
    space: { memberships: { some: { userId } } },
    AND: [
      visibleBotWhere(userId, owner),
      ...(owner ? [] : [{ OR: [{ userId }, { conversationMode: { not: "private" } }] }]),
    ],
  } satisfies Prisma.BotWhereInput;
  const chat = {
    spaceId,
    channelPaused: { not: null },
    thread: { isNot: null },
    bot,
  } satisfies Prisma.ExternalConversationWhereInput;
  return { owner, bot, chat };
}

export async function customerChatWhere(db: Pick<PrismaClient, "spaceMember">, actor: Actor) {
  return (await shopAccess(db, actor)).chat;
}

/** A customer attachment stays private everywhere except its authorized transcript. */
export async function customerAttachment(
  prisma: PrismaClient,
  actor: Actor,
  botId: string,
  artifactId: string,
) {
  const row = await runAsSystem(
    "Identify a private customer file for transcript authorization",
    () =>
      prisma.artifact.findFirst({
        where: {
          id: artifactId,
          spaceId: actor.spaceId,
          groupId: null,
          clientNonce: { startsWith: "teamchat-attachment:" },
        },
        select: { userId: true, clientNonce: true },
      }),
  );
  const messageId = row?.clientNonce?.split(":")[1];
  if (!row || !messageId) return null;
  // A client can supply a nonce. Only the recorded transcript proves the file was sent there.
  const transcript = await prisma.message.findFirst({
    where: {
      externalTranscriptFor: {
        id: messageId,
        externalConversation: {
          ...(await customerChatWhere(prisma, actor)),
          botId,
          userId: row.userId,
        },
      },
    },
    select: { id: true, blocks: true },
  });
  if (
    !transcript ||
    !storedMessageBlocks(transcript).some(
      (block) =>
        (block.kind === "file" || block.kind === "image") && block.artifactId === artifactId,
    )
  )
    return null;
  const file = await runAsTenant({ spaceId: actor.spaceId, userId: row.userId }, () =>
    prisma.artifact.findFirst({
      where: { id: artifactId, spaceId: actor.spaceId, groupId: null, ...row },
    }),
  );
  return file && { ...file, botId };
}

type Delivery = NonNullable<CustomerAction["delivery"]>;

/**
 * How far each thread message got to the customer, across all its pieces. The chats
 * they were sent to keep this from reading the whole outbox.
 */
export async function customerDeliveries(
  prisma: PrismaClient,
  conversationIds: string[],
  messageIds: string[],
): Promise<Map<string, Delivery>> {
  const result = new Map<string, Delivery>();
  if (messageIds.length === 0) return result;
  const rows = await prisma.messagingOutbound.findMany({
    where: {
      kind: "team",
      threadId: { in: [...new Set(conversationIds)] },
      sourceMessageId: { in: messageIds },
    },
    select: { sourceMessageId: true, status: true, providerHandle: true, deliveryStatus: true },
  });
  for (const row of rows) {
    // A chat app can take a message and report later that it never arrived.
    const failed = row.status === "failed" || row.deliveryStatus === "failed";
    const state: Delivery = failed
      ? row.deliveryStatus === "unknown"
        ? "unknown"
        : "failed"
      : row.providerHandle === null
        ? "sending"
        : "sent";
    const known = result.get(row.sourceMessageId!);
    // Retrying the entire message is safe only if every piece failed.
    const combined =
      known === "sending" || state === "sending"
        ? "sending"
        : known && known !== state
          ? "unknown"
          : state;
    result.set(row.sourceMessageId!, combined);
  }
  return result;
}

export async function listCustomerChats(
  prisma: PrismaClient,
  actor: Actor,
  id?: string,
): Promise<CustomerChat[]> {
  const rows = await prisma.externalConversation.findMany({
    where: { ...(await customerChatWhere(prisma, actor)), ...(id && { id }) },
    select: {
      id: true,
      provider: true,
      displayName: true,
      userId: true,
      externalKey: true,
      workspaceId: true,
      participantNames: true,
      channelPaused: true,
      createdAt: true,
      updatedAt: true,
      conversationId: true,
      botId: true,
      bot: { select: { name: true } },
      thread: { select: { id: true, reads: readStateFor(actor.userId) } },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    take: LIST_SIZE,
  });
  const ids = rows.map((row) => row.id);
  const [threads, notes, people, off, asides] = await Promise.all([
    withNewestThreadMessages(prisma, rows, PREVIEW_FROM),
    customerNotes(prisma, ids),
    loadMessageAuthors(
      prisma,
      rows.map((row) => row.userId),
    ),
    // Channel settings remain account-private. Only read the switch for authorized chats.
    Promise.all(
      [...new Set(rows.map((row) => row.userId))].map((userId) =>
        runAsTenant({ spaceId: actor.spaceId, userId }, () =>
          prisma.customerChannel.findMany({
            where: {
              spaceId: actor.spaceId,
              userId,
              workspaceId: {
                in: rows.filter((row) => row.userId === userId).map((row) => row.workspaceId),
              },
              care: { path: ["replies"], equals: "off" },
            },
            select: { provider: true, workspaceId: true },
          }),
        ),
      ),
    ).then((groups) => groups.flat()),
    prisma.customerAction.findMany({
      where: {
        externalConversationId: { in: ids },
        OR: [{ kind: CUSTOMER_ABOUT }, { kind: NEW_CUSTOMER, status: "pending" }],
      },
      select: { externalConversationId: true, kind: true, summary: true },
    }),
  ]);
  const byBot = ({ role, clientNonce }: SidebarPreviewMessage) =>
    role === "bot" && !clientNonce?.startsWith(CUSTOMER_REPLY_KEY);
  // Only what was said: a reply still waiting for the owner has not reached the customer.
  const sent = await customerDeliveries(
    prisma,
    rows.map((row) => row.conversationId),
    threads.flatMap((row) => row.thread?.messages.filter(byBot).map(({ id }) => id) ?? []),
  );
  const said = (message: SidebarPreviewMessage) =>
    byBot(message)
      ? sent.has(message.id)
      : message.role === "bot" || message.clientNonce?.startsWith(TRANSCRIPT_KEY);
  const aside = (id: string, kind: string) =>
    asides.find((row) => row.externalConversationId === id && row.kind === kind);
  const last = new Map(threads.map((row) => [row.id, row.thread?.messages.find(said)]));
  // The shop's own words, written in its own app, are mirrored just like the customer's.
  const writers = await prisma.externalMessage.findMany({
    where: {
      externalConversationId: { in: ids },
      threadMessageId: { in: [...last.values()].flatMap((message) => message?.id ?? []) },
    },
    select: { threadMessageId: true, senderId: true },
  });
  const waitingSince = (row: (typeof rows)[number]) => {
    const message = last.get(row.id);
    const writer = writers.find(({ threadMessageId }) => threadMessageId === message?.id);
    if (!message || !writer) return null;
    const [customer, kind] = row.externalKey.split(":").toReversed();
    return kind === "group" || writer.senderId === customer
      ? message.createdAt.toISOString()
      : null;
  };
  return threads.flatMap((row) =>
    row.thread
      ? {
          id: row.id,
          provider: row.provider,
          accountOwner: people.get(row.userId) ?? { id: row.userId, name: "" },
          name: row.displayName ?? row.participantNames[0] ?? "",
          group: row.externalKey.startsWith("group:"),
          botId: row.botId,
          botName: row.bot.name,
          preview: previewFromBlocks(last.get(row.id)?.blocks),
          unread: unreadFor(row.thread),
          paused: Boolean(row.channelPaused),
          note: notes.get(row.id) ?? null,
          shopOff: off.some(
            (channel) =>
              channel.provider === row.provider && channel.workspaceId === row.workspaceId,
          ),
          channelId: `${row.provider}/${row.workspaceId}`,
          isNew: aside(row.id, NEW_CUSTOMER) !== undefined,
          about: aside(row.id, CUSTOMER_ABOUT)?.summary ?? null,
          waitingSince: waitingSince(row),
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        }
      : [],
  );
}

/** The one row of a chat's journal that says where the customer stands. */
export const CUSTOMER_NOTE = "note";
/** The one row that holds what the owner told the bot about this customer. */
export const CUSTOMER_ABOUT = "about";
/** Someone who wrote for the first time, waiting for the owner to say who answers. */
const NEW_CUSTOMER = "new_customer";
/**
 * What still waits, and what is kept about the customers, goes over to the bot that answers there
 * now. Its words are sealed for one bot, so they are opened and sealed again for the other.
 */
export async function moveCustomerActions(
  prisma: PrismaClient,
  tx: Prisma.TransactionClient,
  channel: { provider: string; workspaceId: string },
  botId: string,
): Promise<void> {
  const rows = await tx.customerAction.findMany({
    where: {
      externalConversation: channel,
      botId: { not: botId },
      status: { notIn: ["sent", "declined", "skipped", "refused"] },
    },
    select: { id: true, spaceId: true, summary: true, text: true },
  });
  for (const row of rows) {
    const moved = { ...row, botId };
    const { summary, text } =
      (await contentEncryptionOf(prisma)?.sealRow("CustomerAction", moved)) ?? moved;
    await tx.$executeRaw`
      UPDATE customer_actions SET "botId" = ${botId}, summary = ${summary}, text = ${text}, "updatedAt" = now()
      WHERE id = ${row.id}`;
  }
}

export type CustomerActionChat = { id: string; spaceId: string; userId: string; botId: string };

/** Where a customer stands, one note a chat: `need` and `nextStep` are the bot's own words. */
export async function noteCustomer(
  tx: Prisma.TransactionClient,
  chat: CustomerActionChat,
  note: NonNullable<CustomerChat["note"]>,
) {
  await tx.customerAction.deleteMany({
    where: { externalConversationId: chat.id, kind: CUSTOMER_NOTE },
  });
  await tx.customerAction.create({
    data: {
      spaceId: chat.spaceId,
      userId: chat.userId,
      botId: chat.botId,
      externalConversationId: chat.id,
      kind: CUSTOMER_NOTE,
      status: note.label,
      summary: note.need,
      text: note.nextStep ?? null,
    },
  });
}

export async function aboutCustomer(
  prisma: Pick<PrismaClient, "customerAction">,
  chatId: string,
): Promise<string | null> {
  const row = await prisma.customerAction.findFirst({
    where: { externalConversationId: chatId, kind: CUSTOMER_ABOUT },
    select: { summary: true },
  });
  return row?.summary ?? null;
}

async function ownChatIn(tx: Prisma.TransactionClient, actor: Actor, id: string) {
  const chat = await tx.externalConversation.findFirst({
    where: { ...(await customerChatWhere(tx, actor)), id },
    select: {
      id: true,
      spaceId: true,
      userId: true,
      botId: true,
      provider: true,
      workspaceId: true,
      externalKey: true,
      conversationId: true,
      channelInboundAt: true,
    },
  });
  if (!chat) throw new ClientError("NOT_FOUND", "Chat not found");
  return chat;
}

/** Keeps the owner's words about one customer for the bot; empty clears them. */
export async function setAboutCustomer(
  tx: Prisma.TransactionClient,
  actor: Actor,
  id: string,
  about: string,
) {
  const chat = await ownChatIn(tx, actor, id);
  await tx.customerAction.deleteMany({
    where: { externalConversationId: id, kind: CUSTOMER_ABOUT },
  });
  if (!about) return;
  const { spaceId, userId, botId } = chat;
  await tx.customerAction.create({
    data: {
      spaceId,
      userId,
      botId,
      externalConversationId: id,
      kind: CUSTOMER_ABOUT,
      status: CUSTOMER_ABOUT,
      summary: about,
    },
  });
}

/** Which business account each Telegram connection is, as far as a message has told. */
export function businessAccounts(rows: readonly { workspaceId: string; account: string | null }[]) {
  return new Map(
    rows.flatMap(({ workspaceId, account }) =>
      account ? [[businessConnection(workspaceId), account] as const] : [],
    ),
  );
}

/**
 * The same customer's chats with this Telegram Business account through other bots or connections:
 * `same` for sure, `unsure` where no message has told yet whose account it was. Read as system,
 * for the account may have moved between its owner's Spaces.
 */
export async function otherBusinessChats(
  tx: Prisma.TransactionClient,
  chat: {
    id: string;
    userId: string;
    provider: string;
    workspaceId: string;
    externalKey: string;
  },
) {
  const { id, userId, provider, workspaceId, externalKey } = chat;
  if (!isTelegramProvider(provider)) return { same: [], unsure: [] };
  const business = { provider, userId, workspaceId: { startsWith: "biz:" } };
  const [channels, chats] = await Promise.all([
    tx.customerChannel.findMany({
      where: { ...business, account: { not: null } },
      select: { workspaceId: true, account: true },
    }),
    tx.externalConversation.findMany({
      where: { ...business, externalKey, id: { not: id } },
      select: {
        id: true,
        workspaceId: true,
        channelPaused: true,
        channelInboundAt: true,
        updatedAt: true,
        // Nobody has said yet who answers them, so their pause is not a choice.
        customerActions: { where: { kind: NEW_CUSTOMER, reason: null }, select: { id: true } },
      },
    }),
  ]);
  const accounts = businessAccounts(channels);
  const connection = businessConnection(workspaceId);
  const account = accounts.get(connection);
  const isSame = (row: { workspaceId: string }) => {
    const other = businessConnection(row.workspaceId);
    return other === connection || (account !== undefined && accounts.get(other) === account);
  };
  return {
    same: chats.filter(isSame),
    unsure: chats.filter(
      (row) => !isSame(row) && !accounts.has(businessConnection(row.workspaceId)),
    ),
  };
}

/**
 * Gives the chat to a person or to the bot. What waited for the bot is the person's from then on,
 * except for a new customer nobody has answered: letting the bot answer them starts with what they
 * wrote. Returns whether the bot has such messages to answer now.
 */
export async function handCustomerChat(
  tx: Prisma.TransactionClient,
  actor: Actor,
  id: string,
  paused: boolean,
): Promise<boolean> {
  const chat = await ownChatIn(tx, actor, id);
  await tx.externalConversation.update({ where: { id }, data: { channelPaused: paused } });
  const isNew = await tx.customerAction.deleteMany({
    where: { externalConversationId: id, kind: NEW_CUSTOMER },
  });
  if (isTelegramProvider(chat.provider))
    await runAsSystemInTransaction(
      tx,
      "hand over the customer's other chats with the account",
      () => handOtherChats(tx, actor, chat, paused),
    );
  if (paused) {
    await dropBotTurns(tx, chat);
    return false;
  }
  if (isNew.count === 0) return false;
  const waiting = await tx.externalMessage.updateMany({
    where: {
      externalConversationId: id,
      status: "ignored",
      kind: "ambient",
      runId: null,
      // One with a reason was not kept back for this: it is the shop's own, or from long before.
      engagementReason: null,
    },
    data: { status: "observed", judgedAt: null },
  });
  return waiting.count > 0;
}

/** The choice is about the customer, so a later change of bot or connection finds it made. */
async function handOtherChats(
  tx: Prisma.TransactionClient,
  actor: Actor,
  chat: Awaited<ReturnType<typeof ownChatIn>>,
  paused: boolean,
) {
  const { same } = await otherBusinessChats(tx, chat);
  // A teammate can reach this bot only, so they decide nothing where a later bot answers.
  const ids = same
    .filter(
      (row) =>
        actor.userId === chat.userId ||
        (chat.channelInboundAt && (row.channelInboundAt ?? new Date(0)) < chat.channelInboundAt),
    )
    .map((row) => row.id);
  if (ids.length === 0) return;
  await tx.customerAction.deleteMany({
    where: { externalConversationId: { in: ids }, kind: NEW_CUSTOMER },
  });
  await tx.externalConversation.updateMany({
    where: { id: { in: ids }, channelPaused: !paused },
    data: { channelPaused: paused },
  });
}

async function customerNotes(
  prisma: PrismaClient,
  chatIds: string[],
): Promise<Map<string, NonNullable<CustomerChat["note"]>>> {
  const rows = await prisma.customerAction.findMany({
    where: { externalConversationId: { in: chatIds }, kind: CUSTOMER_NOTE },
    select: { externalConversationId: true, status: true, summary: true, text: true },
  });
  return new Map(
    rows.map((row) => [
      row.externalConversationId,
      {
        label: row.status,
        need: row.summary,
        ...(row.text && { nextStep: row.text }),
      },
    ]),
  );
}

/** Marks what a person of the shop wrote in Customers, on the message and in the outbox. */
export const CUSTOMER_REPLY_KEY = "customer-reply:";

/**
 * A person answers from here on. What waited for the bot, what it is still working on and what it
 * has queued are the person's now, so giving the chat back later releases none of it. The caller
 * has already locked the conversation by pausing it.
 */
export async function dropBotTurns(
  tx: Prisma.TransactionClient,
  chat: { id: string; conversationId: string },
) {
  await tx.externalMessage.updateMany({
    where: { externalConversationId: chat.id, status: { in: ["observed", "received", "running"] } },
    data: { status: "ignored" },
  });
  // An answer still waiting for a yes was worded before the person spoke; it could contradict them.
  await tx.customerAction.updateMany({
    where: { externalConversationId: chat.id, status: "pending" },
    data: { status: "skipped", reason: "taken_over" },
  });
  await tx.messagingOutbound.updateMany({
    where: {
      threadId: chat.conversationId,
      kind: "team",
      NOT: { idempotencyKey: { startsWith: CUSTOMER_REPLY_KEY } },
      OR: [
        { status: { in: ["pending", "retry"] } },
        // Claimed, but not yet handed to the provider.
        { status: "sent", providerHandle: null, deliveryStatus: null, claimedAt: { not: null } },
      ],
    },
    data: { status: "failed", claimedAt: null },
  });
}
