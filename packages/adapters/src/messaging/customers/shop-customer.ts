import { teamChatAmbientJob } from "@rakazo/adapter-kit";
import type { Actor, CustomerCare, CustomerChat } from "@rakazo/contracts";
import { DEFAULT_CUSTOMER_CARE, OrderAmount, OrderState } from "@rakazo/contracts";
import {
  messagingProviderName,
  redactSecrets,
  sanitizeMessagingLabel,
  unlistedContacts,
  unlistedFigures,
} from "@rakazo/core";
import {
  handCustomerChat,
  listCustomerChannels,
  listCustomerChats,
  setAboutCustomer,
  setOrderState,
} from "@rakazo/db";
import { z } from "zod";
import type { FleetCardSummary } from "../../approvals/approval-ask.js";
import { scheduledGroup } from "../../routines/routine-group.js";
import type { RunContext } from "../../runs/assembly/run-context.js";
import { messageCustomerArgs, shopCustomerArgs } from "./customer-tools.tool-definition.js";
import {
  filesHere,
  notOwnersWords,
  ownerTurn,
  ownerWords,
  plainName,
  repeatsOthers,
} from "./owner-words.js";

export const PreparedShopCustomer = z.object({
  chatId: z.string(),
  name: z.string(),
  order: z.object({ code: z.string(), state: OrderState }).optional(),
  botAnswers: z.boolean().optional(),
  about: z.string().optional(),
});
type PreparedShopCustomer = z.infer<typeof PreparedShopCustomer>;

/** Its words alone, without accents: owners type "thao" for Thảo. */
const flat = (text: string) => {
  const plain = text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("đ", "d");
  return ` ${(plain.match(/[\p{L}\d]+/gu) ?? []).join(" ")} `;
};
/** "Chị Lan" is how the owner calls the customer whose name there is Lan Nguyễn. */
const ADDRESSED = /^ (?:khach|chi|anh|em|co|chu|bac|ong|ba|di|cau|ban|be) (?=\S)/;

/**
 * The one customer the owner means. A name two customers share is refused even when one matches
 * better: anyone can give themselves another customer's name. The owner then says which by what
 * tells them apart, and the bot names that chat by its id.
 */
async function findCustomer(
  ctx: RunContext,
  customer: string,
): Promise<{ error: string } | CustomerChat> {
  const actor = { spaceId: ctx.run.spaceId, userId: ctx.run.userId } as Actor;
  const chats = await listCustomerChats(ctx.deps.prisma, actor);
  const byId = chats.find(({ id }) => id === customer);
  if (byId) return byId;
  const named = (wanted: string) =>
    wanted.trim() ? chats.filter(({ name }) => flat(name).includes(wanted)) : [];
  const said = flat(customer);
  const whole = named(said);
  const matches = whole.length ? whole : named(said.replace(ADDRESSED, " "));
  if (matches.length === 0)
    return {
      error:
        "No customer has that name. Look for it in shop_overview, or ask the owner how it shows in the chat app.",
    };
  if (matches.length === 1) return matches[0]!;
  // These names are the customers' own words, so what comes next is confirmed on a card.
  ctx.state.readOthers = true;
  const listed = matches.slice(0, 5).map(({ id, name, provider, group, updatedAt }) => {
    const where = `${messagingProviderName(provider)}${group ? ", group" : ""}`;
    return `${id}: ${sanitizeMessagingLabel(name).slice(0, 40)} (${where}, last wrote ${updatedAt})`;
  });
  return {
    error: `Several customers have that name. Ask the owner which one, then give its id as customer. ${listed.join("; ")}`,
  };
}

/** What changes for one customer, and whether the owner should confirm it. */
export async function prepareShopCustomer(
  ctx: RunContext,
  given: Record<string, unknown>,
): Promise<
  { error: string } | { args: PreparedShopCustomer; summary: FleetCardSummary; held: boolean }
> {
  if (ctx.source.messagingChannelRun || !ctx.source.ownerStartedRun)
    return { error: "Only the shop's owner can change this, from their own chat." };
  const input = shopCustomerArgs.safeParse(given);
  if (!input.success) return { error: z.prettifyError(input.error) };
  const { order, customer, bot_answers: botAnswers, about } = input.data;
  const chat = await findCustomer(ctx, customer);
  if ("error" in chat) return chat;
  const note = about === undefined ? undefined : redactSecrets(about, ctx.secrets);
  const [care, words] = await Promise.all([chatCare(ctx, chat.channelId), ownerWords(ctx)]);
  const known = [chat.about ?? "", ...taught(care), ...words];
  const yes = (value: boolean) => (value ? "Yes" : "No");
  return {
    args: {
      chatId: chat.id,
      name: chat.name,
      ...(order && { order }),
      ...(botAnswers !== undefined && { botAnswers }),
      ...(note !== undefined && { about: note }),
    },
    summary: {
      title: "Change how your bot treats this customer?",
      lines: [
        `Customer: ${chat.name} (${messagingProviderName(chat.provider)})`,
        ...(order
          ? [
              `Order: ${order.code} · ${order.state === "paid" ? "Đã nhận tiền" : order.state === "waiting" ? "Chờ chuyển khoản" : "Đã huỷ"}`,
            ]
          : []),
        ...(botAnswers === undefined ? [] : [`The bot answers: ${yes(botAnswers)}`]),
        ...(note === undefined ? [] : [`About this customer: ${note || "-"}`]),
      ],
    },
    // Making the bot stop is always safe; anything else may be somebody else's idea.
    held:
      Boolean(order) ||
      ((botAnswers === true || Boolean(note)) && ctx.state.readOthers === true) ||
      (Boolean(note) && notOwnersWords(ctx, note!, known)),
  };
}

export async function applyShopCustomer(ctx: RunContext, change: PreparedShopCustomer) {
  const { prisma, jobs } = ctx.deps;
  const actor = { spaceId: ctx.run.spaceId, userId: ctx.run.userId } as Actor;
  await prisma.$transaction(async (tx) => {
    if (change.order) await setOrderState(tx, actor, { chatId: change.chatId, ...change.order });
    if (change.about !== undefined) await setAboutCustomer(tx, actor, change.chatId, change.about);
    if (change.botAnswers === undefined) return;
    if (await handCustomerChat(tx, actor, change.chatId, !change.botAnswers))
      await jobs.enqueueIn(tx, teamChatAmbientJob(change.chatId, new Date()));
  });
}

/** What the shop already gives customers on that chat's channel. */
async function chatCare(ctx: RunContext, id: string) {
  const actor = { spaceId: ctx.run.spaceId, userId: ctx.run.userId } as Actor;
  const channels = await listCustomerChannels(ctx.deps.prisma, actor);
  return channels.find((channel) => channel.id === id)?.care ?? DEFAULT_CUSTOMER_CARE;
}

/** What the owner already lets every customer there hear. */
const taught = ({ guide, answers }: CustomerCare) => [
  guide,
  ...answers.map(({ answer }) => answer),
];

export const PreparedCustomerMessage = z.object({
  chatId: z.string(),
  name: z.string(),
  text: z.string(),
  artifactIds: z.array(z.string()),
  transferVnd: OrderAmount.optional(),
  scheduled: z.literal(true).optional(),
});

/** Whom a message goes to and what it carries, from files the owner has in hand and no others. */
export async function prepareCustomerMessage(
  ctx: RunContext,
  given: Record<string, unknown>,
): Promise<
  | { error: string }
  | {
      args: z.infer<typeof PreparedCustomerMessage>;
      summary: FleetCardSummary;
      held: boolean;
    }
> {
  if (ctx.source.messagingChannelRun || !ctx.source.ownerStartedRun)
    return { error: "Only the shop's owner can have this sent, from their own chat." };
  const input = messageCustomerArgs.safeParse(given);
  if (!input.success) return { error: z.prettifyError(input.error) };
  const wanted = input.data.files ?? [];
  const text = redactSecrets(input.data.text ?? "", ctx.secrets);
  const transferVnd = input.data.transfer_vnd;
  if (transferVnd && (wanted.length || text || ctx.run.trigger === "routine"))
    return { error: "Send the QR separately from your own chat." };
  if (!transferVnd && !text && wanted.length === 0) return { error: "Give text or files." };
  const routine = ctx.run.trigger === "routine";
  if (routine && (ctx.source.nonOwnerMessagingRun || ctx.source.customerRun || ctx.thread.groupId))
    return { error: "Group posts are only available on the owner's own timer." };
  const post = routine && !wanted.length ? await scheduledGroup(ctx.deps.prisma, ctx.run) : null;
  const recipient = input.data.customer;
  if (post && recipient === post.chatId) {
    const data = ctx.state.groupReportData;
    const allowed = post.report
      ? Boolean(
          data &&
            !unlistedFigures(text, [post.prompt, data, ...(data.match(/\d{3,}/g) ?? [])]).length,
        ) &&
        !unlistedContacts(text, [post.prompt]).length &&
        !repeatsOthers(text, [post.prompt], ctx.state.outsideText)
      : text === post.prompt;
    return {
      args: {
        chatId: post.chatId,
        name: post.name,
        text,
        artifactIds: [],
        ...(allowed && { scheduled: true as const }),
      },
      summary: { title: "Send this to your group?", lines: [post.name, text] },
      held: !allowed,
    };
  }
  const chat = await findCustomer(ctx, recipient);
  if ("error" in chat) return chat;
  if (transferVnd) {
    if (chat.group) return { error: "Only in a private customer chat." };
    const own = await ownerTurn(ctx);
    const amount = `${transferVnd} đ`;
    const said = own.some(
      (text) =>
        !notOwnersWords(ctx, amount, [text]) ||
        new RegExp(`(?<![\\d.,])${transferVnd}(?![\\d.,]|\\s*(?:k|tr|nghìn|ngàn|%))`, "iu").test(
          text,
        ),
    );
    if (!said)
      return { error: "Ask the owner to state the exact amount in VND in their own message." };
    return {
      args: { chatId: chat.id, name: chat.name, text: "", artifactIds: [], transferVnd },
      summary: {
        title: "Send this to your customer?",
        lines: [`Customer: ${chat.name}`, `Transfer amount: ${amount}`],
      },
      held: true,
    };
  }
  const care = await chatCare(ctx, chat.channelId);
  const found = wanted.length
    ? [
        ...(await filesHere(ctx)),
        ...care.files.map(({ artifactId, name }) => ({ id: artifactId, name })),
      ]
    : [];
  const files = wanted.map((ref) =>
    found.find(({ id, name }) => id === ref || plainName(name) === plainName(ref)),
  );
  const absent = wanted.filter((_, index) => !files[index]);
  if (absent.length)
    return { error: `Not in this chat: ${absent.join(", ")}. Ask the owner to send it here.` };
  const own = [chat.about ?? "", ...taught(care), ...(await ownerWords(ctx))];
  return {
    args: {
      chatId: chat.id,
      name: chat.name,
      text,
      artifactIds: files.map((file) => file!.id),
    },
    summary: {
      title: "Send this to your customer?",
      lines: [
        `Customer: ${chat.name} (${messagingProviderName(chat.provider)})`,
        ...(files.length ? [`Files: ${files.map((file) => file!.name).join(", ")}`] : []),
        ...(text ? [`Message: ${text}`] : []),
      ],
    },
    held:
      routine ||
      ctx.state.readOthers === true ||
      notOwnersWords(ctx, text, own) ||
      // The owner named it, had it made here, or already lets customers have it.
      files.some(
        (file) =>
          !file!.name.startsWith("generated-") &&
          !care.files.some(({ artifactId }) => artifactId === file!.id) &&
          !own.some((words) => plainName(words).includes(plainName(file!.name))),
      ),
  };
}
