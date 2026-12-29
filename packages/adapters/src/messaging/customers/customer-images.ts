import { ATTACHMENT_IMAGE_MIME_TYPES } from "@rakazo/contracts";
import { createCustomerAction, customerCare, shopDayStart, storedMessageBlocks } from "@rakazo/db";
import type { RunContext } from "../../runs/assembly/run-context.js";
import type { ToolCall } from "../../runs/tools/run-tool-gate.js";
import { callMediaTool } from "../../runs/tools/run-tools-files.js";
import type { makeCustomerImageArgs } from "./customer-tools.tool-definition.js";

/** Each picture costs the owner, and a customer can ask for as many as they like. */
const IMAGES_PER_CUSTOMER_A_DAY = 3;
const CUSTOMER_PHOTOS = 2;

export const isImage = (mimeType: string) =>
  (ATTACHMENT_IMAGE_MIME_TYPES as readonly string[]).includes(mimeType);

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
 * Returns the picture's file, and the message that carries it to the customer.
 */
export async function makeCustomerImage(
  ctx: RunContext,
  call: ToolCall,
  chat: Chat,
  wanted: ReturnType<(typeof makeCustomerImageArgs)["parse"]>,
): Promise<{ error: string } | { artifactId: string; messageId?: string; ask: boolean }> {
  const { prisma } = ctx.deps;
  const care = await customerCare(prisma, chat);
  if (care.images === "off") return { error: "The shop does not make pictures for customers." };
  const today = { kind: "image", createdAt: { gte: shopDayStart() } };
  const [forThem, forAll] = await Promise.all([
    prisma.customerAction.count({ where: { ...today, externalConversationId: chat.id } }),
    prisma.customerAction.count({
      where: {
        ...today,
        externalConversation: { provider: chat.provider, workspaceId: chat.workspaceId },
      },
    }),
  ]);
  if (forThem >= IMAGES_PER_CUSTOMER_A_DAY || forAll >= care.imagesADay)
    return { error: "No more pictures today. Offer to make one tomorrow." };
  const names = (wanted.shop_photos ?? []).map((name) => name.toLowerCase());
  const listed = care.files.filter(({ name }) => names.includes(name.toLowerCase()));
  if (listed.length < names.length) return { error: "The shop has no such photo for customers." };
  const photos = wanted.use_their_photos ? await customerPhotos(ctx) : [];
  if (wanted.use_their_photos && photos.length === 0)
    return { error: "The customer sent no photo here. Ask them for one." };
  const result = await callMediaTool(
    ctx,
    { ...call, name: "generate_image", args: { prompt: wanted.prompt } },
    false,
    [...photos, ...listed.map(({ artifactId }) => artifactId)],
  );
  const artifactId = result && "artifactId" in result ? result.artifactId : undefined;
  if (!artifactId)
    return {
      error: "The picture could not be made. Do not try again; use ask_shop if they need it.",
    };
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
  const ask = care.images === "ask";
  if (!ask)
    await createCustomerAction(prisma, chat, {
      runId: ctx.runId,
      kind: "image",
      status: "sent",
      summary: wanted.prompt.slice(0, 600),
      artifactId,
      ...(message && { messageId: message.id }),
    });
  return { artifactId, ask };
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
