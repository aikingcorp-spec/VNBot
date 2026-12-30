/** Months between two UTC calendar months, without rounding partial months. */
export function monthsBetween(start: Date, end: Date): number {
  return (
    (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth()
  );
}

/** Always shift from the original anchor, so February does not move a January 31 renewal. */
export function monthlyAnniversary(start: Date, months: number): Date {
  const shifted = new Date(start);
  shifted.setUTCDate(1);
  shifted.setUTCMonth(start.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 0),
  ).getUTCDate();
  shifted.setUTCDate(Math.min(start.getUTCDate(), lastDay));
  return shifted;
}

/** The latest monthly anniversary of start at or before now. */
export function latestMonthlyAnniversary(start: Date, now: Date): Date {
  const months = monthsBetween(start, now);
  const anniversary = monthlyAnniversary(start, months);
  return anniversary <= now ? anniversary : monthlyAnniversary(start, months - 1);
}
