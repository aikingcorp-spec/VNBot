import type { ThreadMessage } from "@rakazo/contracts";

/** The first reply row shown after the last of the messages in `before`; older history never counts. */
export function firstReplyRow(
  element: HTMLElement,
  messages: ThreadMessage[],
  before: ReadonlySet<string> | null,
): HTMLElement | null {
  if (!before) return null;
  const start = messages.findLastIndex((message) => before.has(message.id)) + 1;
  for (const message of messages.slice(start)) {
    if (message.role === "user") continue;
    const row = element.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(message.id)}"]`);
    if (row) return row;
  }
  return null;
}

export function isHeld(element: HTMLElement, heldAt: number | null): boolean {
  return heldAt !== null && Math.abs(element.scrollTop - heldAt) < 1;
}
