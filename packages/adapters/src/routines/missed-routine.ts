import { createHash } from "node:crypto";
import { routineWakeupJob } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import { ClientError, translateServerCopy } from "@rakazo/core";
import type { Prisma, Routine } from "@rakazo/db";
import {
  accountDeactivated,
  appendEventInTransaction,
  assertBotChatOpen,
  canViewBot,
  createThreadMessageInTransaction,
  spaceTakesWork,
  storedMessageBlocks,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@rakazo/db";
import { routineRunModelPin } from "../models/model-selection.js";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import { readUserLocale } from "../runs/lifecycle/run-notifications.js";
import { routineTimerNonce } from "./routine-coalescing.js";
import { missedCatalog, missedRoutineQuestion } from "./routine-lateness.js";
import { routineHomeThreadId } from "./routine-thread.js";

// Advancing the timer must not invalidate an unanswered question. Bind it to the work,
// owner and destination, without putting the instructions in the card.
function missedRoutinePrefix(r: Routine) {
  const revision = createHash("sha256")
    .update(
      JSON.stringify([
        r.spaceId,
        r.userId,
        r.botId,
        r.threadId,
        r.memberUserId,
        r.name,
        r.prompt,
        r.crons,
        r.timezone,
        r.endsAt,
        r.watch,
        r.modelProvider,
        r.modelId,
        r.thinkingLevel,
        r.computerPromptHash,
        r.inChat,
        r.sendToMessagingApp,
        r.notify,
        r.rememberItems,
        r.subscriptions,
      ]),
    )
    .digest("hex");
  return `routine-missed:${r.id}:${r.userId}:${revision}:`;
}

export async function askMissedRoutine(
  deps: ExecutorDeps,
  routine: Routine,
  threadId: string,
  occurrence: Prisma.RoutineWhereInput,
  dueAt: Date,
  now: Date,
  nextRunAt: Date | null,
) {
  const missedPrefix = missedRoutinePrefix(routine);
  const locale = await readUserLocale(deps.prisma, routine.userId, "read missed routine locale");
  const event = await deps.prisma.$transaction(async (tx) => {
    if (!(await spaceTakesWork(tx, routine.spaceId))) return;
    const claimed = await tx.routine.updateMany({
      where: {
        ...occurrence,
        updatedAt: routine.updatedAt,
        threadId: routine.threadId,
        memberUserId: routine.memberUserId,
        botId: routine.botId,
        bot: { archivedAt: null },
      },
      data: { nextRunAt },
    });
    if (!claimed.count) return;
    await assertBotChatOpen(tx, threadId);
    // At most one missed-run question per routine across any number of missed ticks.
    const existing = await tx.message.findFirst({
      where: {
        threadId,
        role: "bot",
        clientNonce: { startsWith: `routine-missed:${routine.id}:${routine.userId}:` },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, blocks: true },
    });
    if (
      existing &&
      storedMessageBlocks(existing).some((block) => block.kind === "choice" && !block.answerId)
    )
      return null;
    const blocks = [
      {
        kind: "choice" as const,
        sendOnClick: true as const,
        question: missedRoutineQuestion(routine.name, dueAt, now, routine.timezone, locale),
        options: [
          {
            id: `routine-missed-run:${routine.id}`,
            letter: "A",
            label: translateServerCopy(locale, missedCatalog, "Run"),
          },
          {
            id: `routine-missed-skip:${routine.id}`,
            letter: "B",
            label: translateServerCopy(locale, missedCatalog, "Skip"),
          },
        ],
      },
    ];
    const message = await createThreadMessageInTransaction(tx, {
      threadId,
      botId: routine.botId,
      role: "bot",
      clientNonce: `${missedPrefix}${dueAt.toISOString()}`,
      blocks,
    });
    return appendEventInTransaction(tx, {
      spaceId: routine.spaceId,
      threadId,
      botId: routine.botId,
      type: "thread.message.created",
      payload: { messageId: message.id, role: "bot", blocks },
    });
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  if (event !== undefined && nextRunAt)
    await deps.jobs.enqueue(routineWakeupJob(routine.id, nextRunAt));
  if (event) await deps.events.notify(threadId, event.seq);
}

export function timerRunData(
  routine: Pick<Routine, "spaceId" | "botId" | "userId" | "id">,
  current: Pick<Routine, "prompt" | "modelProvider" | "modelId" | "thinkingLevel">,
  threadId: string,
  clientNonce?: string,
) {
  return {
    spaceId: routine.spaceId,
    botId: routine.botId,
    threadId,
    prompt: current.prompt,
    routinePromptPluginFree: true,
    routinePromptLength: current.prompt.length,
    userId: routine.userId,
    status: "queued" as const,
    trigger: "routine" as const,
    routineId: routine.id,
    clientNonce,
    ...routineRunModelPin(current),
  };
}

export async function answerMissedRoutine(
  tx: Prisma.TransactionClient,
  actor: Actor,
  message: { threadId: string; botId: string | null; clientNonce: string | null },
  optionId: string,
) {
  const [action, id] = optionId.split(":");
  const nonce = message.clientNonce;
  if (!id || !nonce?.startsWith(`routine-missed:${id}:${actor.userId}:`))
    throw new ClientError("NOT_FOUND", "Choice not found.");
  if (action === "routine-missed-skip") return;
  const changed = () =>
    new ClientError("CONFLICT", "The routine changed. Review it again before running.");
  if (!(await spaceTakesWork(tx, actor.spaceId))) throw changed();
  const claimed = await tx.routine.updateMany({
    where: {
      id,
      spaceId: actor.spaceId,
      userId: actor.userId,
      active: true,
      bot: { archivedAt: null },
    },
    data: { lastRunAt: new Date() },
  });
  if (!claimed.count) throw changed();
  const routine = await tx.routine.findUniqueOrThrow({ where: { id } });
  const prefix = missedRoutinePrefix(routine);
  const due = nonce.slice(prefix.length);
  if (
    action !== "routine-missed-run" ||
    !nonce.startsWith(prefix) ||
    !Number.isFinite(Date.parse(due)) ||
    Date.parse(due) > Date.now() ||
    (routine.endsAt && routine.endsAt.getTime() < Date.now()) ||
    routine.botId !== message.botId ||
    (await accountDeactivated(tx, actor.userId)) ||
    !(await canViewBot(tx, actor, routine.botId)) ||
    (await routineHomeThreadId(tx, routine, routine.botId)) !== message.threadId
  )
    throw changed();
  await assertBotChatOpen(tx, message.threadId);
  const clientNonce = routineTimerNonce(id, due);
  const existing = await tx.run.findUnique({
    where: { spaceId_clientNonce: { spaceId: actor.spaceId, clientNonce } },
    select: { id: true },
  });
  if (existing) return;
  const run = await tx.run.create({
    data: timerRunData(routine, routine, message.threadId, clientNonce),
  });
  await appendEventInTransaction(tx, {
    spaceId: actor.spaceId,
    threadId: message.threadId,
    botId: routine.botId,
    type: "routine.fired",
    runId: run.id,
    payload: { routineId: id, scheduledFor: due },
  });
  return run.id;
}
