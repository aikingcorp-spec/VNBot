import type { MessageBlock, ThreadMessage } from "@rakazo/contracts";
import { isOwnMessage } from "@rakazo/core";

type Framed = Pick<ThreadMessage, "blocks" | "role" | "author">;

const has = ({ blocks }: Pick<Framed, "blocks">, ...kinds: MessageBlock["kind"][]) =>
  blocks.some((block) => kinds.includes(block.kind));

/** A handoff's line already names both bots, so it takes no sender label. */
export const isHandoff = (message: Pick<Framed, "blocks">) => has(message, "handoff");

/** The width and place of a message's row, leaving room for the actions beside it. */
export function messageFrame(message: Framed, hasPages: boolean, meId?: string): string {
  if (message.blocks.length > 0 && message.blocks.every((block) => block.kind === "routine_event"))
    return "relative mx-auto w-full min-w-0 max-w-[min(88%,max(14rem,calc(100%_-_16rem)),39rem)] [@media(hover:none)]:max-w-[min(88%,39rem)]";
  // Centered where it fits.
  if (isHandoff(message))
    return "relative ms-auto me-[max(8rem,calc((100%_-_39rem)/2))] w-full min-w-0 max-w-[39rem] [@media(hover:none)]:me-auto";
  if (has(message, "ask", "tool_question"))
    return "relative w-full min-w-0 max-w-[min(calc(100%_-_8rem),36rem)] [@media(hover:none)]:max-w-xl";
  if (has(message, "mcp_approval"))
    return "relative w-full min-w-0 max-w-[min(calc(100%_-_8rem),440px)] [@media(hover:none)]:max-w-[440px]";
  // Product cards scroll across the transcript, wider than a bubble.
  if (has(message, "products"))
    return "relative w-full min-w-0 max-w-[calc(100%_-_8rem)] [@media(hover:none)]:max-w-none";
  const width =
    hasPages || has(message, "app_connect", "page", "computer", "phone_call", "routine_event")
      ? "w-full"
      : "w-fit";
  const limit = isOwnMessage(message, meId)
    ? "max-w-[min(84%,calc(100%_-_8rem),39rem)] [@media(hover:none)]:max-w-[min(84%,39rem)]"
    : "max-w-[min(88%,calc(100%_-_8rem),39rem)] [@media(hover:none)]:max-w-[min(88%,39rem)]";
  return `relative ${width} min-w-0 ${limit}`;
}
