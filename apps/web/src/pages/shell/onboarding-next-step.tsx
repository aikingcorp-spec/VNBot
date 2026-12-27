import { Trans, useLingui } from "@lingui/react/macro";
import type { OnboardingChecklistStepId, ThreadMessage, ThreadSnapshot } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { useEffect, useEffectEvent, useState } from "react";
import { offerComposerText } from "../../lib/composer/composer-draft";
import { placeReply } from "../settings/places/place-match";

type NextStep = "correct" | "routine" | "app" | "bot";
type History = { refusals: number; replyId?: string; tried: NextStep[] };
const emptyHistory: History = { refusals: 0, tried: [] };

function loopFinished(
  history: History,
  completed: ReadonlySet<OnboardingChecklistStepId>,
  requestCount: number,
) {
  const mastered = (["connect_app", "create_routine", "second_bot"] as const).filter((step) =>
    completed.has(step),
  );
  return (
    history.refusals >= 3 || history.tried.length >= 4 || mastered.length >= 2 || requestCount >= 6
  );
}

export function onboardingNextStep({
  messages,
  userId,
  history,
  completed,
  canAddBot,
  canSchedule = true,
  completedRunId,
  canConnectApp,
  running = false,
}: {
  messages: readonly ThreadMessage[];
  userId: string;
  history: History;
  completed: ReadonlySet<OnboardingChecklistStepId>;
  canAddBot: boolean;
  canSchedule?: boolean;
  completedRunId: string | undefined;
  canConnectApp: boolean;
  running?: boolean;
}): { replyId: string; step: NextStep } | undefined {
  if (running || messages.some((message) => message.id.startsWith("progress:"))) return undefined;
  const requests = messages.filter(
    (message) => message.role === "user" && message.author?.id === userId,
  );
  const request = requests.at(-1);
  const reply = messages.findLast(
    (message) =>
      message.role === "bot" &&
      !message.id.startsWith("progress:") &&
      Boolean(message.runId && message.blocks.some((block) => block.kind === "text")),
  );
  if (
    !request ||
    !reply?.runId ||
    reply.runId !== completedRunId ||
    (request.runId && request.runId !== reply.runId) ||
    request.seq >= reply.seq ||
    reply.id === history.replyId ||
    loopFinished(history, completed, requests.length)
  ) {
    return undefined;
  }
  const outcome = messages
    .filter((message) => message.runId === reply.runId)
    .flatMap((message) => message.blocks);
  if (
    outcome.some(
      (block) =>
        block.kind === "ask" ||
        block.kind === "choice" ||
        (block.kind === "tool_question" && block.status !== "accepted") ||
        (block.kind === "mcp_approval" && block.status !== "connected"),
    )
  )
    return undefined;
  const lastText = outcome.findLast((block) => block.kind === "text");
  const result = lastText?.text.trim();
  if (!result || placeReply(result) || /[?？]$/u.test(result)) return undefined;
  if (
    /^(?:(?:xin lỗi|sorry)[,!. ]+)?(?:(?:mình|tôi|bot|em) (?:không|chưa) (?:thể|làm được|được phép|có quyền)|i (?:can’t|can't|cannot|couldn’t|couldn't|was unable to)|i’m unable to)/iu.test(
      result,
    )
  )
    return undefined;
  const requestText = request.blocks.find((block) => block.kind === "text");
  const repeated =
    requestText?.kind === "text" &&
    requests
      .slice(0, -1)
      .some((previous) =>
        previous.blocks.some(
          (block) =>
            block.kind === "text" &&
            block.text.trim().toLowerCase() === requestText.text.trim().toLowerCase(),
        ),
      );
  const appNeeded = outcome.some(
    (block) => block.kind === "app_connect" && block.status === "pending",
  );
  const firstChoice: NextStep = appNeeded ? "app" : repeated ? "routine" : "correct";
  const allowed: Record<NextStep, boolean> = {
    correct: !request.replyToMessageId,
    routine: canSchedule && !completed.has("create_routine"),
    app: canConnectApp && !completed.has("connect_app"),
    bot: canAddBot && !completed.has("second_bot"),
  };
  const candidates: NextStep[] = [firstChoice, "correct", "routine", "app", "bot"];
  const step = candidates.find((step) => allowed[step] && !history.tried.includes(step));
  return step ? { step, replyId: reply.id } : undefined;
}

function readHistory(key: string): History {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (value && Number.isInteger(value.refusals) && Array.isArray(value.tried)) return value;
  } catch {
    // Storage can be unavailable.
  }
  return emptyHistory;
}

export function OnboardingNextStep({
  botId,
  userId,
  snapshot,
  running = false,
  completed,
  canAddBot,
  canSchedule = true,
  completedRunId,
  canConnectApp,
  onStop,
  onTeach,
  fallback,
}: {
  botId: string;
  userId: string;
  snapshot: Pick<ThreadSnapshot, "messages" | "run">;
  running?: boolean;
  completed: ReadonlySet<OnboardingChecklistStepId>;
  canAddBot: boolean;
  canSchedule?: boolean;
  completedRunId: string | undefined;
  canConnectApp: boolean;
  onStop: () => void;
  fallback?: ReactNode;
  onTeach: (step: Exclude<NextStep, "correct">) => void;
}) {
  const { t } = useLingui();
  const key = `rakazo:onboarding-next-step:${userId}:${botId}`;
  const [history, setHistory] = useState(() => readHistory(key));
  const stop = useEffectEvent(onStop);
  const exhausted = loopFinished(
    history,
    completed,
    snapshot.messages.filter((message) => message.role === "user" && message.author?.id === userId)
      .length,
  );
  useEffect(() => {
    if (exhausted) stop();
  }, [exhausted]);
  if (running || (snapshot.run && snapshot.run.status !== "completed")) return null;
  const next = onboardingNextStep({
    messages: snapshot.messages,
    userId,
    history,
    completed,
    canAddBot,
    canSchedule,
    completedRunId,
    canConnectApp,
    running,
  });
  if (!next) return exhausted ? null : (fallback ?? null);
  const prompts: Record<NextStep, string> = {
    correct: t`Want your bot to do something differently next time?`,
    routine: t`Would you like your bot to do this again on a schedule?`,
    app: t`Want to connect an app so your bot can do more of this work?`,
    bot: t`Got a different kind of work? You can give it to a second bot.`,
  };
  const actions: Record<NextStep, string> = {
    correct: t`Tell my bot what to change`,
    routine: t`Set a schedule`,
    app: t`Connect an app`,
    bot: t`Add a bot`,
  };
  const { step, replyId } = next;
  function acknowledge(accepted: boolean) {
    const updated = {
      replyId,
      refusals: history.refusals + Number(!accepted),
      tried: accepted ? [...history.tried, step] : history.tried,
    };
    setHistory(updated);
    try {
      localStorage.setItem(key, JSON.stringify(updated));
    } catch {
      // The response still applies for this visit.
    }
  }
  return (
    <div className="px-3 pb-2 md:px-[max(1.5rem,calc((100%_-_60rem)/2))]">
      <section
        aria-label={t`Suggested next step`}
        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-card px-3.5 py-2.5 text-card-foreground shadow-xs"
      >
        <p className="text-body">{prompts[step]}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              acknowledge(true);
              if (step === "correct") {
                offerComposerText(`bot:${botId}`, `${t`Next time, please remember to`} `);
              } else onTeach(step);
            }}
          >
            {actions[step]}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => acknowledge(false)}>
            <Trans>Maybe later</Trans>
          </Button>
        </div>
      </section>
    </div>
  );
}
