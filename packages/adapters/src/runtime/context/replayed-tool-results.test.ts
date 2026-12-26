import type { Context } from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import { projectReplayedToolResults } from "./replayed-tool-results.js";
import { ToolResultRecovery } from "./tool-result-recovery.js";

it("bounds replayed JSON while leaving live results and stored history intact", () => {
  const source = JSON.stringify({ records: "Synthetic records. ".repeat(1_850) });
  const result = (toolCallId: string, value: string, history: boolean, toolName = "connector") =>
    ({
      role: "toolResult",
      toolName,
      toolCallId,
      content: [{ type: "text", text: value }],
      timestamp: 0,
      isError: false,
      rakazoHistory: history,
    }) as Context["messages"][number];
  const old = result("old", source, true);
  const recent = result("recent", "Short result", true);
  const live = result("live", source, false);
  const exact = result("exact", source, true, "mcp__test__files");
  const user = { role: "user", content: "Current question", timestamp: 0 } as const;
  const context = { messages: [old, recent, exact, user, live] };
  const servers = { ids: [], slugs: ["test"] };
  const recovery = new ToolResultRecovery();
  const projected = projectReplayedToolResults(context, recovery, 8192, servers);
  expect(projected.messages.slice(1)).toEqual(context.messages.slice(1));
  expect(context.messages[0]).toBe(old);
  const older = projected.messages[0];
  if (older?.role !== "toolResult" || older.content[0]?.type !== "text")
    throw new Error("Missing replay notice");
  expect(older.toolCallId).toBe("old");
  expect(Buffer.byteLength(older.content[0].text)).toBeLessThan(150);
  const id = /id "([^"]+)"/.exec(older.content[0].text)?.[1];
  expect(id).toBeDefined();
  expect(projectReplayedToolResults(context, recovery, 8192, servers)).toEqual(projected);
  expect(JSON.parse(new ToolResultRecovery().read({ id }))).toHaveProperty("error");
  let rebuilt = "";
  for (let page = 0; page < 20; page++) {
    const next = JSON.parse(recovery.read({ id, offset: rebuilt.length }));
    rebuilt += next.text;
    if (next.nextOffset === undefined) break;
    expect(next.nextOffset).toBe(rebuilt.length);
  }
  expect(rebuilt).toBe(source);
});
