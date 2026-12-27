import type { AgentRuntimeEvent } from "@rakazo/adapter-kit";
import { FIRST_DAY_PROPOSALS_EVENT_TYPE, firstDayClosingChoiceBlock } from "@rakazo/core";
import { describe, expect, it, vi } from "vitest";
import { scriptedFirstDayEvents } from "../../runtime/scripted-first-day.js";
import { resolveFirstDayFollowUp } from "./first-day-follow-up.js";

const proposals = [
  {
    name: "Chăm sóc khách hàng",
    reason: "Thiếu thông tin phí giao hàng.",
    firstTask: "Trả lời câu hỏi thường gặp.",
  },
  {
    name: "Lên bài hằng tuần",
    reason: "Ưu đãi cũ vẫn hiển thị.",
    firstTask: "Chuẩn bị bài đăng thay thế.",
  },
];

function fakePrisma(options: {
  firstDayRun?: { id: string; spaceId: string; userId: string; completedAt: Date } | null;
  proposals?: typeof proposals;
  earlierFollowUp?: { id: string } | null;
  botMessages?: Array<{ runId: string | null; blocks: unknown }>;
}) {
  return {
    run: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        if ("task" in where && (where.task as { firstDay?: boolean }).firstDay === true) {
          const r = options.firstDayRun;
          if (!r) return null;
          if (where.spaceId !== r.spaceId || where.userId !== r.userId) return null;
          return r;
        }
        return options.earlierFollowUp ?? null;
      }),
    },
    event: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        if (where.type !== FIRST_DAY_PROPOSALS_EVENT_TYPE) return null;
        if (!options.firstDayRun || where.spaceId !== options.firstDayRun.spaceId) return null;
        return options.proposals ? { payload: { proposals: options.proposals } } : null;
      }),
    },
    message: {
      findMany: vi.fn(async () => options.botMessages ?? []),
    },
  };
}

async function collect(stream: AsyncIterable<AgentRuntimeEvent> | null) {
  if (!stream) return [];
  const items: AgentRuntimeEvent[] = [];
  for await (const event of stream) items.push(event);
  return items;
}

describe("resolveFirstDayFollowUp", () => {
  const baseInput = {
    spaceId: "space-a",
    threadId: "thread-a",
    botId: "chief-a",
    runId: "run-1",
    userId: "user-a",
    trigger: "user",
    ownerStartedRun: true,
    messagingChannelRun: false,
    groupId: null,
    isFirstDayTask: false,
  };

  it("never leaks another Space's or another member's follow-up state", async () => {
    const prisma = fakePrisma({
      firstDayRun: {
        id: "run-0",
        spaceId: "space-a",
        userId: "user-a",
        completedAt: new Date("2026-12-26T10:00:00Z"),
      },
      proposals,
    });
    expect(
      await resolveFirstDayFollowUp(prisma as never, { ...baseInput, spaceId: "space-b" }),
    ).toBeNull();
    expect(
      await resolveFirstDayFollowUp(prisma as never, { ...baseInput, userId: "user-b" }),
    ).toBeNull();
    expect(await resolveFirstDayFollowUp(prisma as never, baseInput)).toEqual({
      firstDayRunId: "run-0",
      stage: "answers",
      proposals,
    });
  });

  it("switches to correction stage after the tone ask card is answered, and stops once closing buttons exist", async () => {
    const firstDayRun = {
      id: "run-0",
      spaceId: "space-a",
      userId: "user-a",
      completedAt: new Date("2026-12-26T10:00:00Z"),
    };
    const correctionPrisma = fakePrisma({
      firstDayRun,
      proposals,
      botMessages: [
        {
          runId: "run-1",
          blocks: [
            {
              kind: "ask",
              text: "Câu trả lời này có đúng giọng của bạn chưa?",
              status: "answered",
              answer: "Thân thiện hơn",
            },
          ],
        },
      ],
    });
    expect((await resolveFirstDayFollowUp(correctionPrisma as never, baseInput))?.stage).toBe(
      "correction",
    );

    const closingPrisma = fakePrisma({
      firstDayRun,
      proposals,
      botMessages: [{ runId: "run-1", blocks: [firstDayClosingChoiceBlock("vi", proposals)!] }],
    });
    expect(await resolveFirstDayFollowUp(closingPrisma as never, baseInput)).toBeNull();

    const laterTurnPrisma = fakePrisma({
      firstDayRun,
      proposals,
      earlierFollowUp: { id: "run-1" },
    });
    expect(
      await resolveFirstDayFollowUp(laterTurnPrisma as never, { ...baseInput, runId: "run-2" }),
    ).toBeNull();
  });

  it("returns null when the first-day run recorded no proposals", async () => {
    const prisma = fakePrisma({
      firstDayRun: {
        id: "run-0",
        spaceId: "space-a",
        userId: "user-a",
        completedAt: new Date("2026-12-26T10:00:00Z"),
      },
      proposals: [],
    });
    expect(await resolveFirstDayFollowUp(prisma as never, baseInput)).toBeNull();
  });
});

describe("scriptedFirstDayEvents follow-up paths", () => {
  it("saves owner facts and asks about tone when answering questions", async () => {
    const events = await collect(
      scriptedFirstDayEvents(
        "run-1",
        'Phí ship 25k, đổi trả 7 ngày.\n<first_day_follow_up stage="answers">\n</first_day_follow_up>',
        new AbortController().signal,
        "Reply in Vietnamese (tiếng Việt).",
      ),
    );
    expect(events.some((event) => event.type === "tool" && event.name === "remember")).toBe(true);
    const remember = events.find((event) => event.type === "tool" && event.name === "remember");
    expect(remember?.type === "tool" ? remember.args.shared : undefined).toBe(true);
    const ask = events.find((event) => event.type === "ask");
    expect(ask?.type === "ask" ? ask.actions?.map((a) => a.label) : undefined).toEqual([
      "Đúng ý rồi",
      "Thân thiện hơn",
      "Ngắn gọn hơn",
    ]);
  });

  it("does not save memory or ask about tone on the ignore-the-questions path", async () => {
    const events = await collect(
      scriptedFirstDayEvents(
        "run-1",
        'bỏ qua câu hỏi, giúp mình viết ghi chú khác\n<first_day_follow_up stage="answers">\n</first_day_follow_up>',
        new AbortController().signal,
        "Reply in Vietnamese (tiếng Việt).",
      ),
    );
    expect(events.some((event) => event.type === "tool" && event.name === "remember")).toBe(false);
    expect(events.some((event) => event.type === "ask")).toBe(false);
    expect(events.some((event) => event.type === "done")).toBe(true);
  });

  it("saves the tone correction and mentions where to see and change memory", async () => {
    const events = await collect(
      scriptedFirstDayEvents(
        "run-1",
        'Answer: Thân thiện hơn\n<first_day_follow_up stage="correction">\n</first_day_follow_up>',
        new AbortController().signal,
        "Reply in Vietnamese (tiếng Việt).",
      ),
    );
    expect(events.some((event) => event.type === "tool" && event.name === "remember")).toBe(true);
    const done = events.find((event) => event.type === "done");
    expect(done?.type === "done" ? done.text : "").toContain("Trí nhớ");
  });
});
