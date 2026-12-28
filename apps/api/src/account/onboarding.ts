import type { JobPublisher } from "@rakazo/adapter-kit";
import type { ConnectorRegistry } from "@rakazo/adapters";
import { isMcpPresetConnected, mcpToolName, wakeRun } from "@rakazo/adapters";
import type { Actor, ConnectionCatalogItem, MessageBlock } from "@rakazo/contracts";
import {
  APP_CONNECTION_FOLLOW_UP_NONCE_PREFIX,
  appConnectCard,
  connectedAppBlock,
  MCP_PRESET_CONNECTOR_ID,
  matchAppCatalog,
  mcpPresetForBlock,
  normalizeMcpEndpoint,
  serverCopyLocale,
  translateServerCopy,
} from "@rakazo/core";
import type { Prisma, PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  allowSignedInMcpServer,
  appendEventInTransaction,
  changeMessageBlocks,
  createThreadMessageInTransaction,
  IsolationError,
  organizationItemIn,
  storedMessageBlocks,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { requireBotThread } from "../bots/bot-thread.js";
import { appConnectedPrompt } from "../bots/hidden-turns.prompt.js";
import { AppCardChangedError, ensureAppServerAccess } from "../integrations/assign-mcp-server.js";
import { queueConnectionFollowUp } from "../integrations/connection-follow-up.js";
import { lockApprovalServers, lockMcpAssignments } from "../integrations/mcp-approval.js";
import { resolveThreadTarget } from "../threads/thread-target.js";

/**
 * First-run conversational onboarding, seeded deterministically into the bot's
 * thread: greeting, a focus choice, and available app cards the user authorizes
 * inline. Focus must not rename the bot. No model tokens are spent.
 */

type OnboardingDeps = {
  prisma: PrismaClient;
  events: ThreadEvents;
  connectors: ConnectorRegistry;
};

type FocusOption = {
  id: string;
  letter: string;
  label: string;
  summary: string;
  apps: string[];
};

const FOCUS_OPTIONS: FocusOption[] = [
  {
    id: "day",
    letter: "A",
    label: "Day-to-day work",
    summary: "Slack, calendar, and email",
    apps: ["slack", "gmail", "googlecalendar"],
  },
  {
    id: "inbox",
    letter: "B",
    label: "Inbox & email",
    summary: "email and calendar",
    apps: ["gmail", "googlecalendar", "slack"],
  },
  {
    id: "research",
    letter: "C",
    label: "Research & writing",
    summary: "the web, notes, and docs",
    apps: ["hackernews", "notion", "googledocs"],
  },
  {
    id: "everything",
    letter: "D",
    label: "A bit of everything",
    summary: "Slack, calendar, and email",
    apps: ["slack", "gmail", "googlecalendar"],
  },
];

const ONBOARDING_CATALOGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  vi: {
    "What do you want me on first?": "Bạn muốn mình làm gì trước?",
    "Day-to-day work": "Công việc hằng ngày",
    "Inbox & email": "Hộp thư & email",
    "Research & writing": "Nghiên cứu & viết",
    "A bit of everything": "Mỗi thứ một chút",
    "Slack, calendar, and email": "Slack, lịch và email",
    "email and calendar": "email và lịch",
    "the web, notes, and docs": "web, ghi chú và tài liệu",
    "Got it. {summary}. I’ll see what’s already connected so I don’t make you set something up twice.":
      "Đã hiểu. {summary}. Mình sẽ xem những gì đã kết nối sẵn để bạn không phải thiết lập lại hai lần.",
    "What would you like to work on first?": "Bạn muốn bắt đầu làm việc gì trước?",
    "{named} are a good place to start. Connect them here and I’ll use what you already have.":
      "{named} là điểm khởi đầu phù hợp. Kết nối tại đây để mình dùng những gì bạn đã có.",
    "Hit those {count} and I’ll start pulling the picture.":
      "Kết nối {count} ứng dụng đó rồi mình sẽ bắt đầu tổng hợp thông tin.",
    one: "1",
    two: "2",
    three: "3",
  },
};

async function loadSavedUserLocale(
  prisma: PrismaClient,
  userId: string,
): Promise<string | null | undefined> {
  try {
    const user = await prisma.user?.findUnique?.({
      where: { id: userId },
      select: { locale: true },
    });
    return user?.locale;
  } catch {
    return undefined;
  }
}

function formatNameList(names: string[], savedLocale: unknown): string {
  if (names.length <= 1) return names[0] ?? "";
  const conjunction = serverCopyLocale(savedLocale) === "vi" ? " và " : ", and ";
  return `${names.slice(0, -1).join(", ")}${conjunction}${names.at(-1)}`;
}

async function post(
  deps: OnboardingDeps,
  target: { spaceId: string; botId: string; threadId: string },
  blocks: MessageBlock[],
  markUnread = true,
): Promise<string> {
  const committed = await deps.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const message = await createThreadMessageInTransaction(tx, {
      threadId: target.threadId,
      role: "bot",
      markUnread,
      blocks,
    });
    const event = await appendEventInTransaction(tx, {
      spaceId: target.spaceId,
      threadId: target.threadId,
      botId: target.botId,
      type: "thread.message.created",
      payload: { messageId: message.id, role: "bot", blocks },
    });
    return { message, event };
  });
  await deps.events.notify(target.threadId, committed.event.seq);
  return committed.message.id;
}

/** Every managed provider's apps; a provider that fails or takes over 15s is left out. */
export async function managedAppCatalog(
  connectors: ConnectorRegistry,
  actor: Actor,
  operationId: string,
  botId?: string,
  timeoutMs = 15_000,
): Promise<ConnectionCatalogItem[]> {
  const providers = connectors.managedProviders();
  if (providers.length === 0) return [];
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let onAbort: (() => void) | undefined;
  // A provider may ignore the signal, so the wait itself gives up when it fires.
  const givenUp = new Promise<ConnectionCatalogItem[]>((resolve) => {
    onAbort = () => resolve([]);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    const catalogs = await Promise.all(
      providers.map((provider) =>
        Promise.race([
          provider
            .catalog({
              operationId,
              traceId: operationId,
              spaceId: actor.spaceId,
              userId: actor.userId,
              botId,
              signal,
            })
            .catch(() => []),
          givenUp,
        ]),
      ),
    );
    return catalogs.flat();
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

/** Sentinel answerId for a focus card the user dismissed without choosing. */
export const FOCUS_DISMISSED_ANSWER_ID = "_dismissed";

export async function startOnboarding(
  deps: OnboardingDeps,
  actor: Actor,
  botId: string,
): Promise<{ firstBot: boolean }> {
  const { bot } = await requireBotThread(deps, actor, botId);
  const firstBot = await deps.prisma.bot.findFirst({
    where: { spaceId: bot.spaceId, archivedAt: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  return { firstBot: firstBot?.id === bot.id };
}

/** A focus card, or a question the bot asked itself; either way the thread already asks. */
function messageHasChoiceOrAsk(blocks: MessageBlock[]): boolean {
  return blocks.some((block) => block.kind === "choice" || block.kind === "ask");
}

function messageHasPendingChoice(blocks: MessageBlock[]): boolean {
  return blocks.some((block) => block.kind === "choice" && !block.answerId);
}

export async function promptFocus(
  deps: OnboardingDeps,
  actor: Actor,
  botId: string,
  welcome?: Extract<MessageBlock, { kind: "choice" }>,
): Promise<void> {
  const [{ bot, thread }, savedLocale] = await Promise.all([
    requireBotThread(deps, actor, botId),
    loadSavedUserLocale(deps.prisma, actor.userId),
  ]);
  const target = { spaceId: actor.spaceId, botId: bot.id, threadId: thread.id };
  const t = (message: string, values?: Record<string, string | number>) =>
    translateServerCopy(savedLocale, ONBOARDING_CATALOGS, message, values);
  const blocks: MessageBlock[] = [
    welcome ?? {
      kind: "choice",
      question: t("What do you want me on first?"),
      options: FOCUS_OPTIONS.map(({ id, letter, label }) => ({ id, letter, label: t(label) })),
    },
  ];
  // Check + insert + event in one transaction so concurrent promptFocus calls
  // cannot duplicate cards, and a concurrent user send cannot publish first.
  const committed = await deps.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT id FROM threads WHERE id = ${thread.id} FOR UPDATE`;
    const recent = await tx.message.findMany({
      where: { threadId: thread.id },
      select: { id: true, role: true, blocks: true },
      orderBy: { createdAt: "asc" },
    });
    if (recent.some((message) => message.role === "user")) return null;
    if (recent.some((message) => messageHasChoiceOrAsk(storedMessageBlocks(message)))) return null;
    // A bot whose creation intro is running asks what it is for itself (see enqueueBotIntroRun).
    const intro = await tx.run.findFirst({
      where: {
        threadId: thread.id,
        trigger: "created",
        status: { notIn: ["failed", "cancelled"] },
      },
      select: { id: true },
    });
    if (intro) return null;
    const message = await createThreadMessageInTransaction(tx, {
      threadId: target.threadId,
      role: "bot",
      markUnread: false,
      blocks,
    });
    const event = await appendEventInTransaction(tx, {
      spaceId: target.spaceId,
      threadId: target.threadId,
      botId: target.botId,
      type: "thread.message.created",
      payload: { messageId: message.id, role: "bot", blocks },
    });
    return { message, event };
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  if (!committed) return;
  await deps.events.notify(target.threadId, committed.event.seq);
}

/** Answer the first pending choice and notify after the transaction commits. */
async function answerPendingChoice(
  deps: OnboardingDeps,
  target: { spaceId: string; botId: string; threadId: string },
  mapBlock: (block: MessageBlock) => MessageBlock,
): Promise<boolean> {
  const claimed = await deps.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT id FROM threads WHERE id = ${target.threadId} FOR UPDATE`;
    const recent = await tx.message.findMany({
      where: { threadId: target.threadId },
      orderBy: { createdAt: "asc" },
    });
    const pending = recent.find((message) => messageHasPendingChoice(storedMessageBlocks(message)));
    if (!pending) return null;
    const next = changeMessageBlocks(pending, mapBlock);
    if (!next) return null;
    const { blocks } = next;
    await tx.message.update({ where: { id: pending.id }, data: { blocks: next.stored } });
    const event = await appendEventInTransaction(tx, {
      spaceId: target.spaceId,
      threadId: target.threadId,
      botId: target.botId,
      type: "thread.message.updated",
      payload: { messageId: pending.id, role: "bot", blocks },
    });
    return event;
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  if (!claimed) return false;
  await deps.events.notify(target.threadId, claimed.seq);
  return true;
}

export async function dismissFocus(
  deps: OnboardingDeps,
  actor: Actor,
  botId: string,
): Promise<boolean> {
  const { bot, thread } = await requireBotThread(deps, actor, botId);
  const target = { spaceId: actor.spaceId, botId: bot.id, threadId: thread.id };
  return answerPendingChoice(deps, target, (block) =>
    block.kind === "choice" && !block.answerId
      ? { ...block, answerId: FOCUS_DISMISSED_ANSWER_ID }
      : block,
  );
}

export async function chooseFocus(
  deps: OnboardingDeps,
  actor: Actor,
  botId: string,
  optionId: string,
): Promise<boolean> {
  const option = FOCUS_OPTIONS.find((entry) => entry.id === optionId);
  if (!option) throw new IsolationError();
  const [{ bot, thread }, savedLocale] = await Promise.all([
    requireBotThread(deps, actor, botId),
    loadSavedUserLocale(deps.prisma, actor.userId),
  ]);
  const target = { spaceId: actor.spaceId, botId: bot.id, threadId: thread.id };
  const t = (message: string, values?: Record<string, string | number>) =>
    translateServerCopy(savedLocale, ONBOARDING_CATALOGS, message, values);

  const claimed = await answerPendingChoice(deps, target, (block) =>
    block.kind === "choice" ? { ...block, answerId: option.id } : block,
  );
  if (!claimed) return false;

  // Keep the name and title the user chose when creating the bot; the focus
  // step only suggests apps, it must not rename the bot.
  await post(
    deps,
    target,
    [
      {
        kind: "text",
        text: t(
          "Got it. {summary}. I’ll see what’s already connected so I don’t make you set something up twice.",
          { summary: capitalize(t(option.summary)) },
        ),
      },
    ],
    false,
  );

  const catalog = await managedAppCatalog(deps.connectors, actor, "onboarding.choose", bot.id);
  const cards: MessageBlock[] = option.apps.flatMap((slug) => {
    const entry = matchAppCatalog(catalog, slug);
    return entry ? [appConnectCard(entry)] : [];
  });
  if (!cards.length) {
    await post(deps, target, [{ kind: "text", text: "What would you like to work on first?" }]);
    return true;
  }
  const cardNames = cards
    .map((card) => (card.kind === "app_connect" ? card.name : ""))
    .filter(Boolean);
  const named = formatNameList(cardNames, savedLocale);
  await post(deps, target, [
    {
      kind: "text",
      text: t(
        "{named} are a good place to start. Connect them here and I’ll use what you already have.",
        { named },
      ),
    },
  ]);
  await post(deps, target, cards);
  const countKey = cards.length === 1 ? "one" : cards.length === 2 ? "two" : "three";
  await post(deps, target, [
    {
      kind: "text",
      text: t("Hit those {count} and I’ll start pulling the picture.", { count: t(countKey) }),
    },
  ]);
  return true;
}

export async function markAppConnected(
  deps: OnboardingDeps & { jobs: Pick<JobPublisher, "enqueue"> },
  actor: Actor,
  botId: string,
  provider: string,
  connectorId = deps.connectors.defaultConnectorId,
  threadId?: string,
  messageId?: string,
  organizationConnectionId?: string,
  signedIn?: { id: string; revision: number; name: string; slug: string; endpoint: string | null },
): Promise<void> {
  const { bot, thread: ownThread } = await requireBotThread(deps, actor, botId);
  let thread = ownThread;
  let chatBotIds = [bot.id];
  if (threadId && threadId !== ownThread.id) {
    const candidate = await deps.prisma.thread.findFirst({
      where: { id: threadId, spaceId: actor.spaceId },
    });
    if (!candidate?.groupId) throw new IsolationError();
    const target = await resolveThreadTarget(deps.prisma, actor, { groupId: candidate.groupId });
    if (target.kind !== "group" || !target.memberBotIds.includes(botId)) throw new IsolationError();
    thread = { ...ownThread, id: target.threadId };
    chatBotIds = target.memberBotIds;
  }
  let connectedSlug = provider;
  let connectedName = provider;
  let shared: { id: string } | null = null;
  if (connectorId === MCP_PRESET_CONNECTOR_ID) {
    const preset = mcpPresetForBlock({ connectorId, provider });
    if (!preset) return;
    if (signedIn) {
      if (
        !preset.url ||
        normalizeMcpEndpoint(preset.url) !== normalizeMcpEndpoint(signedIn.endpoint)
      )
        throw new AppCardChangedError();
    } else if (!(await isMcpPresetConnected(deps.prisma, actor, preset))) return;
    connectedSlug = preset.id;
    connectedName = signedIn?.name ?? preset.name;
  } else {
    const providerAdapter = deps.connectors.managed(connectorId);
    if (!providerAdapter) return;
    const catalog = await providerAdapter.catalog(
      {
        operationId: "onboarding.appConnected",
        traceId: "onboarding.appConnected",
        spaceId: actor.spaceId,
        userId: actor.userId,
        botId,
        signal: AbortSignal.timeout(15_000),
      },
      provider,
    );
    const entry = matchAppCatalog(
      catalog.filter((item) => item.connectorId === connectorId),
      provider,
    );
    shared = organizationConnectionId
      ? await deps.prisma.connection.findFirst({
          where: {
            ...organizationItemIn(actor),
            id: organizationConnectionId,
            connectorId,
            provider: { equals: entry?.slug ?? provider, mode: "insensitive" },
            status: "connected",
          },
          select: { id: true },
        })
      : null;
    if (organizationConnectionId ? !shared : !entry?.connected) return;
    connectedSlug = entry?.slug ?? provider;
    connectedName = entry?.name ?? provider;
  }
  const committed = await deps.prisma.$transaction(async (tx) => {
    if (signedIn) {
      // Match the policy, assignment, server and thread lock order used by settings and deletion.
      await allowSignedInMcpServer(tx, actor, signedIn.id);
      await lockMcpAssignments(tx, actor);
      await lockApprovalServers(tx, actor, [signedIn.id]);
    }
    // Two authorizations may finish together on an onboarding message with multiple cards.
    await tx.$executeRaw`SELECT id FROM threads WHERE id = ${thread.id} FOR UPDATE`;
    // Onboarding cards sit at the start of the chat and inline cards near the end;
    // bound both reads so a long chat is never scanned in full.
    const select = { id: true, seq: true, blocks: true, botId: true, runId: true } as const;
    const first = signedIn
      ? []
      : await tx.message.findMany({
          where: { threadId: thread.id },
          select,
          orderBy: { seq: "asc" },
          take: 100,
        });
    const latest = signedIn
      ? []
      : await tx.message.findMany({
          where: { threadId: thread.id },
          select,
          orderBy: { seq: "desc" },
          take: 200,
        });
    const own = messageId
      ? await tx.message.findMany({ where: { id: messageId, threadId: thread.id }, select })
      : [];
    const messages = [
      ...new Map([...own, ...latest, ...first].map((m) => [m.id, m])).values(),
    ].sort((a, b) => b.seq - a.seq);
    const chatBots = new Set(chatBotIds);
    const runIds = messages.flatMap((message) =>
      message.botId && chatBots.has(message.botId) && message.runId ? [message.runId] : [],
    );
    const ownedRuns = runIds.length
      ? await tx.run.findMany({
          where: {
            id: { in: runIds },
            spaceId: actor.spaceId,
            userId: actor.userId,
            botId: { in: chatBotIds },
            bot: { archivedAt: null },
            threadId: thread.id,
          },
          select: {
            id: true,
            botId: true,
            status: true,
            trigger: true,
            sourceMessage: { select: { id: true, role: true, authorUserId: true, threadId: true } },
          },
        })
      : [];
    const runs = new Map(ownedRuns.map((run) => [run.id, run]));
    // An OAuth callback can arrive after another tab changed the card's selected account.
    if (signedIn) {
      const message = own.find((row) => row.botId === bot.id);
      const block =
        message &&
        storedMessageBlocks(message).find(
          (candidate) =>
            candidate.kind === "app_connect" &&
            candidate.provider === provider &&
            candidate.connectorId === connectorId,
        );
      if (
        block?.kind !== "app_connect" ||
        (message?.runId && runs.get(message.runId)?.botId !== bot.id) ||
        ((block.accountServerId || block.accountParentId) &&
          (block.accountServerId ?? block.accountParentId) !== signedIn.id)
      )
        throw new AppCardChangedError();
    }
    const changes = messages.flatMap((message) => {
      const requestingBotId = message.botId ?? bot.id;
      if (!chatBots.has(requestingBotId)) return [];
      const origin = message.runId ? runs.get(message.runId) : undefined;
      if (message.runId && origin?.botId !== requestingBotId) return [];
      const next = changeMessageBlocks(message, (block) => {
        if (
          block.kind === "app_connect" &&
          (block.organizationConnectionId !== shared?.id ||
            ((block.accountParentId || block.accountServerId) && !signedIn))
        )
          return block;
        return connectedAppBlock(
          block,
          connectorId,
          connectedSlug,
          deps.connectors.defaultConnectorId,
        );
      });
      return next ? [{ message, requestingBotId, origin, next }] : [];
    });
    const confirmedRequest = changes.some(
      ({ message, requestingBotId, origin }) =>
        message.id === messageId && requestingBotId === bot.id && origin,
    );
    const seenRequests = new Set<string>();
    const followUps: string[] = [];
    const events = [];
    for (const { message, requestingBotId, origin, next } of changes) {
      if (requestingBotId !== bot.id && !confirmedRequest) continue;
      if (signedIn)
        await ensureAppServerAccess(tx, actor, {
          botId,
          serverId: signedIn.id,
          revision: signedIn.revision,
        });
      const newest = !seenRequests.has(requestingBotId);
      if (origin) seenRequests.add(requestingBotId);
      if (
        confirmedRequest &&
        newest &&
        origin &&
        (origin.trigger === "user" || origin.trigger === "follow_up") &&
        origin.status !== "cancelled" &&
        origin.status !== "failed"
      ) {
        const source = origin.sourceMessage;
        const sourceMessageId =
          source?.role === "user" &&
          source.authorUserId === actor.userId &&
          source.threadId === thread.id
            ? source.id
            : undefined;
        const followUp = await queueConnectionFollowUp(tx, actor, {
          botId: requestingBotId,
          threadId: thread.id,
          prompt: appConnectedPrompt(
            connectedName,
            signedIn ? mcpToolName(signedIn.slug, "") : undefined,
          ),
          trigger: "follow_up",
          clientNonce: `${APP_CONNECTION_FOLLOW_UP_NONCE_PREFIX}${message.id}`,
          sourceMessageId,
        });
        followUps.push(followUp);
      }
      await tx.message.update({ where: { id: message.id }, data: { blocks: next.stored } });
      events.push(
        await appendEventInTransaction(tx, {
          spaceId: actor.spaceId,
          threadId: thread.id,
          botId: requestingBotId,
          type: "thread.message.updated",
          payload: { messageId: message.id, role: "bot", blocks: next.blocks },
        }),
      );
    }
    return { events, followUps };
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  for (const event of committed.events)
    await bestEffort("notify connected app card", deps.events.notify(thread.id, event.seq));
  for (const runId of committed.followUps) await wakeRun(deps.jobs, runId);
}

function capitalize(value: string): string {
  return value.length > 0 ? (value[0] ?? "").toUpperCase() + value.slice(1) : value;
}
