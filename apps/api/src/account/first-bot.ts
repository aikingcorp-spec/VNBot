import { createHash } from "node:crypto";
import type { ProductAnalytics } from "@rakazo/adapter-kit";
import type { Actor, Bot } from "@rakazo/contracts";
import { BOT_COLOR_LIST, FIRST_BOT_SPAWN_KEY } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { BotCreationLockedError, personalOrganizationSlug, runAsSystem } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";

// A deletion keeps the bot id even after a rename, so a later login cannot resurrect it.
function firstBotId(actor: Actor) {
  return createHash("sha256")
    .update(JSON.stringify(["first-bot", actor.spaceId, actor.userId]))
    .digest("hex")
    .slice(0, 32);
}

function firstBotInput(actor: Actor) {
  return {
    id: firstBotId(actor),
    name: "Chief",
    description: "",
    instructions: "",
    notifyOnFinish: true,
    dailyCheckIns: false,
    computerMode: "dedicated",
    conversationMode: "private",
    color: `${BOT_COLOR_LIST.find((color) => color.id === "orange")?.hex ?? "#FF781C"}::shape_0`,
    spawnKey: FIRST_BOT_SPAWN_KEY,
  } as const;
}

async function personalSpace(prisma: PrismaClient, actor: Actor) {
  return prisma.space.findFirst({
    where: {
      id: actor.spaceId,
      isDefault: true,
      createdByUserId: actor.userId,
      organization: { slug: personalOrganizationSlug(actor.userId) },
      pausedAt: null,
      deletingAt: null,
      memberships: { some: { userId: actor.userId } },
    },
    select: { id: true },
  });
}

type BotCreate = ReturnType<typeof firstBotInput>;

export type FirstBotDeps = {
  analytics?: ProductAnalytics;
  prisma: PrismaClient;
  /** Idempotent on spawnKey: a concurrent create of the same key returns the bot that won. */
  createBot: (actor: Actor, input: BotCreate) => Promise<Bot>;
  /** Starts a new bot's intro run, which asks what it is for when a model is set up. */
  introduce: (actor: Actor, bot: Bot) => Promise<void>;
  /** Posts the focus choice while the thread is still idle and no intro run asks instead. */
  promptFocus: (actor: Actor, botId: string) => Promise<void>;
  welcome?: (actor: Actor, botId: string) => Promise<boolean>;
};

/** Welcome a new account once. Existing accounts keep their own bots. */
export async function ensureFirstBot(
  deps: FirstBotDeps,
  actor: Actor,
  options?: { skipWelcome?: boolean },
): Promise<{ botId: string | null }> {
  const existing = await existingFirstBot(deps.prisma, actor);
  if (existing) {
    if (!options?.skipWelcome && existing.spawnKey === FIRST_BOT_SPAWN_KEY) {
      await deps.welcome?.(actor, existing.id);
    }
    return { botId: existing.id };
  }
  const created = await createFirstBot(deps, actor, options?.skipWelcome);
  if (created) return { botId: created };
  // A concurrent call can create Chief between the keyed read and the history check.
  const concurrent = await existingFirstBot(deps.prisma, actor);
  if (!options?.skipWelcome && concurrent?.spawnKey === FIRST_BOT_SPAWN_KEY) {
    await deps.welcome?.(actor, concurrent.id);
  }
  return { botId: concurrent?.id ?? null };
}

async function existingFirstBot(prisma: PrismaClient, actor: Actor) {
  const candidates = await prisma.bot.findMany({
    where: {
      spaceId: actor.spaceId,
      userId: actor.userId,
      archivedAt: null,
      OR: [{ spawnKey: FIRST_BOT_SPAWN_KEY }, { name: "Chief" }],
    },
    select: { id: true, spawnKey: true },
    orderBy: { createdAt: "asc" },
  });
  // A Chief made before the spawn key existed is matched by name.
  const found =
    candidates.find((bot) => bot.spawnKey === FIRST_BOT_SPAWN_KEY) ?? candidates.at(0) ?? null;
  return found;
}

async function createFirstBot(
  deps: FirstBotDeps,
  actor: Actor,
  skipWelcome = false,
): Promise<string | null> {
  if (await hasChatHistory(deps.prisma, actor)) return null;
  if (!(await personalSpace(deps.prisma, actor))) return null;
  let bot: Bot;
  try {
    bot = await deps.createBot(actor, firstBotInput(actor));
  } catch (error) {
    // The owner bars members from creating bots, so the invitee opens the Space as it is.
    if (error instanceof BotCreationLockedError) return null;
    throw error;
  }
  deps.analytics?.capture(
    actor.userId,
    { name: "primary_bot_created" },
    { id: bot.id, at: new Date() },
  );
  if (skipWelcome) return bot.id;
  if (await deps.welcome?.(actor, bot.id)) return bot.id;
  // Each runs at most once per thread, and in this order: the focus card waits for an intro run
  // that is already committed, so a concurrent call cannot leave both openers. A bot that is
  // only found is left as it is, since whoever created it greets it.
  await bestEffort("first bot intro run", deps.introduce(actor, bot));
  // A failed card leaves Chief usable; the person can type to it.
  await bestEffort("first bot focus prompt", deps.promptFocus(actor, bot.id));
  return bot.id;
}

/**
 * Whether the person has chatted before. Chief welcomes a new account, not a new Space: a chat in
 * any Space the person made means they have been here before, so a Space or organization they add
 * later starts empty.
 * A request sees only its own Space, so this one read looks past it, and only at
 * whether the person's own Spaces hold anything: ids, never content.
 */
export function hasChatHistory(prisma: PrismaClient, actor: Actor): Promise<boolean> {
  return runAsSystem("first bot checks the person's own Spaces for chats", async () => {
    const created = await prisma.space.findMany({
      // Still a member: a Space handed over when they left an organization is no longer theirs to
      // look into, even as a yes or no.
      where: { createdByUserId: actor.userId, memberships: { some: { userId: actor.userId } } },
      select: { id: true },
    });
    const where = {
      spaceId: { in: [actor.spaceId, ...created.map((space) => space.id)] },
    };
    const select = { id: true } as const;
    const found = await Promise.all([
      prisma.bot.findFirst({ where, select }),
      prisma.chatGroup.findFirst({ where, select }),
      prisma.botDeletion.findFirst({ where, select }),
    ]);
    return found.some(Boolean);
  });
}
