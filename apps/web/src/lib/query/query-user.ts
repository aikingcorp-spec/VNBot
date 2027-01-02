import { createListeners } from "@rakazo/core";

let cachedUserId: string | null | undefined;
let pendingSignOut = false;
const listeners = createListeners<string | null>();

/** Current signed-in user id tracked by the query cache, or `undefined` before auth settles. */
export function getQueryUserId(): string | null | undefined {
  return cachedUserId;
}

/** A lazy subscriber sees any pending wipe before it receives the current account. */
export function onQueryUserChange(listener: (userId: string | null) => void): () => void {
  const unsubscribe = listeners.subscribe(listener);
  if (pendingSignOut && cachedUserId) listener(null);
  pendingSignOut = false;
  if (cachedUserId !== undefined) listener(cachedUserId);
  return unsubscribe;
}

/** Records the active user id and notifies subscribers (returns subscriber count). */
export function notifyQueryUserChange(userId: string | null): number {
  cachedUserId = userId;
  if (!userId && !listeners.size) pendingSignOut = true;
  if (!userId && typeof window !== "undefined") {
    try {
      window.localStorage.removeItem("rakazo:billing-open-user");
    } catch {
      // Ignore storage failures in private mode.
    }
  }
  listeners.emit(userId);
  return listeners.size;
}
