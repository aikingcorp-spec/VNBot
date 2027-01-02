import type { RemoteImagesPreference } from "@rakazo/core";
import { normalizeRemoteImagesPreference, REMOTE_IMAGES_STORAGE_KEY } from "@rakazo/core";
import { createListeners } from "@rakazo/core/listeners";
import * as SecureStore from "expo-secure-store";

export type { RemoteImagesPreference };

let memoryPreference: RemoteImagesPreference | null = null;
const listeners = createListeners();

export function getCachedRemoteImagesEnabled(): boolean {
  return memoryPreference === "on";
}

export async function loadRemoteImagesPreference(): Promise<RemoteImagesPreference> {
  try {
    const stored = await SecureStore.getItemAsync(REMOTE_IMAGES_STORAGE_KEY);
    memoryPreference = normalizeRemoteImagesPreference(stored);
  } catch {
    memoryPreference = memoryPreference ?? "off";
  }
  listeners.emit();
  return memoryPreference;
}

export async function setRemoteImagesPreference(
  preference: RemoteImagesPreference,
): Promise<RemoteImagesPreference> {
  memoryPreference = preference;
  // Paint the switch before SecureStore resolves.
  listeners.emit();
  try {
    await SecureStore.setItemAsync(REMOTE_IMAGES_STORAGE_KEY, preference);
  } catch {}
  return preference;
}

export function subscribeRemoteImages(listener: () => void): () => void {
  return listeners.subscribe(listener);
}
