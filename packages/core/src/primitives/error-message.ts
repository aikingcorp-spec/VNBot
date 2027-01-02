/** The message carried by an Error, or `fallback` (defaulting to `String(error)`). */
export function errorMessage(error: unknown, fallback?: string): string {
  if (error instanceof Error) return error.message || fallback || "";
  return fallback ?? String(error);
}
