import type { AgentImportErrorReason } from "@rakazo/contracts";
import { MEMORY_INDEX_PATH } from "@rakazo/contracts";
import { ClientError, isAbortError, isTimeoutError } from "@rakazo/core";
import { isUniqueViolation } from "@rakazo/db";

export class AgentImportRefusal extends ClientError {
  constructor(
    kind: "BAD_REQUEST" | "CONFLICT" | "NOT_FOUND" | "PRECONDITION_FAILED",
    message: string,
    readonly data: { reason: AgentImportErrorReason; provider?: string; botId?: string },
  ) {
    super(kind, message);
  }
}

/** The provider's own error text is never passed on: it can echo details of the request. */
export function keyCheckFailure(error: unknown, providerName: string) {
  if (signalAborted(error)) return error;
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  const reason: AgentImportErrorReason = message.includes("rejected")
    ? "key_rejected"
    : message.includes("could not verify")
      ? "key_unverified"
      : "key_check_failed";
  return new AgentImportRefusal(
    "BAD_REQUEST",
    `The ${providerName} API key could not be connected.`,
    {
      reason,
      provider: providerName,
    },
  );
}

function signalAborted(error: unknown): boolean {
  return isAbortError(error) || isTimeoutError(error);
}

export function refused(
  code: "BAD_REQUEST" | "CONFLICT" | "NOT_FOUND" | "PRECONDITION_FAILED",
  reason: AgentImportErrorReason,
  message: string,
  botId?: string,
) {
  return new AgentImportRefusal(code, message, botId ? { reason, botId } : { reason });
}

export function conflict(message: string) {
  return (error: unknown): never => {
    if (isUniqueViolation(error)) throw refused("CONFLICT", "name_just_taken", message);
    throw error;
  };
}

export function freeSlug(slug: string, used: Set<string>): string {
  let candidate = slug;
  for (let n = 2; used.has(candidate); n += 1) {
    const tail = `-${n}`;
    candidate = `${slug.slice(0, 64 - tail.length)}${tail}`;
  }
  used.add(candidate);
  return candidate;
}

/** Daily logs and other notes first (in plan order, oldest first), then USER.md, then MEMORY.md. */
export function curatedRank(path: string): number {
  return path === MEMORY_INDEX_PATH ? 2 : path === "USER.md" ? 1 : 0;
}
