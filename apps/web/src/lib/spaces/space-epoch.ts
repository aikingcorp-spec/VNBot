import { createListeners } from "@rakazo/core";
import { useSyncExternalStore } from "react";

/**
 * Switching spaces in place: the shell is keyed by this counter, so a switch
 * throws away every piece of the previous space's state, as a reload would,
 * without reloading the page.
 */
let epoch = 0;
const listeners = createListeners();

export function useSpaceEpoch(): number {
  return useSyncExternalStore(listeners.subscribe, () => epoch);
}

export function advanceSpaceEpoch() {
  epoch += 1;
  listeners.emit();
}
