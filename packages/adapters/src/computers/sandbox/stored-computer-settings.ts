import { computerProviderDescriptor } from "../computer-provider-registry.js";
import type { ComputerGrant } from "../sign-in/computer-sign-in.js";

export interface StoredComputerSettings {
  provider: string;
  values: Record<string, string>;
  verifiedWithoutDefault?: true;
  /** Retain other deployment connections for computers already running there. */
  connections?: Record<string, Record<string, string>>;
  /** An account's sign-in to the provider, which stands in for `values`. */
  grant?: ComputerGrant;
  /** Ciphertext identifies a credential version without retaining another plaintext copy. */
  ciphertext?: string;
  /** The account's secret row holding these settings. */
  secretId?: string;
}

export function parseStoredComputerSettings(plaintext: string): StoredComputerSettings | null {
  try {
    const value = JSON.parse(plaintext);
    if (
      typeof value.provider !== "string" ||
      !value.values ||
      typeof value.values !== "object" ||
      Array.isArray(value.values) ||
      Object.values(value.values).some((v) => typeof v !== "string")
    )
      return null;
    const grant = parseGrant(value.grant);
    if (grant === null) return null;
    const descriptor = computerProviderDescriptor(value.provider);
    if (grant && !descriptor.signIn) return null;
    if (!grant) descriptor.verify(value.values);
    const connections: Record<string, Record<string, string>> = {};
    if (value.connections) {
      for (const [id, values] of Object.entries(value.connections)) {
        if (
          !values ||
          typeof values !== "object" ||
          Array.isArray(values) ||
          Object.values(values).some((entry) => typeof entry !== "string")
        )
          return null;
        computerProviderDescriptor(id).verify(values as Record<string, string>);
        connections[id] = values as Record<string, string>;
      }
    }
    return {
      provider: value.provider,
      values: value.values,
      ...(grant ? { grant } : {}),
      ...(value.verifiedWithoutDefault === true ? { verifiedWithoutDefault: true as const } : {}),
      ...(Object.keys(connections).length ? { connections } : {}),
    };
  } catch {
    return null;
  }
}
/** Undefined when absent, null when malformed. */
function parseGrant(value: unknown): ComputerGrant | null | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return null;
  const { accessToken, refreshToken, expiresAt } = value as Record<string, unknown>;
  if (typeof accessToken !== "string") return null;
  if (refreshToken !== undefined && typeof refreshToken !== "string") return null;
  if (expiresAt !== undefined && typeof expiresAt !== "number") return null;
  return {
    accessToken,
    ...(refreshToken ? { refreshToken } : {}),
    ...(expiresAt !== undefined ? { expiresAt } : {}),
  };
}
