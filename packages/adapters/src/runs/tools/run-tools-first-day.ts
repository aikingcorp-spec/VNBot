import { stripDirectionalControls } from "@rakazo/core";
import type { RunContext } from "../assembly/run-context.js";
import {
  FIRST_DAY_PROPOSALS_TOOL,
  firstDayProposalsArgs,
} from "./first-day-proposals.tool-definition.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";

async function proposeFirstDayBots(ctx: RunContext, call: ToolCall) {
  if (!ctx.task?.firstDay) {
    return call.finish({
      error: "This tool is only available during the first-day onboarding run.",
    });
  }
  const parsed = firstDayProposalsArgs.safeParse(call.args);
  if (!parsed.success) {
    return call.finish({
      error: parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
        .join(" "),
    });
  }
  const proposals = parsed.data.proposals
    .map((item) => ({
      name: stripDirectionalControls(item.name).trim(),
      reason: stripDirectionalControls(item.reason).trim(),
      firstTask: stripDirectionalControls(item.first_task).trim(),
    }))
    .filter((item) => item.name && item.reason && item.firstTask);
  ctx.state.firstDayProposals = proposals;
  return call.finish({ ok: true, count: proposals.length });
}

/** Run-only tool for handing over structured bot proposals in first-day onboarding. */
export const firstDayTools: ToolHandlers = {
  [FIRST_DAY_PROPOSALS_TOOL]: proposeFirstDayBots,
};
