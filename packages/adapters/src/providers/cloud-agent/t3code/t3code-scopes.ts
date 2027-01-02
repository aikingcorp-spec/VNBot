export const OPERATE_SCOPE = "orchestration:operate";
export const READ_SCOPE = "orchestration:read";

export function readOnlyCodingGrant(scope: string | undefined) {
  const scopes = scope?.split(/\s+/);
  return Boolean(scopes?.includes(READ_SCOPE) && !scopes.includes(OPERATE_SCOPE));
}
