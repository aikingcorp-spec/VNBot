import { t } from "@lingui/core/macro";
import type { AiConsentQuery, VoiceCatalogEntry, VoiceStatus } from "@rakazo/contracts";
import { INCLUDED_VOICE } from "@rakazo/contracts";
import { modelBillingFailure } from "@rakazo/core";

/** Never send raw provider diagnostics to speech synthesis. */
export function callFailureSpeech(error: string | null | undefined) {
  switch (modelBillingFailure(error)) {
    case "primary":
      return t`The model couldn't answer. Check your model credits or switch models.`;
    case "backup":
      return t`The backup model couldn't answer. Check its credits or switch models.`;
    default:
      return t`Something went wrong. Try again.`;
  }
}

export function cloudDefaultLabel() {
  return t`Cloud default`;
}

export function includedVoiceOption(status: VoiceStatus | null) {
  return status?.included ? [{ value: INCLUDED_VOICE, label: cloudDefaultLabel() }] : [];
}

export function speechServerOptions(
  choices: VoiceCatalogEntry["speechConnections"],
  selected: string,
) {
  if (!choices?.length && !selected) return [];
  const options = (choices ?? []).map(({ id, label }) => ({
    value: id,
    label: t`${label} (speech only)`,
  }));
  if (selected && !options.some((option) => option.value === selected))
    options.push({ value: selected, label: t`Unavailable connection` });
  return [{ value: "", label: t`Enter a URL` }, ...options];
}

export type VoiceSharingPurpose = "live" | "call" | "synthesize" | "transcribe";

export function voiceSharingQuery(
  purpose: VoiceSharingPurpose,
): Pick<AiConsentQuery, "liveVoice" | "voiceOperation"> {
  if (purpose === "live") return { liveVoice: true };
  if (purpose === "call") return {};
  return { voiceOperation: purpose };
}

function voicePurposeDescription(name: string, purpose: VoiceSharingPurpose) {
  switch (purpose) {
    case "synthesize":
      return t`${name} receives the content you ask to hear and reads it aloud.`;
    case "transcribe":
      return t`${name} receives your recording and turns it into text.`;
    case "live":
      return t`${name} receives your microphone audio and the context needed to respond during the call.`;
    case "call":
      return t`During the call, ${name} may receive your recording to turn it into text or the assistant’s reply to read aloud.`;
  }
}

/** What this use sends now, and that one answer is stored for every voice use of the service. */
export function voiceSharingDescription(name: string, purpose: VoiceSharingPurpose) {
  const covers = t`Allowing also covers recordings, reading aloud and calls with ${name} from now on.`;
  return `${voicePurposeDescription(name, purpose)} ${covers}`;
}

export function liveBackupDisclosure() {
  return t`If the main voice service can’t connect, this backup receives your audio and call context. You can decline and still call.`;
}
