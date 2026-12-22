import type { ReactNode } from "react";

export function MessageHoverMetadata({
  side,
  pinned = false,
  children,
}: {
  side: "start" | "end";
  pinned?: boolean;
  children: ReactNode;
}) {
  // A mouse reveals the rail beside the bubble. Touch has no hover, so tapping the message focuses
  // its row and the rail floats over what follows: nothing in the chat moves.
  const reveal = pinned
    ? "pointer-events-auto opacity-100"
    : "pointer-events-none opacity-0 [@media_not_((hover:hover)_and_(pointer:fine))]:group-focus-within/message:pointer-events-auto [@media_not_((hover:hover)_and_(pointer:fine))]:group-focus-within/message:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:group-hover/message:pointer-events-auto [@media(hover:hover)_and_(pointer:fine)]:group-hover/message:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:focus-within:pointer-events-auto [@media(hover:hover)_and_(pointer:fine)]:focus-within:opacity-100";

  return (
    <div
      data-testid="message-hover-rail"
      className={`absolute top-1/2 z-10 flex -translate-y-1/2 items-center transition-opacity ${reveal} ${
        side === "end" ? "start-full ms-1" : "end-full me-1"
      } [@media(hover:none)]:top-full [@media(hover:none)]:-translate-y-2 [@media(hover:none)]:rounded-full [@media(hover:none)]:bg-popover [@media(hover:none)]:shadow-md [@media(hover:none)]:ring-1 [@media(hover:none)]:ring-border ${
        side === "end"
          ? "[@media(hover:none)]:start-2 [@media(hover:none)]:ms-0"
          : "[@media(hover:none)]:end-2 [@media(hover:none)]:me-0"
      }`}
    >
      {children}
    </div>
  );
}
