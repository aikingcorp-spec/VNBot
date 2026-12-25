import type { ConnectorTool } from "@rakazo/adapter-kit";
import {
  FIRST_DAY_MAX_PROPOSALS,
  FIRST_DAY_PROPOSAL_FIRST_TASK_MAX,
  FIRST_DAY_PROPOSAL_NAME_MAX,
  FIRST_DAY_PROPOSAL_REASON_MAX,
} from "@rakazo/core";
import { z } from "zod";

export const FIRST_DAY_PROPOSALS_TOOL = "propose_first_day_bots";

const firstDayProposalInputSchema = z
  .object({
    name: z.string().trim().min(1).max(FIRST_DAY_PROPOSAL_NAME_MAX),
    reason: z.string().trim().min(1).max(FIRST_DAY_PROPOSAL_REASON_MAX),
    first_task: z.string().trim().min(1).max(FIRST_DAY_PROPOSAL_FIRST_TASK_MAX),
  })
  .strict();

export const firstDayProposalsArgs = z
  .object({
    proposals: z.array(firstDayProposalInputSchema).max(FIRST_DAY_MAX_PROPOSALS),
  })
  .strict();

export const firstDayProposalNotes = z
  .array(
    z.object({
      name: z.string().trim().min(1).max(FIRST_DAY_PROPOSAL_NAME_MAX),
      reason: z.string().trim().min(1).max(FIRST_DAY_PROPOSAL_REASON_MAX),
      firstTask: z.string().trim().min(1).max(FIRST_DAY_PROPOSAL_FIRST_TASK_MAX),
    }),
  )
  .max(FIRST_DAY_MAX_PROPOSALS);

export const firstDayProposalsTool: ConnectorTool = {
  name: FIRST_DAY_PROPOSALS_TOOL,
  description:
    "Record up to three proposed bots for the closing buttons at the end of a first-day onboarding run. Each proposal needs a short name, a reason tied to what you found, and a clear first_task. Pass an empty list when nothing useful was found so no bot or morning-report buttons are shown.",
  inputSchema: z.toJSONSchema(firstDayProposalsArgs, { io: "input" }),
  readOnly: true,
};
