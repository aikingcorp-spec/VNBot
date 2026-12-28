import { expect, it, vi } from "vitest";
import { retainRunConversation } from "./conversation-memory.js";
import { prepareConversationRetention } from "./conversation-submission.js";

it("never queues an unconfirmed research report for conversation memory", async () => {
  const findMany = vi.fn(async () => []);
  const enqueueIn = vi.fn();
  const ctx = {
    runId: "run",
    run: { trigger: "user", sourceMessageId: "request", botId: "bot" },
    task: { firstDay: true },
    thread: { botId: "bot", groupId: null },
    source: { messagingChannelRun: false },
    memory: {
      scope: "bot",
      semantic: { connectionIdentity: "connection", retainConversation: vi.fn() },
    },
    deps: { jobs: { enqueueIn }, prisma: { steeringMessage: { findMany } } },
  };
  expect(await prepareConversationRetention(ctx as never)).toBeUndefined();
  expect(findMany).not.toHaveBeenCalled();
  ctx.task.firstDay = false;
  const retention = await prepareConversationRetention(ctx as never);
  await retention?.enqueue({} as never);
  expect(enqueueIn).toHaveBeenCalledWith(
    {},
    expect.objectContaining({ payload: expect.objectContaining({ messageIds: [] }) }),
  );
});

it("also skips a previously queued report before loading chat or memory", async () => {
  const read = vi.fn(async () => null);
  const deps = {
    prisma: {
      run: {
        findUnique: vi.fn(async () => ({ sourceMessageId: "question", task: { firstDay: true } })),
      },
      thread: { findUnique: read },
    },
  };
  expect(await retainRunConversation(deps as never, "report")).toEqual({});
  expect(read).not.toHaveBeenCalled();
});
