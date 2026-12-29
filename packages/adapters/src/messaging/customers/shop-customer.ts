import { teamChatAmbientJob } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import { messagingProviderName, redactSecrets } from "@rakazo/core";
import { handCustomerChat, listCustomerChats, setAboutCustomer } from "@rakazo/db";
import { z } from "zod";
import type { FleetCardSummary } from "../../approvals/approval-ask.js";
import type { RunContext } from "../../runs/assembly/run-context.js";
import { shopCustomerArgs } from "./customer-tools.tool-definition.js";
import { notOwnersWords, ownerWords } from "./owner-words.js";

export const PreparedShopCustomer = z.object({
  chatId: z.string(),
  name: z.string(),
  botAnswers: z.boolean().optional(),
  about: z.string().optional(),
});
type PreparedShopCustomer = z.infer<typeof PreparedShopCustomer>;

const flat = (text: string) => ` ${(text.toLowerCase().match(/[\p{L}\d]+/gu) ?? []).join(" ")} `;

/**
 * Finds the one customer the owner means and what changes for them. A name two customers share is
 * refused even when one matches better: anyone can give themselves another customer's name.
 */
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
  const { prisma } = ctx.deps;
  const actor = { spaceId: ctx.run.spaceId, userId: ctx.run.userId } as Actor;
  const wanted = flat(customer);
  const matches = (await listCustomerChats(prisma, actor)).filter(({ name }) =>
    flat(name).includes(wanted),
  );
  if (!wanted.trim() || matches.length === 0) return { error: "No customer has that name." };
  const [chat] = matches;
  if (!chat || matches.length > 1)
    return {
      error:
        "Several customers have that name. Ask the owner for the full name, or to do it in Shop, Customers.",
    };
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
