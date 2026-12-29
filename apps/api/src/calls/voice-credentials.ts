import { ORPCError } from "@orpc/server";
import {
  isSpeechModelId,
  modelConnectionVoiceSecret,
  OPENAI_COMPATIBLE_VOICE_PROVIDER_ID,
  openAiCompatibleVoiceServer,
  serializeOpenAiCompatibleVoiceSecret,
  voiceCatalogEntry,
} from "@rakazo/adapters";
import { ConnectionSetupError, MIN_VOICE_API_KEY_LENGTH } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";

/**
 * Another server or speech model has its own voices, so saved voice choices cannot carry
 * over. Only self-hosted connections can change either while keeping the credential.
 */
export function voiceChoicesChanged(previousPlaintext: string | undefined, plaintext: string) {
  const previous = previousPlaintext ? openAiCompatibleVoiceServer(previousPlaintext) : undefined;
  if (!previous) return false;
  const next = openAiCompatibleVoiceServer(plaintext);
  return previous.endpoint !== next?.endpoint || previous.ttsModel !== next?.ttsModel;
}

/**
 * The secret to store. Hosted providers keep the bare key, or a marker to use the account's
 * model connection when the provider can and no key was given; a self-hosted server stores
 * its base URL, optional key, and model ids, validated like model connections.
 */
export function voiceCredentialPlaintext(input: {
  provider: string;
  plaintext: string;
  baseUrl?: string;
  sttBaseUrl?: string;
  sttApiKey?: string;
  ttsModel?: string;
  sttModel?: string;
  transcriptionEnabled?: boolean;
  transcriptionVocabulary?: string;
  /** The stored secret for this provider; blank fields keep its key and models. */
  previousPlaintext?: string;
  allowPrivateEndpoint?: boolean;
  /** With no key, the account's model connection to use; omitted uses the preferred one. */
  modelCredentialId?: string;
}): string {
  if (voiceCatalogEntry(input.provider)?.keyless) {
    // The credential row is what selects the provider; it has no key to keep.
    return input.provider;
  }
  if (input.provider !== OPENAI_COMPATIBLE_VOICE_PROVIDER_ID) {
    const entry = voiceCatalogEntry(input.provider);
    const key = input.plaintext.trim();
    if (entry?.modelConnectionOnly) {
      if (key) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Connect this provider using Models settings.",
        });
      }
      return modelConnectionVoiceSecret(input.modelCredentialId);
    }
    if (!key && entry?.modelConnection) {
      return modelConnectionVoiceSecret(input.modelCredentialId);
    }
    if (key.length < MIN_VOICE_API_KEY_LENGTH) {
      throw new ORPCError("BAD_REQUEST", { message: "Enter an API key." });
    }
    return input.plaintext;
  }
  try {
    return serializeOpenAiCompatibleVoiceSecret(
      {
        baseUrl: input.baseUrl ?? "",
        sttBaseUrl: input.sttBaseUrl,
        apiKey: input.plaintext,
        sttApiKey: input.sttApiKey,
        ttsModel: input.ttsModel,
        sttModel: input.sttModel,
        transcriptionEnabled: input.transcriptionEnabled,
        transcriptionVocabulary: input.transcriptionVocabulary,
      },
      input.previousPlaintext,
      { allowPrivate: input.allowPrivateEndpoint },
    );
  } catch (error) {
    if (error instanceof ConnectionSetupError) throw new ClientError("BAD_REQUEST", error.message);
    throw error;
  }
}

/** Empty clears the speech model override. Anything else must be a header-safe model id. */
export function speechModelValue(speechModel: string): string | null {
  const trimmed = speechModel.trim();
  if (!trimmed) return null;
  if (!isSpeechModelId(trimmed)) {
    throw new ORPCError("BAD_REQUEST", { message: "That speech model id is not valid." });
  }
  return trimmed;
}
