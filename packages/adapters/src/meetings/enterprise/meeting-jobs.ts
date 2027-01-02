// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { BackgroundJob, BackgroundJobPayloads } from "@rakazo/adapter-kit";

export const WORK_TIMEOUT = 25_000;
export const BACKUP_AFTER = WORK_TIMEOUT + 5_000;

export type Work = BackgroundJobPayloads["meeting.work"];
export type JobAction = Work["action"];
export type Job = Extract<BackgroundJob, { name: "meeting.work" | "meeting.connection-work" }>;
export type SessionScope = { id: string; connectionId?: string | null; spaceId?: string };

export const SESSION_ACTIONS = [
  "join",
  "leave",
  "expire",
  "reconcile",
  "transcript",
  "transcript-check",
  "cleanup",
  "shutdown",
] as const satisfies readonly JobAction[];

export function workJob(scope: SessionScope, action: JobAction, availableAt = new Date()): Job {
  const { id: sessionId, connectionId, spaceId } = scope;
  return {
    // compat-shim(after v0.7.2): older workers only handle deployment meetings.
    name: connectionId ? "meeting.connection-work" : "meeting.work",
    payload: { sessionId, action, ...(connectionId && { connectionId, spaceId }) },
    availableAt,
    replaceKey: workKey(sessionId, action),
    queueName: `meeting:${sessionId}`,
  };
}

export function workKey(sessionId: string, action: JobAction) {
  return `meeting:${sessionId}:${action}`;
}
