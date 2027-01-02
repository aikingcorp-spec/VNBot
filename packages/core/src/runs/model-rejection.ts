import { asRecord } from "../primitives/records.js";
import { parseJson } from "./run-error-details.js";
export type ModelBackupOutcome = {
  provider: string;
  modelId: string;
  status: "failed" | "skipped";
  reason: string;
};

/** Persist fallback outcomes with the original failure, without changing provider diagnostics. */
export function modelFallbackFailure(primaryError: string, backups: ModelBackupOutcome[]): string {
  return JSON.stringify({ modelFallbackVersion: 1, primaryError, backups });
}

/** Read a persisted fallback failure back into its parts; any other text returns undefined. */
export function parseModelFallbackFailure(
  details: string,
): { primaryError: string; backups: ModelBackupOutcome[] } | undefined {
  const record = recordOrEmpty(parseJson(details.trim()));
  if (
    record.modelFallbackVersion !== 1 ||
    typeof record.primaryError !== "string" ||
    !Array.isArray(record.backups) ||
    record.backups.length === 0
  ) {
    return undefined;
  }
  const backups: ModelBackupOutcome[] = [];
  for (const item of record.backups) {
    const { provider, modelId, reason, status } = recordOrEmpty(item);
    if (
      typeof provider !== "string" ||
      typeof modelId !== "string" ||
      typeof reason !== "string" ||
      (status !== "failed" && status !== "skipped")
    )
      return undefined;
    backups.push({ provider, modelId, status, reason });
  }
  return { primaryError: record.primaryError, backups };
}

/**
 * Provider and gateway wordings for a tool call whose arguments were not valid JSON. The
 * provider rejected the model's own output, so the runtime never received a call it could
 * validate or repair. The runtime also retries a model step that fails this way.
 */
const MALFORMED_TOOL_CALL_ARGUMENTS =
  /^(?:Model returned invalid JSON arguments for (?:function|tool)\b|Invalid JSON arguments for function call\b|invalid function arguments json string\b|Failed to parse (?:tool|function) call arguments\b|Failed to parse function arguments\b)/i;

/** An HTTP status or provider label wrapped around a provider error's own message. */
const PROVIDER_ERROR_PREFIX =
  /^(?:[^\n():]{1,60} (?:API )?error \(\d{3}\):\s*|\d{3}(?:\s*:\s*|\s+))/i;

/** Whether provider details say the model's tool-call arguments were not valid JSON. */
export function isMalformedToolCallArguments(details: string): boolean {
  const text = details.trim().replace(PROVIDER_ERROR_PREFIX, "");
  if (MALFORMED_TOOL_CALL_ARGUMENTS.test(text)) return true;
  const record = recordOrEmpty(parseJson(text));
  const message = recordOrEmpty(record.error).message ?? record.message;
  return typeof message === "string" && MALFORMED_TOOL_CALL_ARGUMENTS.test(message);
}

export const PROVIDER_CONTEXT_OVERFLOW =
  /context[_ -](?:length|size|window)|maximum context|exceeds the model context|prompt is too long|too many (?:tokens|images)|request too large/i;

const EXPLICIT_SIZE_REFUSAL =
  /^(?:context_(?:length|size|window)_(?:exceeded|overflow)|exceed_context_size_error|(?:input|prompt)_too_long|request_too_large|too_many_images)$/i;
const STATUSLESS_CONTEXT_REFUSAL = /^(?:the )?prompt is too long\b/i;
export const PROVIDER_RATE_LIMIT =
  /rate[_ -]limit|too many requests|tokens? per (?:minute|second)|resource[_ ]?exhausted|request limit reached/i;
const PROVIDER_QUOTA_SIGNAL = /\b(?:quota|credits?|billing)\b|insufficient[_ ](?:quota|balance)/i;

export function isOutputLimitParam(value: unknown): boolean {
  return typeof value === "string" && /^max_(?:completion_|output_)?tokens$/.test(value);
}

export function isPausedModelEndpoint(status: number | undefined, message: string | undefined) {
  return status === 409 && /\bendpoint is paused\b/i.test(message ?? "");
}

/** Read request rejection signals without formatting provider metadata or user guidance. */
export function providerRejection(details: string) {
  const parsed = readProviderError(details.trim());
  return {
    status: parsed.status,
    requestLimit: providerRequestLimit(parsed),
    pausedEndpoint: isPausedModelEndpoint(parsed.status, parsed.message),
  };
}

/** A skipped backup never received the request. */
export function modelBillingFailure(
  error: string | null | undefined,
): "primary" | "backup" | undefined {
  if (error) {
    const fallback = parseModelFallbackFailure(error);
    if (providerRejection(fallback?.primaryError ?? error).status === 402) return "primary";
    if (
      fallback?.backups.some(
        (b) => b.status === "failed" && providerRejection(b.reason).status === 402,
      )
    )
      return "backup";
  }
  return undefined;
}

export function providerRequestLimit({
  status,
  message,
  payload,
  record,
}: ReturnType<typeof readProviderError>): "request" | "context" | "output" | undefined {
  if (status === 413) return "request";
  if (status !== undefined && status !== 400 && status !== 422) return undefined;

  const raw = recordOrEmpty(payload.metadata ?? record.metadata).raw;
  const upstream = recordOrEmpty(raw);
  const diagnostics = [payload, upstream, recordOrEmpty(upstream.error)];
  if (diagnostics.some(({ param }) => isOutputLimitParam(param))) return "output";

  const codes = diagnostics
    .flatMap(({ code, type }) => [code, type])
    .filter((value): value is string => typeof value === "string");
  if (codes.some((value) => EXPLICIT_SIZE_REFUSAL.test(value))) return "context";

  const messages = [message, raw, ...diagnostics.map((item) => item.message)].filter(
    (value): value is string => typeof value === "string",
  );
  if (
    messages.some((value) => MALFORMED_TOOL_CALL_ARGUMENTS.test(value)) ||
    [...codes, ...messages].some(
      (value) => PROVIDER_RATE_LIMIT.test(value) || PROVIDER_QUOTA_SIGNAL.test(value),
    )
  )
    return undefined;
  const pattern = status === undefined ? STATUSLESS_CONTEXT_REFUSAL : PROVIDER_CONTEXT_OVERFLOW;
  if (messages.some((value) => pattern.test(value))) return "context";
}

export function readProviderError(trimmed: string) {
  // "429: {...}", "HTTP 503 unavailable", or the model runtime's "<provider> API error (429): {...}".
  const prefix = trimmed.match(
    /^(?:[^\n():]{1,60} API error \((\d{3})\):\s*|(?:HTTP\s+)?(\d{3})(?:\s*:\s*|\s+|$))/i,
  );
  const body = trimmed.slice(prefix?.[0].length ?? 0);
  const record = recordOrEmpty(parseJson(body));
  const error = recordOrEmpty(record.error);
  let payload = Object.keys(error).length ? error : record;
  // Gateways in front of Google pass Google's own error envelope as a JSON string message.
  const wrapped =
    typeof payload.message === "string"
      ? recordOrEmpty(recordOrEmpty(parseJson(payload.message)).error)
      : {};
  if (Object.keys(wrapped).length) payload = wrapped;
  const message = typeof payload.message === "string" ? payload.message : body;
  const status =
    [
      prefix?.[1],
      prefix?.[2],
      record.status,
      record.code,
      error.status,
      payload.status,
      payload.code,
      payload.httpCode,
    ]
      .filter((value) => typeof value === "string" || typeof value === "number")
      .map(Number)
      .find((value) => Number.isInteger(value) && value >= 100 && value <= 599) ??
    // Bedrock names its modeled exception instead of reporting the HTTP status.
    (/^AccessDeniedException\b/.test(trimmed) ? 403 : undefined);
  return { record, payload, message, status };
}

/** Provider JSON can be deeper than the serializer's stack. Keep the rest of the diagnosis. */
export function diagnosticSignal(value: unknown): string {
  try {
    return JSON.stringify(value) ?? "";
  } catch (error) {
    if (error instanceof RangeError) return "";
    throw error;
  }
}

function recordOrEmpty(value: unknown): Record<string, unknown> {
  return asRecord(value) ?? {};
}
