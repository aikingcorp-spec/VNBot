import { createListeners } from "@rakazo/core";
import { publishSignedInUser, watchOtherTabs } from "./signed-in-user";

/**
 * Lightweight bridge so entry modules (app shell, auth, updates) do not statically pull in
 * `call-session`, `call-activity`, or `CallCard` before any voice feature is used.
 */
interface CallRuntimeHooks {
  voiceWorkInProgress?: () => boolean;
  endCallSignedOut?: () => void;
  endCallBeforeSignOut?: () => Promise<void>;
}

const hooks: CallRuntimeHooks = {};
let activeCall = false;
const activeCallListeners = createListeners();
let identity: string | null | undefined;
let leaving = false;
let sessionChangedHere = false;

export function registerCallRuntimeHooks(next: CallRuntimeHooks): void {
  Object.assign(hooks, next);
}

export function setActiveCall(active: boolean): void {
  if (activeCall === active) return;
  activeCall = active;
  activeCallListeners.emit();
}

export function hasActiveCall(): boolean {
  return activeCall;
}

export function subscribeActiveCall(listener: () => void): () => void {
  return activeCallListeners.subscribe(listener);
}

export function voiceWorkInProgress(): boolean {
  return hooks.voiceWorkInProgress ? hooks.voiceWorkInProgress() : activeCall;
}

/** A changed session reloads even when the user has not opened a call in this tab. */
export function syncCallIdentity(userId: string | null): void {
  const previous = identity;
  if (previous === userId) return;
  identity = userId;
  publishSignedInUser(userId);
  if (typeof previous === "string") reloadForNewSession();
  else if (userId !== null) watchOtherTabs(() => identity, reloadForNewSession);
}

function reloadForNewSession(): void {
  hooks.endCallSignedOut?.();
  sessionChangedHere = true;
  if (leaving) return;
  leaving = true;
  window.location.reload();
}

export const callIdentity = () => identity;
export const isLeavingSession = () => leaving;
export const sessionChangedUnderPage = () => sessionChangedHere;

export function endCallBeforeSignOut(): Promise<void> {
  leaving = true;
  return hooks.endCallBeforeSignOut?.() ?? Promise.resolve();
}

export function forgetSignedInUser(): void {
  identity = null;
  publishSignedInUser(null);
}
