import { z } from "zod";
import { readJsonColumn } from "../database/json-column.js";

export const RoutineGroupPost = z.object({
  chatId: z.string().min(1),
  conversationId: z.string().min(1),
  installationId: z.string().min(1),
  name: z.string().min(1),
  report: z.boolean(),
});
export type RoutineGroupPost = z.infer<typeof RoutineGroupPost>;

export function routineGroupPost(row: { id: string; groupPost?: unknown }) {
  return row.groupPost == null
    ? null
    : readJsonColumn(
        RoutineGroupPost,
        row.groupPost,
        { table: "routines", column: "groupPost", id: row.id },
        "reject",
      );
}
