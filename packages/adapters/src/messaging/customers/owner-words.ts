import { unlistedContacts, unlistedFigures } from "@rakazo/core";
import { notFromCustomers, storedMessageBlocks } from "@rakazo/db";
import type { RunContext } from "../../runs/assembly/run-context.js";

const OWNER_MESSAGES = 40;

/** Financial instructions can only come from this turn, with no file names or history. */
export async function ownerTurn(ctx: RunContext) {
  if (
    !ctx.run.sourceMessageId ||
    ctx.thread.groupId ||
    ctx.source.messagingChannelRun ||
    !ctx.source.ownerStartedRun ||
    ctx.source.customerRun
  )
    return [];
  const row = await ctx.deps.prisma.message.findFirst({
    where: {
      id: ctx.run.sourceMessageId,
      threadId: ctx.thread.id,
      role: "user",
      authorUserId: ctx.run.userId,
    },
    select: { id: true, blocks: true },
  });
  return row
    ? storedMessageBlocks(row).flatMap((block) => (block.kind === "text" ? [block.text] : []))
    : [];
}

/** What the owner wrote in this chat lately, and the files they sent, by name. */
export async function ownerWords(ctx: RunContext): Promise<string[]> {
  const said = await ctx.deps.prisma.message.findMany({
    where: { threadId: ctx.thread.id, role: "user", authorUserId: ctx.run.userId },
    orderBy: { seq: "desc" },
    take: OWNER_MESSAGES,
    select: { id: true, blocks: true },
  });
  return said.flatMap((message) =>
    storedMessageBlocks(message).flatMap((block) =>
      block.kind === "text"
        ? [block.text]
        : (block.kind === "file" || block.kind === "image") && block.name
          ? [block.name]
          : [],
    ),
  );
}

/** Two devices can write one file name differently: in case, or in how its accents are stored. */
export const plainName = (name: string) => name.normalize("NFC").trim().toLowerCase();

/**
 * The files in this chat, newest first: what the owner sent and what the bot made or attached.
 * A name means the one here, never a file of the same name in another of their chats.
 */
export async function filesHere(ctx: RunContext): Promise<{ id: string; name: string }[]> {
  const { prisma } = ctx.deps;
  const recent = await prisma.message.findMany({
    where: { threadId: ctx.thread.id },
    orderBy: { seq: "desc" },
    take: 200,
    select: { id: true, blocks: true },
  });
  const ids = recent.flatMap((message) =>
    storedMessageBlocks(message).flatMap((block) =>
      block.kind === "file" || block.kind === "image" ? [block.artifactId] : [],
    ),
  );
  const kept = await prisma.artifact.findMany({
    where: {
      id: { in: ids },
      spaceId: ctx.run.spaceId,
      userId: ctx.run.userId,
      ...notFromCustomers,
    },
    select: { id: true, name: true },
  });
  return ids.flatMap((id) => kept.find((file) => file.id === id) ?? []);
}

/**
 * Whether `text` holds a price, an offer, an account or a stretch of others' words that is not in
 * `own`: then somebody else may have put it there.
 */
export function notOwnersWords(ctx: RunContext, text: string, own: readonly string[]): boolean {
  return (
    unlistedFigures(text, own).length > 0 ||
    unlistedContacts(text, own).length > 0 ||
    repeatsOthers(text, own, ctx.state.outsideText)
  );
}

const RUN_OF_WORDS = 6;
const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];

/** Whether `text` repeats a stretch of what others wrote that the owner's own words do not hold. */
export function repeatsOthers(text: string, own: readonly string[], others: string): boolean {
  if (!others) return false;
  const flat = (parts: readonly string[]) => ` ${parts.join(" ")} `;
  const theirs = flat(wordsOf(others));
  const mine = own.map((entry) => flat(wordsOf(entry)));
  const words = wordsOf(text);
  return words.some((_, start) => {
    const stretch = flat(words.slice(start, start + RUN_OF_WORDS));
    return (
      start + RUN_OF_WORDS <= words.length &&
      theirs.includes(stretch) &&
      !mine.some((entry) => entry.includes(stretch))
    );
  });
}
