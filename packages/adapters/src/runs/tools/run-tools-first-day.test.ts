import { firstDayClosingChoiceBlock } from "@rakazo/core";
import { expect, it } from "vitest";
import { FIRST_DAY_PROPOSALS_TOOL } from "./first-day-proposals.tool-definition.js";
import { selectBuiltinToolsForRun } from "./run-tool-selection.js";
import { firstDayTools } from "./run-tools-first-day.js";

it("disables creation tools only during first-day runs, validates proposals, and hides buttons in fallback", async () => {
  const firstDayToolsList = selectBuiltinToolsForRun({
    trigger: "user",
    graphicalToolsAllowed: true,
    groupId: null,
    semanticMemoryEnabled: false,
    messagingChannelRun: false,
    createBotsAllowed: true,
    hasTeammates: true,
    firstDay: true,
  }).map((tool) => tool.name);
  expect(firstDayToolsList).not.toContain("remember");
  expect(firstDayToolsList).not.toContain("save_memory");
  expect(firstDayToolsList).not.toContain("ask_user");
  expect(firstDayToolsList).not.toContain("shell");
  expect(firstDayToolsList).not.toContain("computer_act");
  expect(firstDayToolsList.sort()).toEqual(
    [
      FIRST_DAY_PROPOSALS_TOOL,
      "browser_act",
      "browser_navigate",
      "browser_snapshot",
      "message_user",
      "save_page",
      "web_fetch",
      "web_search",
    ].sort(),
  );

  const normalToolsList = selectBuiltinToolsForRun({
    trigger: "user",
    graphicalToolsAllowed: false,
    groupId: null,
    semanticMemoryEnabled: false,
    messagingChannelRun: false,
    createBotsAllowed: true,
    hasTeammates: true,
    firstDay: false,
    disabledBuiltinTools: [],
  }).map((tool) => tool.name);
  expect(normalToolsList).toContain("spawn_bot");
  expect(normalToolsList).toContain("schedule_create");
  expect(normalToolsList).not.toContain(FIRST_DAY_PROPOSALS_TOOL);

  const handler = firstDayTools[FIRST_DAY_PROPOSALS_TOOL]!;
  const blockedCtx = { task: { firstDay: false }, state: {} };
  const blockedResult = await handler(
    blockedCtx as never,
    {
      args: { proposals: [] },
      finish: async (value: unknown) => value,
    } as never,
  );
  expect(blockedResult).toMatchObject({ error: expect.stringContaining("first-day") });

  const okCtx: { task: { firstDay: true }; state: { firstDayProposals?: unknown[] } } = {
    task: { firstDay: true },
    state: {},
  };
  const okResult = await handler(
    okCtx as never,
    {
      args: {
        proposals: [
          {
            name: "Chăm sóc sau bán",
            reason: "Khách hỏi bảo hành nhiều.",
            first_task: "Trả lời câu hỏi sau mua.",
          },
        ],
      },
      finish: async (value: unknown) => value,
    } as never,
  );
  expect(okResult).toEqual({ ok: true, count: 1 });
  const closing = firstDayClosingChoiceBlock("vi", okCtx.state.firstDayProposals as never)!;
  expect(closing.options.map((o) => o.label)).toEqual([
    "Tạo bot Chăm sóc sau bán",
    "Gửi báo cáo ngắn mỗi sáng 8:00",
  ]);

  // Fallback: empty list yields no bot buttons and no morning report.
  const emptyCtx: { task: { firstDay: true }; state: { firstDayProposals?: unknown[] } } = {
    task: { firstDay: true },
    state: {},
  };
  await handler(
    emptyCtx as never,
    {
      args: { proposals: [] },
      finish: async (value: unknown) => value,
    } as never,
  );
  expect(firstDayClosingChoiceBlock("vi", emptyCtx.state.firstDayProposals as never)).toBeNull();
});
