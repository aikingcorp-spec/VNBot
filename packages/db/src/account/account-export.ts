import type { AccountExportManifest, AccountExportRecord } from "@rakazo/contracts";
import {
  CollectionFieldSchema,
  CollectionViewSchema,
  legacyRoutineFromSubscriptions,
  PageIconColorSchema,
  ReplyQuotesSchema,
  RoutineEventFilterSchema,
  StoredRoutineSubscriptionsSchema,
} from "@rakazo/contracts";
import { z } from "zod";
import { conversationModeOf } from "../bots/member-threads.js";
import type { Prisma, PrismaClient } from "../database/client.js";
import {
  JsonColumnMismatchError,
  readJsonColumn,
  reportJsonColumnOnce,
} from "../database/json-column.js";
import { MIGRATED_BOARD_COLLECTION_KIND } from "../database/migrate-boards-to-collections.js";
import { runAsSystem, runAsTenant } from "../database/row-security.js";
import { codeModeForMessages } from "../threads/code-mode.js";
import { readStateFor } from "../threads/thread-reads.js";

const PAGE = 200;

/** An unreadable value is reported and left out of the archive rather than guessed. */
function exportedReplyQuotes(id: string, stored: Prisma.JsonValue) {
  if (stored === null) return {};
  try {
    const row = { table: "messages", column: "replyQuotes", id };
    return { replyQuotes: readJsonColumn(ReplyQuotesSchema, stored, row, "reject") };
  } catch (error) {
    if (!(error instanceof JsonColumnMismatchError)) throw error;
    reportJsonColumnOnce("A reply's quotes cannot be read; the archive leaves them out", error.row);
    return {};
  }
}

type Tenant = { spaceId: string; userId: string };

export interface AccountExportSpace {
  id: string;
  /** In time order, parents before children, as the archive format requires. */
  records(): AsyncGenerator<AccountExportRecord>;
  /**
   * Every artifact in `records()`, with where its bytes are stored. Read after `records()`, from
   * what it wrote, so a file saved meanwhile cannot appear without its record.
   */
  artifacts(): AsyncGenerator<{ id: string; storageKey: string }>;
  /** Bots in `records()` that have a computer, whose workspace files go in the archive. */
  homes(): Promise<Array<{ botId: string; homeKey: string; computerScope: string }>>;
}

export interface AccountExportSource {
  userId: string;
  user: AccountExportManifest["user"];
  spaces: Array<AccountExportManifest["spaces"][number] & AccountExportSpace>;
}

/**
 * Pulls `generator` one step at a time inside the tenant's database context, so it can be
 * consumed lazily from code that runs outside it, like a response stream's pull.
 */
export async function* runGeneratorAsTenant<T>(
  tenant: Tenant,
  generator: AsyncGenerator<T>,
): AsyncGenerator<T> {
  try {
    for (;;) {
      const step = await runAsTenant(tenant, () => generator.next());
      if (step.done) return;
      yield step.value;
    }
  } finally {
    await runAsTenant(tenant, () => generator.return(undefined));
  }
}

/**
 * Everything a user can take to another install, read through the encrypting client so content
 * is decrypted. Each space is read in its own tenant context, and user-owned rows are also
 * filtered by user explicitly, since the database login may not enforce row-level security.
 */
export async function readAccountExport(
  prisma: PrismaClient,
  userId: string,
): Promise<AccountExportSource> {
  const [user, memberships] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        name: true,
        email: true,
        timezone: true,
        buttonGuideDismissed: true,
        signupSurvey: {
          select: {
            reason: true,
            role: true,
            use: true,
            teamSize: true,
            source: true,
            businessUrl: true,
            businessNote: true,
          },
        },
      },
    }),
    prisma.spaceMember.findMany({
      where: { userId, space: { deletingAt: null } },
      orderBy: [{ space: { createdAt: "asc" } }, { spaceId: "asc" }],
      select: { role: true, space: { select: { id: true, name: true, createdAt: true } } },
    }),
  ]);
  return {
    userId,
    user,
    spaces: await Promise.all(
      memberships.map(async ({ role, space }) => {
        const tenant = { spaceId: space.id, userId };
        const apps = await runAsTenant(tenant, () =>
          prisma.connection.findMany({
            where: { ...tenant, status: { not: "revoked" } },
            orderBy: { id: "asc" },
            select: {
              id: true,
              provider: true,
              displayName: true,
              allBots: true,
              assignments: {
                where: { spaceId: space.id, bot: { userId } },
                select: { botId: true },
                orderBy: { botId: "asc" },
              },
            },
          }),
        );
        const written: Written = { artifacts: [], botIds: [] };
        return {
          id: space.id,
          name: space.name,
          createdAt: space.createdAt.toISOString(),
          ...(apps.length && {
            connectionAccess: apps.map(({ assignments, ...app }) => ({
              ...app,
              botIds: assignments.map(({ botId }) => botId),
            })),
          }),
          records: () =>
            runGeneratorAsTenant(
              tenant,
              spaceRecords(prisma, tenant, { owner: role === "owner", written }),
            ),
          artifacts: async function* () {
            yield* written.artifacts;
          },
          homes: () =>
            runAsTenant(tenant, async () => {
              const bots = await prisma.bot.findMany({
                where: { ...tenant, id: { in: written.botIds }, computerId: { not: null } },
                orderBy: [{ createdAt: "asc" }, { id: "asc" }],
                select: { id: true, computer: { select: { homeKey: true, scope: true } } },
              });
              return bots.flatMap((bot) =>
                bot.computer
                  ? [
                      {
                        botId: bot.id,
                        homeKey: bot.computer.homeKey,
                        computerScope: bot.computer.scope,
                      },
                    ]
                  : [],
              );
            }),
        };
      }),
    ),
  };
}

type Written = { artifacts: Array<{ id: string; storageKey: string }>; botIds: string[] };

type Json = Extract<AccountExportRecord, { type: "message" }>["blocks"];
// Prisma's and zod's JSON types describe the same values but don't line up in TypeScript.
const json = (value: Prisma.JsonValue) => value as Json;
const iso = (date: Date) => date.toISOString();
const isoOrNull = (date: Date | null) => date?.toISOString() ?? null;

async function* spaceRecords(
  prisma: PrismaClient,
  tenant: Tenant,
  { owner, written }: { owner: boolean; written: Written },
): AsyncGenerator<AccountExportRecord> {
  const { spaceId, userId } = tenant;
  for (let cursor = ""; ; ) {
    const connections = await prisma.browserSyncConnection.findMany({
      where: { ...tenant, id: { gt: cursor } },
      orderBy: { id: "asc" },
      take: PAGE,
      select: {
        id: true,
        name: true,
        mode: true,
        allowedHosts: true,
        excludedHosts: true,
        paused: true,
        pairedAt: true,
        lastSyncedAt: true,
        revokedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    for (const connection of connections) {
      yield {
        type: "browser_sync_connection",
        ...connection,
        pairedAt: isoOrNull(connection.pairedAt),
        lastSyncedAt: isoOrNull(connection.lastSyncedAt),
        revokedAt: isoOrNull(connection.revokedAt),
        createdAt: iso(connection.createdAt),
        updatedAt: iso(connection.updatedAt),
      };
    }
    if (connections.length < PAGE) break;
    cursor = connections.at(-1)!.id;
  }

  const sections = await prisma.botSection.findMany({
    where: tenant,
    orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
  for (const section of sections)
    yield {
      type: "bot_section",
      id: section.id,
      name: section.name,
      position: section.position,
      createdAt: iso(section.createdAt),
    };

  const bots = await prisma.bot.findMany({
    where: tenant,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    // The exporter's own mute, which lives on their read state rather than the shared bot: on
    // the bot's chat, or for a private bot on the exporter's own chat with it.
    include: {
      thread: { select: { reads: readStateFor(userId) } },
      memberThreads: { where: { memberUserId: userId }, select: { reads: readStateFor(userId) } },
    },
  });
  const botIds = new Set(bots.map((bot) => bot.id));
  written.botIds.push(...botIds);
  const ownBot = (id: string | null) => (id && botIds.has(id) ? id : null);
  for (const bot of bots)
    yield {
      type: "bot",
      id: bot.id,
      name: bot.name,
      description: bot.description,
      instructions: bot.instructions,
      color: bot.color,
      avatarSet: bot.avatarSet,
      notifyOnFinish: bot.notifyOnFinish,
      muted:
        (conversationModeOf(bot) === "private" ? bot.memberThreads[0] : bot.thread)?.reads[0]
          ?.muted ?? null,
      pinned: bot.pinned,
      position: bot.position,
      sectionId: bot.sectionId,
      archivedAt: isoOrNull(bot.archivedAt),
      parentBotId: ownBot(bot.parentBotId),
      memoryScope: bot.memoryScope,
      voiceId: bot.voiceId,
      speakInInternalMeetings: bot.speakInInternalMeetings,
      speakInExternalMeetings: bot.speakInExternalMeetings,
      autoSpeak: bot.autoSpeak,
      modelProvider: bot.modelProvider,
      modelId: bot.modelId,
      thinkingLevel: bot.thinkingLevel,
      disabledBuiltinTools: bot.disabledBuiltinTools,
      allSkills: bot.allSkills,
      allowedSkillIds: bot.allowedSkillIds,
      teamChatAmbientEnabled: bot.teamChatAmbientEnabled,
      teamChatRules: bot.teamChatRules,
      crossSpaceCommunication: bot.crossSpaceCommunication,
      dailyCheckIns: bot.dailyCheckIns,
      fleetManagement: bot.fleetManagement,
      replyMode: bot.replyMode === "messages" ? "messages" : "chat",
      conversationMode: conversationModeOf(bot),
      createdAt: iso(bot.createdAt),
    };

  const groups = await prisma.chatGroup.findMany({
    where: tenant,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: {
      members: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      thread: { select: { reads: readStateFor(userId) } },
    },
  });
  const groupIds = new Set(groups.map((group) => group.id));
  const ownGroup = (id: string | null) => (id && groupIds.has(id) ? id : null);
  for (const group of groups)
    yield {
      type: "chat_group",
      id: group.id,
      name: group.name,
      pinned: group.pinned,
      sectionId: group.sectionId,
      archivedAt: isoOrNull(group.archivedAt),
      botIds: group.members.flatMap((member) => (botIds.has(member.botId) ? [member.botId] : [])),
      muted: group.thread?.reads[0]?.muted ?? null,
      createdAt: iso(group.createdAt),
    };

  for (let cursor = ""; ; ) {
    const pages = await runAsSystem("export sharing settings for the owner's pages", () =>
      prisma.page.findMany({
        // Like files, a page from a private chat would come back reachable from shared chats.
        where: { ...tenant, id: { gt: cursor }, memberUserId: null },
        orderBy: { id: "asc" },
        take: PAGE,
        select: {
          id: true,
          botId: true,
          groupId: true,
          title: true,
          icon: true,
          iconColor: true,
          currentVersion: true,
          createdAt: true,
          updatedAt: true,
          visibility: true,
          spaceAccess: true,
          spaceFirstVersion: true,
          sidebarPins: { where: { userId }, select: { createdAt: true } },
          grants: {
            orderBy: { recipientEmail: "asc" },
            select: { recipientEmail: true, access: true, firstVersion: true },
          },
          spaceGrants: {
            orderBy: { spaceId: "asc" },
            select: { spaceId: true, interact: true, firstVersion: true },
          },
        },
      }),
    );
    for (const page of pages) {
      yield {
        type: "page",
        id: page.id,
        botId: ownBot(page.botId),
        groupId: ownGroup(page.groupId),
        title: page.title,
        icon: page.icon,
        iconColor: PageIconColorSchema.safeParse(page.iconColor).data ?? null,
        pinnedAt: isoOrNull(page.sidebarPins[0]?.createdAt ?? null),
        currentVersion: page.currentVersion,
        sharing: {
          visibility: page.visibility,
          spaceAccess: page.spaceAccess,
          spaceFirstVersion: page.spaceFirstVersion,
          grants: page.grants,
          spaceGrants: page.spaceGrants,
        },
        createdAt: iso(page.createdAt),
        updatedAt: iso(page.updatedAt),
      };
      // A save landing after the page row was read stays out, so the archive matches its header.
      for (let version = 0; ; ) {
        const versions = await prisma.pageVersion.findMany({
          where: { pageId: page.id, version: { gt: version, lte: page.currentVersion } },
          orderBy: { version: "asc" },
          take: PAGE,
          select: { id: true, version: true, title: true, source: true, createdAt: true },
        });
        for (const row of versions)
          yield { type: "page_version", ...row, pageId: page.id, createdAt: iso(row.createdAt) };
        if (versions.length < PAGE) break;
        version = versions.at(-1)!.version;
      }
    }
    if (pages.length < PAGE) break;
    cursor = pages.at(-1)!.id;
  }

  const threadIds = new Set<string>();
  const ownThread = (id: string | null) => (id && threadIds.has(id) ? id : null);
  for (let cursor = ""; ; ) {
    const threads = await prisma.thread.findMany({
      where: {
        ...tenant,
        id: { gt: cursor },
        externalConversationId: null,
        OR: [
          {
            memberUserId: null,
            OR: [
              { botId: { in: [...botIds] } },
              { groupId: { in: [...groupIds] } },
              { helperBotId: { in: [...botIds] } },
            ],
          },
          // The exporter's own private chats, whoever made the bot; helpers they started stay out.
          { memberUserId: userId, memberBotId: { not: null } },
        ],
      },
      orderBy: { id: "asc" },
      take: PAGE,
      select: {
        id: true,
        botId: true,
        groupId: true,
        helperBotId: true,
        memberBotId: true,
        memberBot: { select: { name: true } },
        historyCompactedUpToSeq: true,
        historyCompactionSummary: true,
        createdAt: true,
      },
    });
    for (const { memberBotId, memberBot, ...thread } of threads) {
      threadIds.add(thread.id);
      yield {
        type: "thread",
        ...thread,
        ...(memberBotId ? { memberBotId, memberBotName: memberBot?.name ?? "" } : {}),
        createdAt: iso(thread.createdAt),
      };
      for (let seq = -1; ; ) {
        const messages = await prisma.message.findMany({
          where: { threadId: thread.id, seq: { gt: seq } },
          orderBy: { seq: "asc" },
          take: PAGE,
          select: {
            id: true,
            runId: true,
            seq: true,
            role: true,
            blocks: true,
            botId: true,
            replyToMessageId: true,
            replyQuote: true,
            replyQuotes: true,
            pinnedAt: true,
            createdAt: true,
          },
        });
        const activity = await codeModeForMessages(
          prisma,
          tenant,
          thread.id,
          messages.filter((message) => message.runId && message.role === "bot").map(({ id }) => id),
        );
        for (const { replyQuotes, pinnedAt, runId: _runId, ...message } of messages)
          yield {
            type: "message",
            ...message,
            ...(activity.has(message.id) ? { codeModeActivity: activity.get(message.id) } : {}),
            ...exportedReplyQuotes(message.id, replyQuotes),
            ...(pinnedAt ? { pinnedAt: iso(pinnedAt) } : {}),
            blocks: json(message.blocks),
            threadId: thread.id,
            botId: ownBot(message.botId),
            createdAt: iso(message.createdAt),
          };
        if (messages.length < PAGE) break;
        seq = messages.at(-1)!.seq;
      }
    }
    if (threads.length < PAGE) break;
    cursor = threads.at(-1)!.id;
  }

  const artifactRecord = (row: {
    id: string;
    botId: string | null;
    groupId: string | null;
    name: string;
    description: string | null;
    mimeType: string;
    size: number;
    hash: string;
    rootArtifactId: string | null;
    version: number;
    standalone: boolean;
    storageKey: string;
    createdAt: Date;
  }): AccountExportRecord => {
    written.artifacts.push({ id: row.id, storageKey: row.storageKey });
    return {
      type: "artifact",
      id: row.id,
      botId: ownBot(row.botId),
      groupId: ownGroup(row.groupId),
      name: row.name,
      description: row.description,
      mimeType: row.mimeType,
      size: row.size,
      hash: row.hash,
      rootArtifactId: row.rootArtifactId,
      version: row.version,
      standalone: row.standalone,
      createdAt: iso(row.createdAt),
    };
  };
  for (let cursor = ""; ; ) {
    const roots = await prisma.artifact.findMany({
      // Private chat files would come back shared. The importer marks these attachments missing.
      where: { ...tenant, id: { gt: cursor }, rootArtifactId: null, memberUserId: null },
      orderBy: { id: "asc" },
      take: PAGE,
    });
    if (!roots.length) break;
    // Most files have a single version. One lookup per batch keeps those files out of
    // the per-family pagination while still streaming large version histories.
    const families = await prisma.artifact.groupBy({
      by: ["rootArtifactId"],
      where: {
        ...tenant,
        memberUserId: null,
        rootArtifactId: { in: roots.map((root) => root.id) },
      },
    });
    const versioned = new Set(families.map((row) => row.rootArtifactId));
    for (const root of roots) {
      yield artifactRecord(root);
      if (!versioned.has(root.id)) continue;
      for (let version = 0; ; ) {
        const versions = await prisma.artifact.findMany({
          where: {
            ...tenant,
            rootArtifactId: root.id,
            memberUserId: null,
            version: { gt: version },
          },
          orderBy: { version: "asc" },
          take: PAGE,
        });
        for (const row of versions) yield artifactRecord(row);
        if (versions.length < PAGE) break;
        version = versions.at(-1)!.version;
      }
    }
    if (roots.length < PAGE) break;
    cursor = roots.at(-1)!.id;
  }

  for (let cursor = ""; ; ) {
    const documents = await prisma.memoryDocument.findMany({
      where: {
        ...tenant,
        id: { gt: cursor },
        OR: [{ botId: null }, { botId: { in: [...botIds] } }],
      },
      orderBy: { id: "asc" },
      take: PAGE,
    });
    for (const document of documents) {
      yield {
        type: "memory_document",
        id: document.id,
        botId: document.botId,
        scope: document.scope,
        path: document.path,
        content: document.content,
        revision: document.revision,
        createdAt: iso(document.createdAt),
        updatedAt: iso(document.updatedAt),
      };
      for (let revision = -1; ; ) {
        const revisions = await prisma.memoryRevision.findMany({
          where: { documentId: document.id, revision: { gt: revision, lte: document.revision } },
          orderBy: { revision: "asc" },
          take: PAGE,
        });
        for (const row of revisions)
          yield {
            type: "memory_revision",
            id: row.id,
            documentId: document.id,
            revision: row.revision,
            content: row.content,
            sourceThreadId: ownThread(row.sourceThreadId),
            createdAt: iso(row.createdAt),
          };
        if (revisions.length < PAGE) break;
        revision = revisions.at(-1)!.revision;
      }
    }
    if (documents.length < PAGE) break;
    cursor = documents.at(-1)!.id;
  }

  for (let cursor = ""; ; ) {
    const documents = await prisma.memberMemoryDocument.findMany({
      where: { spaceId, memberUserId: userId, id: { gt: cursor } },
      orderBy: { id: "asc" },
      take: PAGE,
      include: { bot: { select: { name: true } } },
    });
    for (const document of documents) {
      yield {
        type: "member_memory_document",
        id: document.id,
        botId: document.botId,
        botName: document.bot.name,
        path: document.path,
        content: document.content,
        revision: document.revision,
        createdAt: iso(document.createdAt),
        updatedAt: iso(document.updatedAt),
      };
      for (let revision = -1; ; ) {
        const revisions = await prisma.memberMemoryRevision.findMany({
          // A save after the document was read must not leave history newer than its text.
          where: { documentId: document.id, revision: { gt: revision, lte: document.revision } },
          orderBy: { revision: "asc" },
          take: PAGE,
        });
        for (const row of revisions)
          yield {
            type: "member_memory_revision",
            id: row.id,
            documentId: document.id,
            revision: row.revision,
            content: row.content,
            sourceThreadId: ownThread(row.sourceThreadId),
            createdAt: iso(row.createdAt),
          };
        if (revisions.length < PAGE) break;
        revision = revisions.at(-1)!.revision;
      }
    }
    if (documents.length < PAGE) break;
    cursor = documents.at(-1)!.id;
  }

  const routines = await prisma.routine.findMany({
    where: { ...tenant, botId: { in: [...botIds] }, memberUserId: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  for (const routine of routines) {
    const subscriptions = readJsonColumn(
      StoredRoutineSubscriptionsSchema,
      routine.subscriptions,
      { table: "routines", column: "subscriptions", id: routine.id },
      "reject",
    );
    const watch = routine.watch;
    const { filter, ...target } =
      watch && typeof watch === "object" && !Array.isArray(watch) ? watch : {};
    const { messageProvider, eventFilters } = legacyRoutineFromSubscriptions(
      subscriptions,
      filter == null ? undefined : RoutineEventFilterSchema.parse(filter),
    );
    yield {
      type: "routine",
      id: routine.id,
      botId: routine.botId,
      threadId: ownThread(routine.threadId),
      name: routine.name,
      prompt: routine.prompt,
      crons: routine.crons,
      timezone: routine.timezone,
      active: routine.active,
      notify: routine.notify,
      sendToMessagingApp: routine.sendToMessagingApp,
      inChat: routine.inChat,
      ...{ subscriptions },
      messageProvider,
      eventFilters,
      modelProvider: routine.modelProvider,
      modelId: routine.modelId,
      thinkingLevel: routine.thinkingLevel,
      watch: json(watch ? target : null),
      endsAt: isoOrNull(routine.endsAt),
      createdAt: iso(routine.createdAt),
    };
  }

  const scratchpad = await prisma.scratchpadItem.findMany({
    where: { ...tenant, botId: { in: [...botIds] }, memberUserId: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  for (const item of scratchpad)
    yield {
      type: "scratchpad_item",
      id: item.id,
      botId: item.botId,
      title: item.title,
      status: item.status,
      notes: item.notes,
      createdAt: iso(item.createdAt),
      updatedAt: iso(item.updatedAt),
    };

  const skills = await prisma.agentSkill.findMany({
    where: { ...tenant, source: "user" },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  for (const skill of skills)
    yield {
      type: "agent_skill",
      id: skill.id,
      name: skill.name,
      description: skill.description,
      content: skill.content,
      files: json(skill.files),
      createdAt: iso(skill.createdAt),
    };

  const boards = await prisma.collection.findMany({
    where: {
      spaceId,
      kind: MIGRATED_BOARD_COLLECTION_KIND,
      OR: [{ memberUserId: userId }, ...(owner ? [{ memberUserId: null }] : [])],
    },
    orderBy: { id: "asc" },
  });
  for (const board of boards) {
    const row = { table: "collections", id: board.id };
    yield {
      type: "board_collection",
      id: board.id,
      name: board.name,
      memberOnly: board.memberUserId !== null,
      fields: readJsonColumn(
        z.array(CollectionFieldSchema),
        board.fields,
        { ...row, column: "fields" },
        "reject",
      ),
      views: readJsonColumn(
        z.array(CollectionViewSchema),
        board.views,
        { ...row, column: "views" },
        "reject",
      ),
      createdByBotId: ownBot(board.createdByBotId),
      createdByExporter: board.createdByUserId === userId,
      createdAt: iso(board.createdAt),
      updatedAt: iso(board.updatedAt),
      archivedAt: isoOrNull(board.archivedAt),
    };
    for (let cursor = ""; ; ) {
      const records = await prisma.collectionRecord.findMany({
        where: { spaceId, collectionId: board.id, id: { gt: cursor } },
        orderBy: { id: "asc" },
        take: PAGE,
      });
      for (const record of records)
        yield {
          type: "board_record",
          id: record.id,
          collectionId: board.id,
          values: readJsonColumn(
            z.record(z.string(), z.json()),
            record.values,
            { table: "collection_records", column: "values", id: record.id },
            "reject",
          ),
          createdByBotId: ownBot(record.createdByBotId),
          createdByExporter: record.createdByUserId === userId,
          createdAt: iso(record.createdAt),
          updatedAt: iso(record.updatedAt),
          archivedAt: isoOrNull(record.archivedAt),
        };
      if (records.length < PAGE) break;
      cursor = records.at(-1)!.id;
    }
  }
}
