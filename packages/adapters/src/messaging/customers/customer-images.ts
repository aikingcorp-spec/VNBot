import { customerActionJob } from "@rakazo/adapter-kit";
import { redactSecrets } from "@rakazo/core";
import { createCustomerAction, customerCare, shopDayStart, storedMessageBlocks } from "@rakazo/db";
import type { RunContext } from "../../runs/assembly/run-context.js";
import type { ToolCall } from "../../runs/tools/run-tool-gate.js";
import { callMediaTool } from "../../runs/tools/run-tools-files.js";
import { lockChannelAllowance, PENDING_PER_CHAT } from "./customer-day.js";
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
  const names = (wanted.shop_photos ?? []).map((name) => name.toLowerCase());
  const listed = care.files.filter(({ name }) => names.includes(name.toLowerCase()));
  if (listed.length < names.length) return { error: "The shop has no such photo for customers." };
  const photos = wanted.use_their_photos ? await customerPhotos(ctx) : [];
  if (wanted.use_their_photos && photos.length === 0)
    return { error: "The customer sent no photo here. Ask them for one." };
  const ask = care.images === "ask";
  // Taken before the picture is paid for, so customers asking at once cannot pass the limit.
  const taken = await prisma.$transaction(async (tx) => {
    await lockChannelAllowance(tx, chat);
    const today = { kind: "image", createdAt: { gte: shopDayStart() } };
    const { provider, workspaceId, ...owner } = chat;
    const [forThem, forAll, waiting] = await Promise.all([
      tx.customerAction.count({ where: { ...today, externalConversationId: chat.id } }),
      tx.customerAction.count({
        where: { ...today, externalConversation: { provider, workspaceId } },
      }),
      tx.customerAction.count({
        where: { externalConversationId: chat.id, status: { in: ["pending", "making"] } },
      }),
    ]);
    if (forThem >= care.imagesPerCustomer || forAll >= care.imagesADay) return null;
    if (ask && waiting >= PENDING_PER_CHAT) return null;
    return createCustomerAction(tx, owner, {
      runId: ctx.runId,
      kind: "image",
      status: "making",
      summary: redactSecrets(wanted.prompt.slice(0, 600), ctx.secrets),
    });
  });
  if (!taken) return { error: "No more pictures today. Offer to make one tomorrow." };
  const result = await callMediaTool(
    ctx,
    { ...call, name: "generate_image", args: { prompt: wanted.prompt } },
    false,
    [...photos, ...listed.map(({ artifactId }) => artifactId)],
  );
  const artifactId = result && "artifactId" in result ? result.artifactId : undefined;
  if (!artifactId) {
    await prisma.customerAction.delete({ where: { id: taken.id } });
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
  await prisma.$transaction(async (tx) => {
    await tx.customerAction.update({
      where: { id: taken.id },
      data: {
        artifactId,
        status: ask ? "pending" : "sent",
        ...(!ask && message && { messageId: message.id }),
      },
    });
    if (ask) await ctx.deps.jobs.enqueueIn(tx, customerActionJob(taken.id));
  });
  return { ask };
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
