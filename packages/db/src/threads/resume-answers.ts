import { isConversationalRun } from "@rakazo/core";

/**
 * A conversational run's request and earlier answers stay in thread history, so its resumed
 * attempt gets just the answer. A background run's prompt never reaches the thread, so it keeps
 * its instructions and every earlier answer; otherwise the resumed attempt forgets them.
 */
export function resumePrompt(
  run: { trigger: string; prompt: string },
  question: string,
  answer: string,
): string {
  if (isConversationalRun(run.trigger)) return answer;
  return [run.prompt.trim(), `${question.trim()}\nAnswer: ${answer}`].filter(Boolean).join("\n\n");
}
