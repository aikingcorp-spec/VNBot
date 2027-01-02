import type { LivePlatform, LiveStep } from "../computers/screens/live-drive.js";
import { liveStep } from "../computers/screens/live-drive.js";
import { macStep } from "./live-commands.js";

/** One line a model wrote: something to run, or something about the request itself. */
type LiveDriveLine =
  | { step: LiveStep }
  /** A command that cannot run as written. */
  | { invalid: string }
  | { kind: "look" }
  | { kind: "say" | "ask"; text: string }
  | { kind: "done" };

const KEYS: Record<string, string> = {
  control: "ctrl",
  cmd: "win",
  meta: "win",
  windows: "win",
  super: "win",
  option: "alt",
  return: "enter",
  esc: "escape",
  del: "delete",
  spacebar: "space",
  arrowup: "up",
  arrowdown: "down",
  arrowleft: "left",
  arrowright: "right",
  pgup: "pageup",
  pgdn: "pagedown",
};

function quoted(rest: string): string | undefined {
  const text = rest.trim();
  if (!text.startsWith('"')) return text || undefined;
  try {
    return JSON.parse(text.slice(0, text.lastIndexOf('"') + 1)) as string;
  } catch {
    return text.replace(/^"|"$/g, "") || undefined;
  }
}

/** Reads one line; anything that is no command is left out instead of guessed at. */
export function liveDriveLine(
  line: string,
  platform: LivePlatform = "win32",
): LiveDriveLine | undefined {
  const match = line
    .trim()
    .replace(/^(?:[-*]|\d+[.)])\s+/, "")
    .match(/^([a-z]+)\b[:\s]*(.*)$/i);
  const word = match?.[1];
  const rest = match?.[2] ?? "";
  if (!word) return;
  // Prose can begin with a command word; a command is followed by a number, a quote or a key.
  if (/^(?:click|double|right|drag|scroll)$/i.test(word) && !/^[-\d]/.test(rest) && rest) return;
  const numbers = (rest.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const [x, y, toX, toY] = numbers;
  const step = (value: unknown): LiveDriveLine | undefined => {
    const parsed = liveStep.safeParse(value);
    return parsed.success
      ? { step: platform === "darwin" ? macStep(parsed.data) : parsed.data }
      : { invalid: line.trim().slice(0, 120) };
  };
  switch (word.toLowerCase()) {
    case "click":
      return step({ kind: "click", x, y });
    case "double":
      return step({ kind: "click", x, y, count: 2 });
    case "right":
      return step({ kind: "click", x, y, button: "right" });
    case "press": {
      const name = quoted(rest);
      return rest.trim().startsWith('"')
        ? step({ kind: "clickName", name })
        : key(rest, step, platform);
    }
    case "drag":
      return step({ kind: "drag", x, y, toX, toY });
    case "scroll":
      return step({
        kind: "scroll",
        notches: Math.max(-60, Math.min(60, Math.round(x ?? 5))),
        ...(y !== undefined && toX !== undefined ? { x: y, y: toX } : {}),
      });
    case "key":
      return key(rest, step, platform);
    case "type":
      return step({ kind: "type", text: quoted(rest) });
    case "open":
      return step({ kind: "open", app: quoted(rest) });
    case "url":
      return step({ kind: "url", url: quoted(rest) });
    case "wait":
      return step({ kind: "wait", ms: Math.min(3_000, x ?? 500) });
    case "look":
    case "done":
      return { kind: word.toLowerCase() as "look" | "done" };
    case "say":
    case "ask": {
      const text = quoted(rest);
      return text ? { kind: word.toLowerCase() as "say" | "ask", text } : undefined;
    }
  }
}

function key(
  rest: string,
  step: (value: unknown) => LiveDriveLine | undefined,
  platform: LivePlatform,
) {
  const keys = rest
    .trim()
    .replace(/^"|"$/g, "")
    .toLowerCase()
    .replace(/\s*\+\s*/g, "+")
    .split("+")
    .map((part) =>
      platform === "darwin" && ["cmd", "command", "meta"].includes(part)
        ? "cmd"
        : (KEYS[part] ?? part),
    )
    .join("+");
  return step({ kind: "press", keys });
}

/** A text still being written; an escape at its end is left for the next piece. */
const WRITING = /^\s*type "((?:[^"\\\n]|\\.)*)/;
/** A long text is typed in pieces of at least this many characters while it is written. */
const PIECE = 24;

/**
 * Cuts a model's streamed text into complete lines as they arrive. A long text to type comes in
 * pieces that end between two words; `more` says that the same text goes on.
 */
export async function* streamedLines(
  text: AsyncIterable<string>,
): AsyncGenerator<{ text: string; more: boolean }> {
  let pending = "";
  for await (const piece of text) {
    pending += piece;
    for (let end = pending.indexOf("\n"); end >= 0; end = pending.indexOf("\n")) {
      yield { text: pending.slice(0, end), more: false };
      pending = pending.slice(end + 1);
    }
    const written = pending.match(WRITING);
    const cut =
      written && pending.length === written[0].length ? written[1]!.lastIndexOf(" ") + 1 : 0;
    if (written && cut >= PIECE) {
      yield { text: `type "${written[1]!.slice(0, cut)}"`, more: true };
      pending = `type "${written[1]!.slice(cut)}`;
    }
  }
  if (pending.trim()) yield { text: pending, more: false };
}
