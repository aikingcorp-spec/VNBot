// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { createListeners } from "@rakazo/core/listeners";
import { useSyncExternalStore } from "react";

export type RemoteEdition = "free" | "team";

let currentEdition: RemoteEdition | undefined;
const listeners = createListeners();

export function getRemoteEdition(): RemoteEdition | undefined {
  return currentEdition;
}

export function setRemoteEdition(edition: RemoteEdition | undefined): void {
  if (currentEdition === edition) return;
  currentEdition = edition;
  listeners.emit();
}

export function subscribeRemoteEdition(listener: () => void): () => void {
  return listeners.subscribe(listener);
}

export function useRemoteEdition(): RemoteEdition | undefined {
  return useSyncExternalStore(subscribeRemoteEdition, getRemoteEdition, () => undefined);
}
