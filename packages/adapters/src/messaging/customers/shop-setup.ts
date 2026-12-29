import type { Actor, CustomerCare } from "@rakazo/contracts";
import { CustomerCareSchema } from "@rakazo/contracts";
import { ClientError, redactSecrets, unlistedContacts, unlistedFigures } from "@rakazo/core";
import {
  listCustomerChannels,
  notFromCustomers,
  readCollectionFields,
  requireOwnedCare,
  requireVisibleCollection,
  storedMessageBlocks,
} from "@rakazo/db";
import { z } from "zod";
import type { FleetCardSummary } from "../../approvals/approval-ask.js";
import type { RunContext } from "../../runs/assembly/run-context.js";
import { listAgentSkillRecords } from "../../tools/skill-tools.js";
import { SHOP_CARE, SHOP_SETUP, shopSetupArgs } from "./customer-tools.tool-definition.js";

const OWNER_MESSAGES = 40;

/** Tools whose answers hold only the owner's words or VNBot's own; any other may carry a stranger's. */
export const OWN_WORDS_TOOLS: ReadonlySet<string> = new Set([
  SHOP_CARE,
  SHOP_SETUP,
  "ask_user",
  "message_user",
  "remember",
]);

/** The change the handler saves: worked out before the gate, so a card shows exactly this. */
export const PreparedShopSetup = z.object({
  channelId: z.string(),
  care: CustomerCareSchema.partial(),
});

type Prepared = {
  args: z.infer<typeof PreparedShopSetup>;
  summary: FleetCardSummary;
  /** The owner has not said this themselves, so they agree to it on a card first. */
  held: boolean;
};

/**
 * Turns what the owner asked for in chat into the care to save. It is saved at once when it is
 * plainly theirs. It waits for a tap when this turn read anyone else's words, or when it holds a
 * price, offer or file they never mentioned: a customer's message must not become the shop's word.
 */
export async function prepareShopSetup(
  ctx: RunContext,
  given: Record<string, unknown>,
): Promise<{ error: string } | Prepared> {
  if (ctx.source.messagingChannelRun || !ctx.source.ownerStartedRun)
    return { error: "Only the shop's owner can set this up, from their own chat." };
  const input = shopSetupArgs.safeParse(given);
  if (!input.success) return { error: z.prettifyError(input.error) };
  const { prisma } = ctx.deps;
  const wanted = input.data;
  const actor = { spaceId: ctx.run.spaceId, userId: ctx.run.userId } as Actor;
  const channels = await listCustomerChannels(prisma, actor);
  const channel =
    channels.find(({ id }) => id === wanted.channel) ??
    channels.find(({ botId }) => botId === ctx.bot.id) ??
    channels[0];
  if (!channel) return { error: "No customer channel is connected." };
  const [files, skills, said] = await Promise.all([
    wanted.files?.length
      ? prisma.artifact.findMany({
          where: { ...actor, name: { in: wanted.files }, ...notFromCustomers },
          orderBy: { createdAt: "desc" },
          distinct: ["name"],
          select: { id: true, name: true },
        })
      : [],
    wanted.skills?.length ? listAgentSkillRecords(prisma, actor) : [],
    prisma.message.findMany({
      where: { threadId: ctx.thread.id, role: "user", authorUserId: actor.userId },
      orderBy: { seq: "desc" },
      take: OWNER_MESSAGES,
      select: { id: true, blocks: true },
    }),
  ]);
  const absent = [
    ...(wanted.files ?? []).filter((name) => !files.some((file) => file.name === name)),
    ...(wanted.skills ?? []).filter((name) => !skills.some((skill) => skill.name === name)),
  ];
  if (absent.length) return { error: `Not found: ${absent.join(", ")}.` };
  const now = channel.care;
  const change: Partial<CustomerCare> = {
    ...(wanted.guide !== undefined && { guide: redactSecrets(wanted.guide, ctx.secrets) }),
    ...(wanted.files && { files: files.map(({ id, name }) => ({ artifactId: id, name })) }),
    ...(wanted.product_list && {
      products: {
        collectionId: wanted.product_list.collection_id,
        fieldIds: wanted.product_list.fields,
      },
    }),
    ...(wanted.skills && {
      skills: skills.filter(({ name }) => wanted.skills!.includes(name)).map(({ id }) => id),
    }),
    ...(wanted.read_every_reply !== undefined && {
      replies: wanted.read_every_reply ? ("review" as const) : ("auto" as const),
    }),
    ...(wanted.suggest_follow_ups !== undefined && { followUps: wanted.suggest_follow_ups }),
    ...(wanted.replies_a_day && { dailyReplies: wanted.replies_a_day }),
  };
  const care = { ...now, ...change };
  let shown: { id: string; name: string }[] = [];
  try {
    await requireOwnedCare(prisma, actor, care);
    if (care.products) {
      const { collectionId, fieldIds } = care.products;
      const list = await requireVisibleCollection(prisma, actor, collectionId);
      shown = readCollectionFields(list.id, list.fields).filter(({ id }) => fieldIds.includes(id));
      if (wanted.product_list && shown.length !== new Set(fieldIds).size)
        return { error: "The product list has no such field." };
    }
  } catch (error) {
    if (error instanceof ClientError) return { error: error.message };
    throw error;
  }
  const words = said.flatMap((message) =>
    storedMessageBlocks(message).flatMap((block) =>
      block.kind === "text" ? [block.text] : block.kind === "file" ? [block.name] : [],
    ),
  );
  const newFiles = care.files.filter(
    (file) => !now.files.some(({ artifactId }) => artifactId === file.artifactId),
  );
  const shownBefore =
    now.products?.collectionId === care.products?.collectionId
      ? (now.products?.fieldIds ?? [])
      : [];
  const held =
    ctx.state.readOthers === true ||
    unlistedFigures(care.guide, [now.guide, ...words]).length > 0 ||
    repeatsOthers(care.guide, [now.guide, ...words], ctx.state.outsideText) ||
    unlistedContacts(care.guide, [now.guide, ...words]).length > 0 ||
    newFiles.some(({ name }) => !words.some((text) => text.includes(name))) ||
    // A list may also hold what the shop paid, so a field customers have not seen is always asked.
    shown.some(({ id }) => !shownBefore.includes(id));
  return {
    args: { channelId: channel.id, care: change },
    summary: {
      title: "Change how your bot looks after customers?",
      lines: changes(now, care, {
        fields: shown.map(({ name }) => name),
        skills: skills.filter(({ id }) => care.skills.includes(id)).map(({ name }) => name),
      }),
    },
    held,
  };
}

const RUN_OF_WORDS = 6;
const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];

/** Whether `text` repeats a stretch of what others wrote that the owner's own words do not hold. */
function repeatsOthers(text: string, own: readonly string[], others: string): boolean {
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

/** What changes, one "Name: value" a line, which the card shows in the reader's language. */
function changes(
  now: CustomerCare,
  next: CustomerCare,
  names: { fields: string[]; skills: string[] },
): string[] {
  const differs = (key: keyof CustomerCare) =>
    JSON.stringify(now[key]) !== JSON.stringify(next[key]);
  const yes = (value: boolean) => (value ? "Yes" : "No");
  return [
    ...(differs("files")
      ? [`Files for customers: ${next.files.map(({ name }) => name).join(", ") || "-"}`]
      : []),
    ...(differs("products") ? [`Product details shown: ${names.fields.join(", ")}`] : []),
    ...(differs("skills") ? [`Skills: ${names.skills.join(", ") || "-"}`] : []),
    ...(differs("replies") ? [`You read every reply: ${yes(next.replies === "review")}`] : []),
    ...(differs("followUps") ? [`Suggests writing first: ${yes(next.followUps)}`] : []),
    ...(differs("dailyReplies") ? [`Replies a day: ${next.dailyReplies}`] : []),
    ...(differs("guide") ? [`Tells customers: ${next.guide}`] : []),
  ];
}
