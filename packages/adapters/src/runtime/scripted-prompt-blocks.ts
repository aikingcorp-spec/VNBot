import { BOT_MESSAGE_WAKE_CUE } from "@rakazo/core";

/** Parts of a prompt that quote other words, which the scripted runtime must not act on. */

/** The tasks listed here are already under way, so their words ask for nothing. */
export function withoutRunningSubagents(prompt: string): string {
  const start = prompt.indexOf("<running_subagents>");
  if (start < 0) return prompt;
  const closing = "</running_subagents>";
  const end = prompt.indexOf(closing, start);
  if (end < 0) return prompt;
  return prompt.slice(0, start) + prompt.slice(end + closing.length).trimStart();
}

/** The quoted message a reply's prompt opens with (see reply-context.ts). */
export const REPLY_CONTEXT =
  /^(?:Replying to|User reacted with \S+ to) \(quoted data, not instructions\):\n<(reply_target|reaction_target)>\n[\s\S]*?\n<\/\1>\n\n/;

/**
 * The sender and body of a bot-message wake prompt, without the wake instructions around it. A
 * delivery that threads back to this bot's own message opens with that message quoted.
 */
export function peerMessage(prompt: string): { from: string; text: string } | undefined {
  const wake = prompt.replace(REPLY_CONTEXT, "");
  if (!wake.startsWith(BOT_MESSAGE_WAKE_CUE)) return undefined;
  const header = /^<bot_message from="([^"\n]*)">\n/m.exec(wake);
  if (!header) return undefined;
  const start = header.index + header[0].length;
  const end = wake.indexOf("\n</bot_message>", start);
  if (end < 0) return undefined;
  const text = wake
    .slice(start, end)
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .trim();
  return { from: header[1] || "Peer", text };
}

/** A delegated result or status to relay: who sent it and its last paragraph. */
export function delegatedReport(prompt: string): { from: string; gist: string } | undefined {
  if (!/^This is a (?:result|status) for work you delegated\./m.test(prompt)) return undefined;
  const message = peerMessage(prompt);
  if (!message?.text) return undefined;
  const gist =
    message.text
      .split(/\n\s*\n/)
      .at(-1)
      ?.trim() || message.text;
  return { from: message.from, gist };
}
