import type { ThreadMessage } from "@rakazo/contracts";
import { liveActivityLine } from "@rakazo/core";
import { modelRetryLabel } from "@rakazo/i18n/run-error";
import { workingLabel as genericWorkingLabel, workingFallback } from "@rakazo/i18n/working-label";
import { currentWork } from "../../../lib/chat/tool-activity-view";
import {
  failedRecordedStep,
  finishedRecordedStep,
  stoppedRecordedStep,
  toolActivityLine,
  usingKnownTool,
  usingRecordedStep,
} from "../../../lib/tool-activity-label";

/** Derives the live status line from the chat's real recorded work and activity events. */
export function chatWorkingState(
  messages: readonly Pick<ThreadMessage, "id" | "blocks">[],
  showToolActivity: boolean,
  workingRoutine?: string,
) {
  const work = currentWork(messages, showToolActivity);
  const activity = liveActivityLine(messages);
  const retrying = activity?.modelRetry;
  const retryLabel = modelRetryLabel(activity);
  const activityText = activity?.text.trim();
  const workingLabel =
    retryLabel ??
    (work.kind === "detail"
      ? toolActivityLine(work.line, work.toolId)
      : work.kind === "tool"
        ? usingKnownTool(work.toolId, activityText)
        : work.kind === "step"
          ? usingRecordedStep(work.label, activityText)
          : work.kind === "finished"
            ? finishedRecordedStep(work.label)
            : work.kind === "failed"
              ? failedRecordedStep(work.label)
              : work.kind === "stopped"
                ? stoppedRecordedStep(work.label)
                : activityText && !workingRoutine
                  ? genericWorkingLabel()
                  : workingFallback(messages, workingRoutine));
  const activityLine =
    retryLabel ??
    (work.kind === "detail" ? work.line : work.kind === "tool" ? workingLabel : undefined);
  return { activity, retrying, workingLabel, activityLine };
}
