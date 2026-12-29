import { createHash } from "node:crypto";
import type { AdapterContext } from "@rakazo/adapter-kit";
export type ExternalAccount = { provider: string; app: string; externalAccountId: string };

export function grantLeaseKey({ provider, app, externalAccountId }: ExternalAccount) {
  const digest = createHash("sha256")
    .update(JSON.stringify([provider, app, externalAccountId]))
    .digest("hex");
  return `app-trigger-grant:${digest}`;
}

export function secretContext(spaceId: string, userId: string): AdapterContext {
  return {
    operationId: `app-trigger:${spaceId}:${userId}`,
    traceId: `app-trigger:${spaceId}:${userId}`,
    spaceId,
    userId,
    signal: new AbortController().signal,
  };
}
