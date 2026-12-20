import { i18n } from "@lingui/core";
import { errorHelpUrl, normalizeRunError } from "@rakazo/core";
import { translateRunError } from "@rakazo/i18n/run-error";
import { errorText } from "@rakazo/i18n/user-error";

export { errorCode } from "@rakazo/core";
export {
  authErrorText,
  credentialIssueText,
  errorText,
  voiceAccountErrorText,
} from "@rakazo/i18n/user-error";

/** Keep the documented error code's help link when turning a failure into UI copy. */
export function errorDetails(error: unknown, fallback?: string) {
  return { message: errorText(error, fallback), helpUrl: errorHelpUrl(error) };
}

export type ErrorDetails = ReturnType<typeof errorDetails>;

/** A saved run error as the one-line advice the chat shows for it. */
export function runErrorSummary(error: string): string {
  return normalizeRunError(error, translateRunError, i18n.locale || "en").summary;
}
