import type { MessageBlock } from "@rakazo/contracts";
import { expect, it } from "vitest";
import { localizedLiveActivity } from "./tool-activity.js";

it("uses shared tool labels for status overlays and leaves reply narration to the transcript", () => {
  const live = (block: MessageBlock) => [{ id: "progress:run", blocks: [block] }];
  const progress = { kind: "progress", text: "Running a command" } as const;
  expect(localizedLiveActivity(live({ ...progress, activity: true })).label).toBe("Running a task");
  expect(localizedLiveActivity(live(progress)).label).toBeUndefined();
  expect(localizedLiveActivity(live({ ...progress, activity: true, modelRetry: true }))).toEqual({
    label: "Retrying the model request…",
    retryLabel: "Retrying the model request…",
  });
});
