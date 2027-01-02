import type { z } from "zod";
import { parseJsonText } from "../webhooks/oidc-push-verifier.js";

export function parseStoreBillingConfig<T>(
  raw: string | undefined,
  schema: z.ZodType<T>,
  errorMessage: string,
): T | undefined {
  if (!raw?.trim()) return undefined;
  const parsed = schema.safeParse(parseJsonText(raw));
  if (!parsed.success) throw new Error(errorMessage);
  return parsed.data;
}
