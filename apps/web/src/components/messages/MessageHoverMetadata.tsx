import { cn } from "@rakazo/ui-web";
import type { ReactNode } from "react";

/** A mouse reveals the rail beside the bubble, on hover or keyboard focus. */
const MOUSE =
  "[@media(hover:hover)_and_(pointer:fine)]:group-hover/message:pointer-events-auto [@media(hover:hover)_and_(pointer:fine)]:group-hover/message:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:focus-within:pointer-events-auto [@media(hover:hover)_and_(pointer:fine)]:focus-within:opacity-100";
/**
 * Elsewhere a tap on the message focuses its row, which shows the rail until focus moves on. A tap
 * on a link, field or button inside the message focuses that instead and leaves the rail away.
 */
const TAP =
  "[@media_not_((hover:hover)_and_(pointer:fine))]:group-focus/message:pointer-events-auto [@media_not_((hover:hover)_and_(pointer:fine))]:group-focus/message:opacity-100 [@media_not_((hover:hover)_and_(pointer:fine))]:focus-within:pointer-events-auto [@media_not_((hover:hover)_and_(pointer:fine))]:focus-within:opacity-100";
/** Without hover the rail floats above the bubble: nothing moves, and the message stays readable. */
const FLOATING =
  "[@media(hover:none)]:top-auto [@media(hover:none)]:bottom-full [@media(hover:none)]:translate-y-2 [@media(hover:none)]:rounded-full [@media(hover:none)]:bg-popover [@media(hover:none)]:shadow-md [@media(hover:none)]:ring-1 [@media(hover:none)]:ring-border";

export function MessageHoverMetadata({
  side,
  pinned = false,
  speaking = false,
  children,
}: {
  side: "start" | "end";
  /** Keeps the rail while its menu or picker is open. */
  pinned?: boolean;
  /** Keeps it beside the bubble while the message is read aloud; floating, it would cover the chat. */
  speaking?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      data-testid="message-hover-rail"
      className={cn(
        "pointer-events-none absolute top-[max(50%,calc(100%_-_1.3125rem))] z-10 flex -translate-y-1/2 items-center opacity-0 transition-opacity",
        MOUSE,
        TAP,
        FLOATING,
        side === "end"
          ? "start-full ms-1 [@media(hover:none)]:start-2 [@media(hover:none)]:ms-0"
          : "end-full me-1 [@media(hover:none)]:end-2 [@media(hover:none)]:me-0",
        pinned && "pointer-events-auto opacity-100",
        speaking && "[@media(hover:hover)]:pointer-events-auto [@media(hover:hover)]:opacity-100",
      )}
    >
      {children}
    </div>
  );
}
