import type { AgentRunModel, AgentRunRequest, AgentRuntime } from "@rakazo/adapter-kit";
import { nextMessages } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { recordUsage } from "@rakazo/db";
import { CHAT_SUGGESTION_INSTRUCTIONS, chatSuggestionPrompt } from "./chat-suggestions.prompt.js";

const PLAIN_MESSAGE = /^[\p{L}\p{M}\p{N} ,'’‘“”"«»!?？！？؟…:()、，；؛،\-–—]+[.。।]?$/u;
const SCHEME = /\b(?:https?|mailto|javascript|data|file|tel|ftp|www)\s*:/iu;

export function parseChatSuggestions(text: string): string[] {
  if (text.length > 400) return [];
  try {
    const result = nextMessages.safeParse(JSON.parse(text));
    if (!result.success || result.data.length < 2) return [];
    const words = result.data.map((item) => item.trim());
    if (
      new Set(words.map((word) => word.normalize("NFKC").toLowerCase())).size !== words.length ||
      words.some((word) => !PLAIN_MESSAGE.test(word) || SCHEME.test(word) || !/\p{L}/u.test(word))
    )
      return [];
    return words;
  } catch (error) {
    if (error instanceof SyntaxError) return [];
    throw error;
  }
}

export async function generateChatSuggestions(
  deps: { prisma: PrismaClient; runtime: AgentRuntime },
  scope: { spaceId: string; userId: string; botId: string },
  messageId: string,
  exchange: { request: string; reply: string },
  model: AgentRunModel,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const id = `chat-suggestions:${messageId}`;
  const onUsage: NonNullable<AgentRunRequest["onUsage"]> = async (event) => {
    await recordUsage(deps.prisma, event, { ...scope, operationId: id, operationKind: "setup" });
  };
  for await (const event of deps.runtime.run(
    {
      botId: scope.botId,
      threadId: id,
      runId: id,
      instructions: CHAT_SUGGESTION_INSTRUCTIONS,
      prompt: chatSuggestionPrompt(exchange),
      history: [],
      tools: [],
      model,
      usageOperationKind: "setup",
      onUsage,
      allowSilentEmpty: true,
    },
    { ...scope, operationId: id, traceId: id, signal },
  )) {
    if (event.type === "usage" && !event.accounted) await onUsage(event);
    if (event.type === "done") {
      signal.throwIfAborted();
      return parseChatSuggestions(event.text ?? "");
    }
  }
  return [];
}
