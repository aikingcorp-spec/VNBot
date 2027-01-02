import type { ResponseStreamingPreference } from "@rakazo/core";
import {
  normalizeResponseStreamingPreference,
  RESPONSE_STREAMING_STORAGE_KEY,
  responseStreamingEnabled,
} from "@rakazo/core";
import { createListeners } from "@rakazo/core/listeners";
import * as SecureStore from "expo-secure-store";

export type { ResponseStreamingPreference };

let memoryPreference: ResponseStreamingPreference | null = null;
const listeners = createListeners();

export function getCachedResponseStreamingPreference(): ResponseStreamingPreference {
  return memoryPreference ?? "off";
}

export function getCachedResponseStreamingEnabled(): boolean {
  return responseStreamingEnabled(getCachedResponseStreamingPreference());
}

export async function loadResponseStreamingPreference(): Promise<ResponseStreamingPreference> {
  try {
    const stored = await SecureStore.getItemAsync(RESPONSE_STREAMING_STORAGE_KEY);
    memoryPreference = normalizeResponseStreamingPreference(stored);
  } catch {
    memoryPreference = memoryPreference ?? "off";
  }
  listeners.emit();
  return memoryPreference;
}

export async function setResponseStreamingPreference(
  preference: ResponseStreamingPreference,
): Promise<ResponseStreamingPreference> {
  memoryPreference = preference;
  // Paint the switch before SecureStore resolves.
  listeners.emit();
  try {
    await SecureStore.setItemAsync(RESPONSE_STREAMING_STORAGE_KEY, preference);
  } catch {}
  return preference;
}

export function subscribeResponseStreaming(listener: () => void): () => void {
  return listeners.subscribe(listener);
}
