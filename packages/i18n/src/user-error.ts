import { i18n } from "@lingui/core";
import { ph, t } from "@lingui/core/macro";
import {
  COMPUTER_RECOVERY_REQUIRED_ERROR,
  COMPUTER_RUNNING_ERROR,
  CONNECTOR_AUTH_UNAVAILABLE,
  EMAIL_INVITE_UNAVAILABLE,
  EMAIL_NOT_INVITED,
  HOST_COMPUTER_PERMISSION_DENIED,
  IDENTITY_EXCHANGE_REJECTED,
  IDENTITY_EXCHANGE_UNAVAILABLE,
  isVoiceAccountErrorCode,
  MCP_CURRENT_SPACE_REQUIRED,
  MCP_OAUTH_CLIENT_REQUIRED,
  REMOTE_DEVICE_CONFLICT,
  REMOTE_DEVICE_REVOKED,
} from "@rakazo/contracts";
import type { CredentialField } from "@rakazo/core";
import {
  authErrorMessage,
  CALL_NOT_RINGING_ERROR,
  errorCode,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  MODEL_IMAGE_INPUT_ERROR,
  MODEL_IMAGE_INPUT_UNKNOWN,
  userErrorMessage,
} from "@rakazo/core";
import { translateRunError } from "@rakazo/i18n/run-error";
import { translateServerRefusal } from "./errors/server-refusals.js";

/** Refusals the server words in English, by that wording. */
const SERVER_REFUSALS: Record<string, () => string> = {
  "You can't erase this computer.": () => t`You can't erase this computer.`,
  "Anyone can register at this email provider. Use only your exact sender address.": () =>
    t`Anyone can register at this email provider. Use only your exact sender address.`,
  "Invalid or expired authorization state.": () =>
    t`This sign-in link has expired. Connect the account again.`,
  "This trigger account is being updated. Try again.": () =>
    t`This account is being updated. Try again.`,
};

/** Text for a failure: human messages pass through; network and implementation detail become copy. */
export function errorText(error: unknown, fallback?: string, source?: "provider"): string {
  const message =
    typeof error === "string"
      ? error
      : error && typeof error === "object" && "message" in error
        ? error.message
        : undefined;
  const code =
    errorCode(error) ??
    (error && typeof error === "object" && "kind" in error ? error.kind : undefined);
  if (
    typeof message === "string" &&
    message.startsWith("Private model endpoints need MCP_ALLOW_PRIVATE_ENDPOINT=")
  )
    return t`This private model server is blocked. Ask your administrator to allow the connection.`;
  if (
    typeof message === "string" &&
    message.startsWith("Could not read the deployment environment file")
  )
    return t`VNBot cannot read the update settings. Ask your server administrator to check access.`;
  if (isBillingUnavailable(error)) return t`Billing is not available yet`;
  if (code === "PHONE_ACCOUNT_MISSING") {
    if (i18n.locale?.startsWith("vi") && typeof message === "string") return message;
    return t`No account uses this phone number. Enter a different number.`;
  }
  if (code === "PHONE_DELIVERY_UNAVAILABLE")
    return t`Cannot send a code right now. Try again later.`;
  if (code === "PHONE_NETWORK_DAILY_LIMIT")
    return t`This network has reached its daily code limit. Try tomorrow or use another network.`;
  if (code === "PHONE_NUMBER_INVALID") return t`Enter a valid phone number.`;
  if (code === HOST_COMPUTER_PERMISSION_DENIED)
    return t`This computer has not given bots access. In the desktop app, open Settings → Bot computer and turn on “Let bots use this computer”.`;
  if (typeof message === "string" && message.trim() === MODEL_IMAGE_INPUT_ERROR)
    return t`This model cannot read images. Choose a model that supports images.`;
  if (typeof message === "string" && message.trim() === MODEL_IMAGE_INPUT_UNKNOWN)
    return t`Image input is not configured for this model.`;
  if (typeof message === "string" && message.trim() === CALL_NOT_RINGING_ERROR)
    return t`This call is no longer ringing.`;
  if (typeof message === "string" && message.trim() === COMPUTER_RECOVERY_REQUIRED_ERROR)
    return translateRunError(COMPUTER_RECOVERY_REQUIRED_ERROR);
  const known = typeof message === "string" ? SERVER_REFUSALS[message.trim()]?.() : undefined;
  if (known) return known;
  if (errorCode(error) === CONNECTOR_AUTH_UNAVAILABLE)
    return t`This app needs its own sign-in setup to connect.`;
  if (errorCode(error) === MCP_OAUTH_CLIENT_REQUIRED) return t`Needs an OAuth client ID`;
  if (code === MCP_CURRENT_SPACE_REQUIRED) return t`Include the current space.`;
  if (errorCode(error) === COMPUTER_RUNNING_ERROR) return t`Stop the computer first.`;
  if (code === "INVALID_EMAIL") return credentialIssueText("email");
  const data = error && typeof error === "object" && "data" in error ? error.data : undefined;
  const kind =
    code === "BAD_REQUEST" && data && typeof data === "object" && "kind" in data ? data.kind : code;
  const refusal = data && typeof data === "object" && "kind" in data ? data.kind : code;
  switch (refusal) {
    case "GROUP_DELETE_FORBIDDEN":
      return t`Ask the group creator or a Space owner to delete the group or clear its history.`;
    case "COMPUTER_OWNER_REQUIRED":
      return t`Ask the computer owner or a Space owner to do this.`;
    case "COMPUTER_CHANGED":
      return t`The computer changed. Refresh its status and try again.`;
    case "COMPUTER_WAKE_UNAVAILABLE":
      return t`This computer cannot stay awake on a timer. Check its status or choose another computer.`;
    case "COMPUTER_ALLOWANCE_EXHAUSTED":
      return t`Computer time has run out. Ask a Space owner to check usage.`;
    case "COMPUTER_IN_USE":
      return t`The computer is in use. Wait for it to finish and try again.`;
    case "COMPUTER_REPAIR_UNAVAILABLE":
      return t`This action is unavailable on this computer. Check its status or ask the owner for help.`;
    case "COMPUTER_NO_VERSIONS":
      return t`Earlier versions are not kept for this computer.`;
    case "COMPUTER_NEEDS_RECOVERY":
      return t`Recover the computer before restarting it.`;
    case "CHAT_ALREADY_LINKED":
      return t`This bot already has a linked chat. Unlink it in Settings first.`;
    case "APP_ACCESS_REQUIRED":
      return t`This bot needs access to the app. Ask the person who manages the app to give it access.`;
    case "TRIGGER_UNAVAILABLE":
      return t`This app is unavailable. Choose another app or ask the administrator to enable it.`;
    case "TRIGGER_ACCOUNT_MISSING":
      return t`Reconnect the app account and select it again.`;
    case "TRIGGER_CREATOR_REQUIRED":
      return t`Ask the bot creator to add this trigger to the routine.`;
    case "APPROVAL_RULE_INVALID":
      return t`Check the command and enter a valid rule.`;
    case "APPROVAL_EACH_TIME":
      return t`This action needs approval each time. Choose Ask or Block.`;
    case "APPROVAL_POLICY":
      return t`Your organization restricts this setting. Choose Ask or contact an administrator.`;
    case "APPROVAL_RULES_CHANGED":
      return t`Approval rules changed. Reload them and try again.`;
    case "EMAIL_SAVE_DISABLED":
      return t`Saving recipients is off. Approve this email once instead.`;
    case "LIST_SHARING_OWNER_REQUIRED":
      return t`Ask a Space owner to share this list outside the Space.`;
  }
  const voice = voiceAccountErrorText(error);
  if (voice) return voice;
  switch (kind) {
    case "meeting_key_invalid":
      return t`Check your API key.`;
    case "meeting_region":
      return t`Choose the region shown in your account.`;
    case "meeting_credit_exhausted":
      return t`Top up your meeting account and try again.`;
    case "meeting_rate_limited":
      return t`Too many requests. Try again shortly.`;
    case "meeting_check_unavailable":
      return t`Could not check the connection. Try again shortly.`;
    case "credit":
      return t`The service has run out of credit.`;
    case "rate":
    case "TOO_MANY_REQUESTS":
      return t`Too many requests. Try again later.`;
    case "key":
      return t`The API key is invalid. Check the connection.`;
    case "timeout":
      return t`The service took too long to respond. Try again.`;
    case "access":
      return t`This connection needs more permissions.`;
  }
  if (source === "provider") return fallback ?? t`Something went wrong. Try again.`;
  const refused = typeof message === "string" ? translateServerRefusal(message) : undefined;
  if (refused) return refused;
  const generic = fallback ?? t`Something went wrong. Try again.`;
  return userErrorMessage(error, { fallback: generic, offline: t`Could not reach the server` });
}

/** Billing routes report an unavailable deployment by message alone. */
export function isBillingUnavailable(error: unknown): boolean {
  const message =
    typeof error === "string"
      ? error
      : error && typeof error === "object" && "message" in error
        ? error.message
        : undefined;
  if (typeof message !== "string") return false;
  const text = message.trim();
  return text === "Billing is not enabled" || text === "Prepaid billing is not enabled";
}

/** Text for an error or `/api/voice` body whose code says the voice account needs attention. */
export function voiceAccountErrorText(error: unknown): string | undefined {
  const data = error && typeof error === "object" && "data" in error ? error.data : undefined;
  const code = errorCode(error);
  const reason =
    !isVoiceAccountErrorCode(code) && data && typeof data === "object" && "kind" in data
      ? data.kind
      : code;
  switch (reason) {
    case "VOICE_SETTINGS_CHANGED":
      return t`Your voice settings changed. Start a new call.`;
    case "VOICE_SIGN_IN_REQUIRED":
      return t`Sign in to ChatGPT again in Models settings, then call again.`;
    case "VOICE_TIME_EXHAUSTED":
      return t`Your ChatGPT plan has no voice time left. Try later or choose another call model in Voice settings.`;
    case "VOICE_MODEL_REFUSED":
      return t`This call model is unavailable. Choose another model in Voice settings.`;
    case "VOICE_MODEL_REQUIRED":
      return t`Choose a call model in Voice settings and try again.`;
    case "VOICE_CHOICE_REQUIRED":
      return t`Choose an available voice in Voice settings.`;
    case "VOICE_ACCOUNT_REQUIRED":
      return t`Connect an account that supports voice in Models settings.`;
    case "VOICE_CONTROL_REQUIRES_ACCOUNT":
      return t`Choose your ChatGPT plan under Account voice to control apps.`;
    case "VOICE_CONSENT_REQUIRED":
      return t`Review audio sharing in Voice settings before calling.`;
    case "VOICE_RATE_LIMITED":
      return t`Too many calls. Wait a moment and try again.`;
    case "VOICE_RESTARTING":
      return t`VNBot is restarting. Wait a moment and call again.`;
    case "VOICE_UNAVAILABLE":
      return t`Voice connection failed. Check Voice settings and try again.`;
    case "VOICE_SCREEN_UNAVAILABLE":
      return t`Check screen control permissions and share the window again.`;
    case "VOICE_SCREEN_PRIVATE":
      return t`Choose a different window without private information and share it again.`;
    case "VOICE_DURATION_LIMIT":
      return t`The call reached its time limit. Start a new call.`;
    case "VOICE_CHECK_CHAT":
      return t`The call ended. Check the chat before calling again.`;
    case "VOICE_TASK_LIMIT":
      return t`The call reached its task limit. Start a new call.`;
    case "VOICE_AUDIO_BLOCKED":
      return t`Allow audio for this site and try again.`;
    case "VOICE_MIC_REQUIRED":
      return t`Allow microphone access and try again.`;
    case "VOICE_OUT_OF_CREDIT":
      return t`Your voice provider account is out of credit. Top it up there or choose another voice in Settings.`;
    case "VOICE_KEY_REJECTED":
      return t`Check your voice API key in Settings and try again.`;
  }
}

/** A socket or WebRTC failure can contain arbitrary provider or browser text. */
export function liveVoiceErrorText(error: unknown): string {
  return (
    voiceAccountErrorText(error) ?? t`Voice connection failed. Check Voice settings and try again.`
  );
}

export function credentialIssueText(field: CredentialField): string {
  return field === "email" ? t`Enter a valid email` : t`Enter a password`;
}

/** Text for a failed auth client result or response body (`{ code, message }`). */
export function authErrorText(body: unknown, fallback: string): string {
  const code = errorCode(body);
  if (code === "SSO_UNAVAILABLE") return t`SSO is temporarily unavailable. Try again.`;
  if (code === "account_not_linked")
    return t`This email already has an account. Sign in the way you did before, then link this sign-in method in settings.`;
  if (code === "email_does_not_match") return t`Use an account with the same email address`;
  if (code === "ACCOUNT_DEACTIVATED") return t`This account is deactivated`;
  if (code === "REGISTRATION_CLOSED") return t`Registration is closed`;
  if (code === "EMAIL_NOT_ALLOWED") return t`Email is not allowed to register`;
  if (code === "EMAIL_NOT_AVAILABLE") return t`Email is not available`;
  if (code === "INVALID_EMAIL") return credentialIssueText("email");
  if (code === "EMAIL_VERIFICATION_REQUIRED" || code === "unable_to_link_account")
    return t`Email verification required`;
  if (code === "REAUTHENTICATION_REQUIRED") return t`Sign in again`;
  if (code === "PASSWORD_AUTH_DISABLED") return t`Password sign-in is turned off on this server`;
  if (code === "PASSWORD_COMPROMISED")
    return t`This password appeared in a data breach. Choose another.`;
  if (code === "PASSWORD_TOO_SHORT") {
    const min =
      body &&
      typeof body === "object" &&
      "minLength" in body &&
      typeof body.minLength === "number" &&
      Number.isInteger(body.minLength) &&
      body.minLength > 0
        ? body.minLength
        : MIN_PASSWORD_LENGTH;
    return t`Password must be at least ${ph({ min })} characters`;
  }
  if (code === "PASSWORD_TOO_LONG")
    return t`Password must be ${ph({ max: MAX_PASSWORD_LENGTH })} characters or fewer`;
  if (code === "EMAIL_DELETION_UNAVAILABLE") return t`Could not continue`;
  if (code === EMAIL_NOT_INVITED) return t`This email is not approved for VNBot yet`;
  if (code === EMAIL_INVITE_UNAVAILABLE || code === IDENTITY_EXCHANGE_UNAVAILABLE)
    return `${t`Could not finish sign-in`}. ${t`Please try again.`}`;
  if (code === "EMAIL_DELIVERY_UNAVAILABLE")
    return t`Cannot send a code right now. Try again later.`;
  if (code === REMOTE_DEVICE_CONFLICT || code === REMOTE_DEVICE_REVOKED)
    return `${t`Could not finish sign-in`}. ${t`Contact support`}.`;
  if (code === IDENTITY_EXCHANGE_REJECTED)
    return `${t`Could not finish sign-in`}. ${t`Request a new code`}.`;
  if (code === "INVALID_EMAIL") return credentialIssueText("email");
  if (code === "INVALID_OTP") return t`Invalid code`;
  if (code === "OTP_EXPIRED" || code === "TOO_MANY_ATTEMPTS") return t`Request a new code`;
  const status = body && typeof body === "object" && "status" in body ? body.status : undefined;
  if (code === "TOO_MANY_REQUESTS" || status === 429) {
    return t`Too many attempts. Try again in a few minutes.`;
  }
  return authErrorMessage(body, {
    fallback,
    email: credentialIssueText("email"),
    password: credentialIssueText("password"),
  });
}
