/**
 * The places where accounts' programs run. Each takes memory from the one process that works for
 * every shop, so there are never more of them than fit, however many want to start at once.
 */
export class Room {
  private taken = 0;
  private waiting = new Set<() => void>();
  private idle = new Set<() => void>();
  constructor(private places: () => number) {}

  /** Waits for a place; the answer gives it back. One with nothing to do right now makes way. */
  async enter(signal: AbortSignal): Promise<() => void> {
    signal.throwIfAborted();
    if (this.taken >= this.places() || this.waiting.size) {
      const [rest] = this.idle;
      if (rest) {
        this.idle.delete(rest);
        rest();
      }
      await new Promise<void>((resolve, reject) => {
        const turn = () => {
          signal.removeEventListener("abort", gone);
          this.taken++;
          resolve();
        };
        const gone = () => {
          this.waiting.delete(turn);
          reject(signal.reason);
        };
        this.waiting.add(turn);
        signal.addEventListener("abort", gone, { once: true });
      });
    } else this.taken++;
    let left = false;
    return () => {
      if (left) return;
      left = true;
      this.taken--;
      for (const turn of this.waiting) {
        if (this.taken >= this.places()) break;
        this.waiting.delete(turn);
        turn();
      }
    };
  }
  /** `rest` stops a program that waits for its next work: at once when another needs the place. */
  idles(rest: () => void) {
    if (this.waiting.size) rest();
    else this.idle.add(rest);
  }
  works(rest: () => void) {
    this.idle.delete(rest);
  }
}
