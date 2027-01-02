import type { normalizeRunError } from "./run-error.js";

type RunErrorDisplay = {
  /** Primary text shown immediately to the user. */
  headline: string;
  /** True only when Details holds extra information not already visible inline. */
  hasMoreDetails: boolean;
};

/** The headline is VNBot's own plain, translated sentence; a provider's wording stays in Details. */
export function runErrorDisplay(
  error: Pick<ReturnType<typeof normalizeRunError>, "summary" | "details"> | null | undefined,
): RunErrorDisplay | null {
  if (!error) return null;
  return {
    headline: error.summary,
    hasMoreDetails: error.details.trim() !== error.summary.trim(),
  };
}
