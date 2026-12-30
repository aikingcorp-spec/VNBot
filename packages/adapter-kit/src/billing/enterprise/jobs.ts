import type { BackgroundJob, BackgroundJobPayloads } from "../../background-jobs.js";

/** A few tries ride out a database or queue blip; a send that was claimed is never repeated. */
const LIFECYCLE_EMAIL_MAX_ATTEMPTS = 5;
const PREPAID_PERIOD_MAX_ATTEMPTS = 25;

/**
 * Switches an organization to a paid prepaid plan when its period starts. One job per order, and
 * an organization's plan switches run one after another.
 */
export function prepaidPeriodJob(
  payload: BackgroundJobPayloads["billing.prepaid_period"],
  availableAt: Date,
): BackgroundJob {
  return {
    name: "billing.prepaid_period",
    payload,
    availableAt,
    replaceKey: `billing.prepaid_period:${payload.orderId}`,
    queueName: `billing:${payload.organizationId}`,
    maxAttempts: PREPAID_PERIOD_MAX_ATTEMPTS,
  };
}

/**
 * One lifecycle mail for one owner of one organization, due at `availableAt`. Keyed by kind,
 * person and organization, so scheduling it again moves the one job, and a person's mails share
 * a queue, so two that are due together run one after the other.
 */
export function lifecycleEmailJob(
  payload: BackgroundJobPayloads["email.lifecycle" | "email.plan_expiry"],
  availableAt: Date,
): BackgroundJob {
  if ("day" in payload)
    return {
      name: "email.plan_expiry",
      payload,
      availableAt,
      replaceKey: payload.trialEndsAt
        ? `email.lifecycle:trial-end:${payload.organizationId}:${payload.trialEndsAt}`
        : `email.lifecycle:plan-expiry:${payload.orderId}:${payload.day}`,
      maxAttempts: LIFECYCLE_EMAIL_MAX_ATTEMPTS,
    };
  return {
    name: "email.lifecycle",
    payload,
    availableAt,
    replaceKey: `email.lifecycle:${payload.kind}:${payload.userId}:${payload.organizationId}`,
    queueName: `email.lifecycle:${payload.userId}`,
    maxAttempts: LIFECYCLE_EMAIL_MAX_ATTEMPTS,
  };
}
