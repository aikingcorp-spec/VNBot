export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Plain text is handled by the caller; malformed HTTP envelopes still get a safe summary.
    return undefined;
  }
}

const DISPLAYED_SECRET_KEY = /(?<![\w-])sk-[A-Za-z0-9_-]{20,}/g;

function redactEmbeddedDiagnostics(literal: string): string {
  if (!literal.includes('\\"')) return literal;
  const decoded = parseJson(literal);
  if (typeof decoded !== "string") return literal;
  const safe = displayedRunErrorDetails(decoded);
  return safe === decoded ? literal : JSON.stringify(safe);
}

export function displayedRunErrorDetails(details: string): string {
  // Gateways can encode a second error envelope inside a JSON string.
  const text = details.includes('\\"')
    ? details.replace(/\\.|"(?:\\.|[^"\\])*"/g, redactEmbeddedDiagnostics)
    : details;
  // A second pass over a masked bearer value must preserve escaped closing quotes.
  return text
    .replace(
      /Headers\.append: (\\?")[\s\S]*?(?:\1 is an invalid header value\.|$)/g,
      "Headers.append: $1[redacted]$1 is an invalid header value.",
    )
    .replace(
      /"(?=[A-Za-z0-9_-]*(?:password|passwd|secret|token|authorization|apikey|api_key|api-key|cookie|credential))([A-Za-z0-9_-]+)"\s*:\s*"(?:\\.|[^"\\])*"/gi,
      '"$1":"[redacted]"',
    )
    .replace(/\bBearer\s+(?:\[redacted\](?=\\+")|[^\s"',;&]+)/gi, "Bearer [redacted]")
    .replace(
      /\b(api[ _-]?key|password|passwd|secret|token|access_token|refresh_token|authorization|cookie|credential)\s*[:=]\s*(?:(?:basic|bearer|digest|token)\s+)?\S+/gi,
      "$1=[redacted]",
    )
    .replace(DISPLAYED_SECRET_KEY, "[redacted]");
}
