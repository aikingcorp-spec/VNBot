import type { BackgroundJob, BackgroundJobPayloads } from "../background-jobs.js";
export function cloudAgentPollJobKey(agentId: string): string {
  return `cloud_agent.poll:${agentId}`;
}

export function cloudAgentPollJob(
  payload: BackgroundJobPayloads["cloud_agent.poll"],
  availableAt?: Date,
): BackgroundJob {
  return {
    name: "cloud_agent.poll",
    payload,
    replaceKey: cloudAgentPollJobKey(payload.agentId),
    ...(availableAt ? { availableAt } : {}),
  };
}

export function purchasePollJob(purchaseId: string, availableAt?: Date): BackgroundJob {
  return {
    name: "purchase.poll",
    payload: { purchaseId },
    replaceKey: `purchase.poll:${purchaseId}`,
    ...(availableAt ? { availableAt } : {}),
  };
}

export function mediaPollJob(jobId: string, availableAt?: Date): BackgroundJob {
  return {
    name: "media.poll",
    payload: { jobId },
    replaceKey: `media.poll:${jobId}`,
    ...(availableAt ? { availableAt } : {}),
  };
}
