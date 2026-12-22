import type { Actor } from "@rakazo/contracts";
import { MessageBlock, PageTitleSchema } from "@rakazo/contracts";
import {
  ClientError,
  pageLinksAsTitles,
  replyPageBlocks,
  visibleTranscriptBlock,
} from "@rakazo/core";
import { visibleTextFromMarkdown } from "@rakazo/core/message-quote";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import { readMessageBlocks, signalPageUsers } from "@rakazo/db";
import { bestEffort, redactSensitiveText } from "@rakazo/logging";
import { checkPageSource } from "@rakazo/page-kit/validate";
import { canReadThreadBlocks, withoutPeerRunMessages } from "../threads/thread-message-pages.js";
import { replyPageChart } from "./reply-page-chart.js";

// Keep message content inside a string literal even when the viewer is inlined in HTML.
function literal(value: unknown) {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

function replyPageSource(blocks: ReturnType<typeof replyPageBlocks>) {
  const chart = blocks.find((block) => block.kind === "chart");
  const firstLine = blocks
    .find((block) => block.kind === "text")
    ?.text.trim()
    .split("\n", 1)[0];
  const label = typeof chart?.spec.title === "string" ? chart.spec.title : firstLine;
  const title =
    PageTitleSchema.safeParse(
      Array.from(redactSensitiveText(label ?? ""))
        .slice(0, 80)
        .join(""),
    ).data ?? "Reply";
  const body = blocks
    .map((block) => {
      if (block.kind === "text")
        return `<div style={{whiteSpace:"pre-wrap"}}><Text>{${literal(block.text)}}</Text></div>`;
      const plot = JSON.stringify(replyPageChart(block));
      return `<Plot {...JSON.parse(${literal(plot)})} />`;
    })
    .join("\n");
  return {
    title,
    source: `export default function ReplyPage() {
    return <main className="rk-page">
      ${body}
    </main>
  }`,
  };
}

export async function createReplyPage(
  deps: { prisma: PrismaClient; events: ThreadEvents },
  actor: Pick<Actor, "spaceId" | "userId">,
  threadId: string,
  messageId: string,
) {
  const { prisma } = deps;
  const row = await prisma.message.findFirst({
    where: { threadId, id: messageId, role: "bot" },
    select: { id: true, runId: true, role: true, blocks: true },
  });
  if (
    !row ||
    !canReadThreadBlocks(row.blocks, actor.userId) ||
    !(await withoutPeerRunMessages(prisma, [row])).length
  )
    throw new ClientError("NOT_FOUND", "Reply not found.");
  const stored = readMessageBlocks(row);
  const parsed = MessageBlock.array().safeParse(stored.blocks);
  const blocks =
    stored.intact && parsed.success
      ? replyPageBlocks({
          ...row,
          blocks: parsed.data
            .map(visibleTranscriptBlock)
            .map((block) =>
              block.kind === "text"
                ? {
                    ...block,
                    text: redactSensitiveText(
                      visibleTextFromMarkdown(pageLinksAsTitles(block.text), true),
                    ),
                  }
                : block,
            ),
        })
      : [];
  if (!blocks.length)
    throw new ClientError("BAD_REQUEST", "This reply has no text or charts to share.");
  const { title, source } = replyPageSource(blocks);
  const check = checkPageSource(source);
  if (!check.ok) throw new ClientError("BAD_REQUEST", "This reply cannot fit on a page.");
  // Standalone copy owned by the reader. No continuing access to the thread or its bot.
  const page = await prisma.page.create({
    data: {
      spaceId: actor.spaceId,
      userId: actor.userId,
      title,
      visibility: "private",
      versions: {
        create: { version: 1, title, source, code: check.code, abilities: check.abilities },
      },
    },
    select: { id: true },
  });
  await bestEffort("signal reply page", signalPageUsers(deps.events, [actor.userId]));
  return { pageId: page.id };
}
