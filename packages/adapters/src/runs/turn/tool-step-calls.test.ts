import type { AgentRunRequest } from "@rakazo/adapter-kit";
import { expect, it } from "vitest";
import { recentHistoryTools } from "./tool-step-calls.js";

it("names the tools a chat's latest turns read from, and forgets older ones", () => {
  const turn = (tool: string | undefined, calls: unknown[] = [{ result: "x" }]) =>
    ({
      role: "assistant",
      content: "",
      segments: [{ steps: [{ tool, calls }] }],
    }) as unknown as AgentRunRequest["history"][number];
  const said = { role: "user", content: "ok" } as AgentRunRequest["history"][number];
  const history = [turn("shop_overview"), said, turn("shop_care"), said, turn(undefined)];
  // A turn whose tool is not known counts as one that may have read anything.
  expect(recentHistoryTools(history, 4)).toEqual(["shop_care", ""]);
  expect(recentHistoryTools(history, 5)).toContain("shop_overview");
  expect(recentHistoryTools([turn("shop_overview", [])], 1)).toEqual([]);
});
