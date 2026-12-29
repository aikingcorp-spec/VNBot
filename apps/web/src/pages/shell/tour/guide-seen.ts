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
