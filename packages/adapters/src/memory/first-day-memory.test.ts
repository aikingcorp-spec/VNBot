import { expect, it, vi } from "vitest";
import { conversationRetentionMessages } from "../runs/lifecycle/run-complete.js";
import { retainRunConversation } from "./conversation-memory.js";

it("never queues an unconfirmed research report for conversation memory", async () => {
  const findMany = vi.fn(async () => []);
  const ctx = {
    run: { trigger: "user", sourceMessageId: "request", botId: "bot" },
    task: { firstDay: true },
    thread: { botId: "bot", groupId: null },
    source: { messagingChannelRun: false },
    memory: { semantic: { retainConversation: vi.fn() } },
    deps: { prisma: { steeringMessage: { findMany } } },
  };
  expect(await conversationRetentionMessages(ctx as never)).toBeUndefined();
  expect(findMany).not.toHaveBeenCalled();
  ctx.task.firstDay = false;
  expect(await conversationRetentionMessages(ctx as never)).toEqual([]);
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
