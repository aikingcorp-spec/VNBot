// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
// MiB. Keep the previous allowance for a single account. A simulated 25-account child used
// 34 MiB privately while idle. Allow 55 for Node and the SDK, plus 5 each for real traffic.
export const PROGRAM_MB = 60;
export const PERSONAL_MB = 5;
export function cost(shared: boolean) {
  return shared ? PERSONAL_MB : PROGRAM_MB;
}

/** Physical memory is returned only after a listener has stopped or its process has died. */
export class Room {
  private taken = 0;
  private groups = new Map<object, number>();
  private waiting = new Set<() => boolean>();
  private idle: (() => void)[] = [];
  constructor(private places: () => number) {}

  private admit() {
    for (const turn of this.waiting) {
      if (!turn()) {
        this.idle.shift()?.();
        break;
      }
      this.waiting.delete(turn);
    }
  }

  async enter(signal: AbortSignal, group?: object): Promise<() => void> {
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const turn = () => {
        const count = group ? (this.groups.get(group) ?? 0) : 0;
        const extra = cost(count > 0);
        if (this.taken + extra > this.places() * PROGRAM_MB) return false;
        signal.removeEventListener("abort", gone);
        this.taken += extra;
        if (group) this.groups.set(group, count + 1);
        resolve();
        return true;
      };
      const gone = () => {
        this.waiting.delete(turn);
        reject(signal.reason);
        this.admit();
      };
      this.waiting.add(turn);
      signal.addEventListener("abort", gone, { once: true });
      this.admit();
    });
    let left = false;
    return () => {
      if (left) return;
      left = true;
      const count = group ? (this.groups.get(group) ?? 0) : 0;
      if (group) {
        if (count > 1) this.groups.set(group, count - 1);
        else this.groups.delete(group);
      }
      this.taken -= cost(count > 1);
      this.admit();
    };
  }
  /** `rest` stops a program that waits for its next work: at once when another needs the place. */
  idles(rest: () => void) {
    if (this.waiting.size) rest();
    else if (!this.idle.includes(rest)) this.idle.push(rest);
  }
  works(rest: () => void) {
    const index = this.idle.indexOf(rest);
    if (index >= 0) this.idle.splice(index, 1);
  }
}
