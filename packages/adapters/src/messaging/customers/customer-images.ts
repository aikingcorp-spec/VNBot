import { customerActionJob } from "@rakazo/adapter-kit";
import { redactSecrets } from "@rakazo/core";
import {
  createCustomerAction,
  customerCare,
  lockCustomerChannel,
  shopDayStart,
  storedMessageBlocks,
} from "@rakazo/db";
import type { RunContext } from "../../runs/assembly/run-context.js";
import type { ToolCall } from "../../runs/tools/run-tool-gate.js";
import { callMediaTool } from "../../runs/tools/run-tools-files.js";
import { tooManyWaiting } from "./customer-day.js";
import type { makeCustomerImageArgs } from "./customer-tools.tool-definition.js";

const CUSTOMER_PHOTOS = 2;

type Chat = {
  id: string;
  provider: string;
  workspaceId: string;
  spaceId: string;
  userId: string;
  botId: string;
};

/**
 * Makes a picture for the customer this run answers, from the shop's listed photos and the ones
 * they sent here, and nothing else the owner has. The bot names no file: the server picks them.
 * `ask`: it waits for the owner, else it goes out with the reply.
 */
export async function makeCustomerImage(
  ctx: RunContext,
  call: ToolCall,
  chat: Chat,
  wanted: ReturnType<(typeof makeCustomerImageArgs)["parse"]>,
): Promise<{ error: string } | { ask: boolean }> {
  const { prisma } = ctx.deps;
  const care = await customerCare(prisma, chat);
  if (care.images === "off") return { error: "The shop does not make pictures for customers." };
  const names = [...new Set((wanted.shop_photos ?? []).map((name) => name.toLowerCase()))];
  const listed = names.flatMap(
    (wantedName) => care.files.find(({ name }) => name.toLowerCase() === wantedName) ?? [],
  );
  if (listed.length < names.length) return { error: "The shop has no such photo for customers." };
  const photos = wanted.use_their_photos ? await customerPhotos(ctx) : [];
  if (wanted.use_their_photos && photos.length === 0)
    return { error: "The customer sent no photo here. Ask them for one." };
  const ask = care.images === "ask";
  // Taken before the picture is paid for, so customers asking at once cannot pass the limit.
  const taken = await prisma.$transaction(async (tx) => {
    await lockCustomerChannel(tx, chat);
    const today = { kind: "image", createdAt: { gte: shopDayStart() } };
    const { provider, workspaceId, ...owner } = chat;
    const [forThem, forAll] = await Promise.all([
      tx.customerAction.count({ where: { ...today, externalConversationId: chat.id } }),
      tx.customerAction.count({
        where: { ...today, externalConversation: { provider, workspaceId } },
      }),
    ]);
    if (forThem >= care.imagesPerCustomer || forAll >= care.imagesADay)
      return { error: "No more pictures today. Offer to make one tomorrow." };
    if (ask && (await tooManyWaiting(tx, chat.id)))
      return { error: "The shop already has several questions from this chat to answer first." };
    return createCustomerAction(tx, owner, {
      runId: ctx.runId,
      kind: "image",
      status: "making",
      summary: redactSecrets(wanted.prompt.slice(0, 600), ctx.secrets),
    });
  });
  if ("error" in taken) return taken;
  const giveBack = () => prisma.customerAction.deleteMany({ where: { id: taken.id } });
  const result = await callMediaTool(
    ctx,
    { ...call, name: "generate_image", args: { prompt: wanted.prompt } },
    false,
    [...photos, ...listed.map(({ artifactId }) => artifactId)],
  ).catch(async (error: unknown) => {
    await giveBack();
    throw error;
  });
  const artifactId = result && "artifactId" in result ? result.artifactId : undefined;
  if (!artifactId) {
    await giveBack();
    return {
      error: "The picture could not be made. Do not try again; use ask_shop if they need it.",
    };
  }
  const carried = await prisma.message.findMany({
    where: { runId: ctx.runId, role: "bot" },
    orderBy: { seq: "desc" },
    take: 5,
    select: { id: true, blocks: true },
  });
  const message = carried.find((row) =>
    storedMessageBlocks(row).some(
      (block) => block.kind === "image" && block.artifactId === artifactId,
    ),
  );
  return prisma.$transaction(async (tx) => {
    await lockCustomerChannel(tx, chat);
    // The same call run again after a restart gets the same picture: it is asked about once.
    const before = await tx.customerAction.findFirst({
      where: { runId: ctx.runId, externalConversationId: chat.id, kind: "image", artifactId },
      select: { status: true },
    });
    if (before) {
      await tx.customerAction.delete({ where: { id: taken.id } });
      return { ask: before.status === "pending" };
    }
    // Making it takes a while, and the owner may have changed their mind meanwhile.
    const [now, { channelPaused }] = await Promise.all([
      customerCare(tx, chat),
      tx.externalConversation.findUniqueOrThrow({
        where: { id: chat.id },
        select: { channelPaused: true },
      }),
    ]);
    const dropped = channelPaused || now.images === "off";
    const asks = now.images === "ask";
    await tx.customerAction.update({
      where: { id: taken.id },
      data: {
        artifactId,
        ...(dropped
          ? { status: "skipped", reason: "taken_over" }
          : { status: asks ? "pending" : "sent" }),
        ...(!dropped && !asks && message && { messageId: message.id }),
      },
    });
    if (dropped) return { error: "The shop answers this customer itself now. Stop here." };
    if (asks) await ctx.deps.jobs.enqueueIn(tx, customerActionJob(taken.id));
    return { ask: asks };
  });
}

/** The newest photos this customer sent in this chat. */
async function customerPhotos(ctx: RunContext): Promise<string[]> {
  const recent = await ctx.deps.prisma.message.findMany({
    where: { threadId: ctx.source.conversationThreadId ?? ctx.thread.id, role: "user" },
    orderBy: { seq: "desc" },
    take: 30,
    select: { id: true, blocks: true },
  });
  return recent
    .flatMap((row) =>
      storedMessageBlocks(row).flatMap((block) =>
        block.kind === "image" ? [block.artifactId] : [],
      ),
    )
    .slice(0, CUSTOMER_PHOTOS);
}
