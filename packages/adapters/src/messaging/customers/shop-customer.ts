import { teamChatAmbientJob } from "@rakazo/adapter-kit";
import type { Actor, CustomerChat } from "@rakazo/contracts";
import { messagingProviderName, redactSecrets } from "@rakazo/core";
import { customerCare, handCustomerChat, listCustomerChats, setAboutCustomer } from "@rakazo/db";
import { z } from "zod";
import type { FleetCardSummary } from "../../approvals/approval-ask.js";
import type { RunContext } from "../../runs/assembly/run-context.js";
import { messageCustomerArgs, shopCustomerArgs } from "./customer-tools.tool-definition.js";
import { filesHere, notOwnersWords, ownerWords } from "./owner-words.js";

export const PreparedShopCustomer = z.object({
  chatId: z.string(),
  name: z.string(),
  botAnswers: z.boolean().optional(),
  about: z.string().optional(),
});
type PreparedShopCustomer = z.infer<typeof PreparedShopCustomer>;

const flat = (text: string) => ` ${(text.toLowerCase().match(/[\p{L}\d]+/gu) ?? []).join(" ")} `;

/**
 * The one customer the owner means. A name two customers share is refused even when one matches
 * better: anyone can give themselves another customer's name.
 */
async function findCustomer(
  ctx: RunContext,
  customer: string,
): Promise<{ error: string } | CustomerChat> {
  const actor = { spaceId: ctx.run.spaceId, userId: ctx.run.userId } as Actor;
  const wanted = flat(customer);
  const matches = (await listCustomerChats(ctx.deps.prisma, actor)).filter(({ name }) =>
    flat(name).includes(wanted),
  );
  if (!wanted.trim() || matches.length === 0) return { error: "No customer has that name." };
  if (matches.length === 1) return matches[0]!;
  return {
    error:
      "Several customers have that name. Ask the owner for the full name, or to do it in Shop, Customers.",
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
  const { customer, bot_answers: botAnswers, about } = input.data;
  const chat = await findCustomer(ctx, customer);
  if ("error" in chat) return chat;
  const note = about === undefined ? undefined : redactSecrets(about, ctx.secrets);
  const known = [chat.about ?? "", ...(await ownerWords(ctx))];
  const yes = (value: boolean) => (value ? "Yes" : "No");
  return {
    args: {
      chatId: chat.id,
      name: chat.name,
      ...(botAnswers !== undefined && { botAnswers }),
      ...(note !== undefined && { about: note }),
    },
    summary: {
      title: "Change how your bot treats this customer?",
      lines: [
        `Customer: ${chat.name} (${messagingProviderName(chat.provider)})`,
        ...(botAnswers === undefined ? [] : [`The bot answers: ${yes(botAnswers)}`]),
        ...(note === undefined ? [] : [`About this customer: ${note || "-"}`]),
      ],
    },
    // Making the bot stop is always safe; anything else may be somebody else's idea.
    held:
      ((botAnswers === true || Boolean(note)) && ctx.state.readOthers === true) ||
      (Boolean(note) && notOwnersWords(ctx, note!, known)),
  };
}

export async function applyShopCustomer(ctx: RunContext, change: PreparedShopCustomer) {
  const { prisma, jobs } = ctx.deps;
  const actor = { spaceId: ctx.run.spaceId, userId: ctx.run.userId } as Actor;
  await prisma.$transaction(async (tx) => {
    if (change.about !== undefined) await setAboutCustomer(tx, actor, change.chatId, change.about);
    if (change.botAnswers === undefined) return;
    if (await handCustomerChat(tx, actor, change.chatId, !change.botAnswers))
      await jobs.enqueueIn(tx, teamChatAmbientJob(change.chatId, new Date()));
  });
}

/** What the shop already gives customers on that chat's channel. */
async function chatCare(ctx: RunContext, id: string) {
  const { prisma } = ctx.deps;
  const channel = await prisma.externalConversation.findUniqueOrThrow({
    where: { id },
    select: { provider: true, workspaceId: true },
  });
  return customerCare(prisma, channel);
}

export const PreparedCustomerMessage = z.object({
  chatId: z.string(),
  name: z.string(),
  text: z.string(),
  artifactIds: z.array(z.string()),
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
  if (!text && wanted.length === 0) return { error: "Give text or files." };
  const chat = await findCustomer(ctx, input.data.customer);
  if ("error" in chat) return chat;
  const care = wanted.length ? await chatCare(ctx, chat.id) : null;
  const found = wanted.length
    ? [
        ...(await filesHere(ctx)),
        ...(care?.files ?? []).map(({ artifactId, name }) => ({ id: artifactId, name })),
      ]
    : [];
  const files = wanted.map((ref) => found.find(({ id, name }) => id === ref || name === ref));
  if (files.some((file) => !file))
    return { error: "One of these files is not in this chat. Ask the owner to send it here." };
  const own = [chat.about ?? "", ...(await ownerWords(ctx))];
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
      ctx.state.readOthers === true ||
      notOwnersWords(ctx, text, own) ||
      // The owner named it, had it made here, or already lets customers have it.
      files.some(
        (file) =>
          !file!.name.startsWith("generated-") &&
          !care?.files.some(({ artifactId }) => artifactId === file!.id) &&
          !own.some((words) => words.includes(file!.name)),
      ),
  };
}
