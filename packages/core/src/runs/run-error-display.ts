import type { normalizeRunError } from "./run-error.js";

const GENERIC_PROVIDER_MESSAGE =
  /^(?:unauthorized|forbidden|bad request|not found|internal server error|service unavailable|bad gateway|gateway timeout|too many requests|provider returned error|connection error|request timed out|timed out|timeout|terminated|fetch failed|network error|socket hang up)\.?$/i;

const TRANSPORT_OR_OVERLOAD_MESSAGE =
  /\b(?:ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|ETIMEDOUT|ECONNRESET|UND_ERR_CONNECT_TIMEOUT)\b|overload|over capacity|temporarily unavailable|service unavailable|timed?[_ -]?out|connection refused|connection reset|socket hang up/i;

const INLINE_HEADLINE_MAX_LENGTH = 160;

type RunErrorDisplay = {
  /** Primary text shown immediately to the user. */
  headline: string;
  /** True only when Details holds extra information not already visible inline. */
  hasMoreDetails: boolean;
};

/**
 * Pick the clearest immediate headline for a run error and whether a Details disclosure adds
 * anything beyond what is already visible inline.
 */
export function runErrorDisplay(
  error:
    | Pick<
        ReturnType<typeof normalizeRunError>,
        "summary" | "details" | "providerMessage" | "kind" | "resetAt" | "recovery" | "retryMayHelp"
      >
    | null
    | undefined,
): RunErrorDisplay | null {
  if (!error) return null;
  const raw = error.providerMessage?.replace(/\s+/g, " ").trim() ?? "";
  const isRawEnvelope = /^[[{<]/.test(raw);
  const hasUrl = /https?:\/\//i.test(raw);
  const isMultiLineFallback = !error.providerMessage && error.details.includes("\n");
  const isCleanProviderMessage =
    raw.length > 0 &&
    !isRawEnvelope &&
    !hasUrl &&
    !GENERIC_PROVIDER_MESSAGE.test(raw) &&
    !TRANSPORT_OR_OVERLOAD_MESSAGE.test(raw) &&
    raw.length <= INLINE_HEADLINE_MAX_LENGTH;

  // Promote a clean, specific provider message to the headline when our summary is a generic
  // wrapper (auth, model/access, credit/spending without a reset date, or unclassified errors).
  const preferProviderHeadline =
    isCleanProviderMessage &&
    error.resetAt === undefined &&
    error.retryMayHelp !== true &&
    (error.kind === undefined ||
      error.kind === "auth" ||
      error.kind === "model" ||
      error.kind === "access" ||
      error.kind === "credit" ||
      error.kind === "spending" ||
      error.kind === "key");

  if (preferProviderHeadline) {
    return { headline: raw, hasMoreDetails: false };
  }

  const hasMoreDetails =
    isMultiLineFallback || isRawEnvelope || hasUrl || raw.length > INLINE_HEADLINE_MAX_LENGTH;

  return { headline: error.summary, hasMoreDetails };
}
