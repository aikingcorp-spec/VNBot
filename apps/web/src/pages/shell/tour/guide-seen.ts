/** Which features this person has been shown, on this device. */
export const guideSeenKey = (userId: string, spaceId: string | null | undefined) =>
  `rakazo:guide-seen:${userId}:${spaceId}`;

export function readSeen(key: string): Set<string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(value)) return new Set(value.filter((item) => typeof item === "string"));
  } catch {
    // Restricted storage keeps progress in this visit.
  }
  return new Set();
}

export function markSeen(key: string, id: string) {
  try {
    localStorage.setItem(key, JSON.stringify([...readSeen(key).add(id)]));
  } catch {
    // The list also reads completed tasks from the account.
  }
}

/** Where the first walk stands on this device: null before it, a step's id during it, "1" after. */
export function firstWalk(userId: string | null | undefined, next?: string): string | null {
  const key = `rakazo:tour-offered:${userId}`;
  try {
    if (next) localStorage.setItem(key, next);
    return localStorage.getItem(key);
  } catch {
    // Without storage it would come back on every visit.
    return "1";
  }
}
