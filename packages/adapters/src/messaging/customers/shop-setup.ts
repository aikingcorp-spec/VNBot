import type { Actor, CustomerCare } from "@rakazo/contracts";
import { CustomerCareSchema } from "@rakazo/contracts";
import { ClientError, redactSecrets, shopChannelName } from "@rakazo/core";
import {
  listCustomerChannels,
  readCollectionFields,
  requireOwnedCare,
  requireVisibleCollection,
} from "@rakazo/db";
import { z } from "zod";
import type { FleetCardSummary } from "../../approvals/approval-ask.js";
import type { RunContext } from "../../runs/assembly/run-context.js";
import { listAgentSkillRecords } from "../../tools/skill-tools.js";
import { SHOP_CARE, SHOP_REQUESTS, shopSetupArgs } from "./customer-tools.tool-definition.js";
import { filesHere, notOwnersWords, ownerTurn, ownerWords, plainName } from "./owner-words.js";

export const NO_CHANNEL =
  "No customer channel yet. Show the card to connect Zalo with connect_app (app: zalo).";

const TITLE = "Change how your bot looks after customers?";
const UNCHANGED = "Nothing to change: it is set that way already.";

/** Tools whose answers hold only the owner's words or VNBot's own; any other may carry a stranger's. */
export const OWN_WORDS_TOOLS: ReadonlySet<string> = new Set([
  SHOP_CARE,
  ...SHOP_REQUESTS,
  "ask_user",
  "generate_image",
  "message_user",
  "remember",
]);

/** The change the handler saves: worked out before the gate, so a card shows exactly this. */
export const PreparedShopSetup = z.object({
  channelIds: z.array(z.string()).min(1),
  /** Only the switch: each channel goes back to how it answered before. */
  answering: z.boolean().optional(),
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
  const channels = (await listCustomerChannels(prisma, actor)).filter(
    (channel) => channel.canEditCare,
  );
  if (channels.length === 0) return { error: NO_CHANNEL };
  // Two shops must never get each other's words, so only the one they can mean will do.
  const own = channels.filter(({ botId }) => botId === ctx.bot.id);
  const meant = wanted.channel
    ? channels.filter(({ id }) => id === wanted.channel)
    : own.length
      ? own
      : channels;
  const [channel] = meant;
  const asked = Object.entries(wanted).filter(
    ([key, value]) => value !== undefined && key !== "channel",
  );
  // "Stop answering customers" is about all of the bot's channels unless the owner names one.
  if (channel && asked.length === 1 && wanted.answer_customers !== undefined) {
    const on = wanted.answer_customers;
    const changing = meant.filter(({ care }) => (care.replies === "off") === on);
    if (changing.length === 0) return { error: UNCHANGED };
    return {
      args: { channelIds: changing.map(({ id }) => id), answering: on, care: {} },
      summary: {
        title: TITLE,
        lines: [
          `Channel: ${changing.map(shopChannelName).join(", ")}`,
          `The bot answers: ${on ? "Yes" : "No"}`,
        ],
      },
      // Going quiet is always safe to do at once.
      held: on && ctx.state.readOthers === true,
    };
  }
  if (!channel || meant.length > 1)
    return {
      error: `Say which channel, by its id: ${channels
        .map((each) => `${each.id} (${shopChannelName(each)}, ${each.botName})`)
        .join("; ")}. Ask the owner if you cannot tell.`,
    };
  const [here, skills, words] = await Promise.all([
    wanted.files?.length ? filesHere(ctx) : [],
    wanted.skills?.length ? listAgentSkillRecords(prisma, actor) : [],
    ownerWords(ctx),
  ]);
  // A file it gives out already keeps its place unless this chat has a newer one of that name.
  const known = [
    ...here,
    ...channel.care.files.map(({ artifactId, name }) => ({ id: artifactId, name })),
  ];
  const files = (wanted.files ?? []).flatMap(
    (name) => known.find((file) => plainName(file.name) === plainName(name)) ?? [],
  );
  const noFile = (wanted.files ?? []).filter(
    (name) => !files.some((file) => plainName(file.name) === plainName(name)),
  );
  if (noFile.length)
    return { error: `Not in this chat: ${noFile.join(", ")}. Ask the owner to send it here.` };
  const noSkill = (wanted.skills ?? []).filter(
    (name) => !skills.some((skill) => skill.name === name),
  );
  if (noSkill.length)
    return {
      error: `No such skill: ${noSkill.join(", ")}. There are: ${skills.map(({ name }) => name).join(", ") || "none"}.`,
    };
  const now = channel.care;
  if (
    now.replies === "off" &&
    wanted.read_every_reply !== undefined &&
    wanted.answer_customers === undefined
  )
    return {
      error:
        "You are switched off for customers here. Give answer_customers true too if the owner wants you to answer them again, or leave read_every_reply out.",
    };
  const account = wanted.receiving_account;
  const change: Partial<CustomerCare> = {
    ...(account !== undefined && { receivingAccount: account }),
    ...(wanted.guide !== undefined && { guide: redactSecrets(wanted.guide, ctx.secrets) }),
    ...(wanted.files && { files: files.map(({ id, name }) => ({ artifactId: id, name })) }),
    ...(wanted.product_list !== undefined && {
      products: wanted.product_list && {
        collectionId: wanted.product_list.collection_id,
        fieldIds: wanted.product_list.fields,
      },
    }),
    ...(wanted.forget_answers && {
      answers: now.answers.filter(({ question }) => !wanted.forget_answers!.includes(question)),
    }),
    ...(wanted.when_stuck !== undefined && {
      whenStuck: redactSecrets(wanted.when_stuck, ctx.secrets),
    }),
    ...(wanted.skills && {
      skills: skills.filter(({ name }) => wanted.skills!.includes(name)).map(({ id }) => id),
    }),
    ...(wanted.answer_customers === false
      ? { replies: "off" as const }
      : wanted.read_every_reply !== undefined
        ? { replies: wanted.read_every_reply ? ("review" as const) : ("auto" as const) }
        : wanted.answer_customers && now.replies === "off"
          ? { replies: now.repliesWhenOn }
          : {}),
    ...(wanted.new_customers && {
      newCustomers: wanted.new_customers === "wait" ? ("wait" as const) : ("answer" as const),
    }),
    ...(wanted.suggest_follow_ups !== undefined && { followUps: wanted.suggest_follow_ups }),
    ...(wanted.pictures !== undefined && {
      images: wanted.pictures ? ("auto" as const) : ("off" as const),
    }),
    ...(wanted.pictures_a_day && { imagesADay: wanted.pictures_a_day }),
    ...(wanted.pictures_per_customer && { imagesPerCustomer: wanted.pictures_per_customer }),
    ...(wanted.replies_a_day && { dailyReplies: wanted.replies_a_day }),
  };
  const care = { ...now, ...change };
  let shown: { id: string; name: string }[] = [];
  try {
    await requireOwnedCare(prisma, actor, change, now);
    if (care.products) {
      const { collectionId, fieldIds } = care.products;
      const list = await requireVisibleCollection(prisma, actor, collectionId);
      shown = readCollectionFields(list.id, list.fields).filter(({ id }) => fieldIds.includes(id));
      if (wanted.product_list && shown.length !== new Set(fieldIds).size)
        return {
          error: `The product list has no such field. Give field ids: ${readCollectionFields(
            list.id,
            list.fields,
          )
            .map(({ id, name }) => `${id} (${name})`)
            .join(", ")}.`,
        };
    }
  } catch (error) {
    if (error instanceof ClientError) return { error: error.message };
    throw error;
  }
  const newFiles = care.files.filter(
    (file) => !now.files.some(({ artifactId }) => artifactId === file.artifactId),
  );
  const shownBefore =
    now.products?.collectionId === care.products?.collectionId
      ? (now.products?.fieldIds ?? [])
      : [];
  const holdsAccount =
    account !== undefined &&
    (!account ||
      !(await ownerTurn(ctx)).some(
        (text) =>
          new RegExp(`(?<!\\d)${account.number}(?!\\d)`).test(text) &&
          plainName(text).includes(plainName(account.holder)) &&
          plainName(text).includes(plainName(account.bank)) &&
          !notOwnersWords(ctx, account.number, [text]),
      ));
  const held =
    holdsAccount ||
    ctx.state.readOthers === true ||
    notOwnersWords(ctx, `${care.guide}\n${care.whenStuck}`, [now.guide, now.whenStuck, ...words]) ||
    newFiles.some(({ name }) => !words.some((text) => plainName(text).includes(plainName(name)))) ||
    // A list may also hold what the shop paid, so a field customers have not seen is always asked.
    shown.some(({ id }) => !shownBefore.includes(id));
  const lines = changes(now, care, {
    fields: shown.map(({ name }) => name),
    skills: skills.filter(({ id }) => care.skills.includes(id)).map(({ name }) => name),
  });
  if (lines.length === 0) return { error: UNCHANGED };
  return {
    args: { channelIds: [channel.id], care: change },
    summary: {
      title: TITLE,
      lines: [
        ...(channels.length > 1
          ? [`Channel: ${shopChannelName(channel)} (${channel.botName})`]
          : []),
        ...lines,
      ],
    },
    held,
  };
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
    ...(differs("receivingAccount")
      ? [
          `Receiving account: ${next.receivingAccount ? [next.receivingAccount.bank, next.receivingAccount.number, next.receivingAccount.holder].join(" · ") : "-"}`,
        ]
      : []),
    ...(differs("files")
      ? [`Files for customers: ${next.files.map(({ name }) => name).join(", ") || "-"}`]
      : []),
    ...(differs("products") ? [`Product details shown: ${names.fields.join(", ") || "-"}`] : []),
    ...(differs("skills") ? [`Skills: ${names.skills.join(", ") || "-"}`] : []),
    ...(differs("replies")
      ? [
          ...(next.replies === "off" || now.replies === "off"
            ? [`The bot answers: ${yes(next.replies !== "off")}`]
            : []),
          ...(next.replies === "review" || now.replies === "review"
            ? [`You read every reply: ${yes(next.replies === "review")}`]
            : []),
        ]
      : []),
    ...(differs("whenStuck") ? [`If the bot breaks down: ${next.whenStuck || "-"}`] : []),
    ...(differs("answers")
      ? [
          `Forgets the answer to: ${now.answers
            .filter(({ question }) => !next.answers.some((kept) => kept.question === question))
            .map(({ question }) => question)
            .join("; ")}`,
        ]
      : []),
    ...(differs("newCustomers")
      ? [`New customers wait for you: ${yes(next.newCustomers === "wait")}`]
      : []),
    ...(differs("followUps") ? [`Suggests writing first: ${yes(next.followUps)}`] : []),
    ...(differs("images") ? [`AI pictures for customers: ${yes(next.images !== "off")}`] : []),
    ...(differs("imagesPerCustomer")
      ? [`Pictures a day for one customer: ${next.imagesPerCustomer}`]
      : []),
    ...(differs("imagesADay") ? [`Pictures a day: ${next.imagesADay}`] : []),
    ...(differs("dailyReplies") ? [`Replies a day: ${next.dailyReplies}`] : []),
    ...(differs("guide") ? [`Tells customers: ${next.guide || "-"}`] : []),
  ];
}
