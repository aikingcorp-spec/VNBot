import { nextRoutineRunDateAcross, translateServerCopy } from "@rakazo/core";
import { routineTimerScheduledFor } from "./routine-coalescing.js";

/**
 * A recurring run that starts this long after its most recent scheduled occurrence is late
 * enough that time-of-day assumptions in its prompt ("morning brief") may no longer hold.
 * Measured from the most recent occurrence, so frequent routines that missed ticks are not flagged.
 */
export const LATE_ROUTINE_RUN_MS = 15 * 60_000;

/**
 * The occurrence a recurring timer run was due at when it started materially late (for
 * example after the host was offline at its scheduled time). Undefined for on-time runs
 * and for any run that is not a recurring timer tick.
 */
export function lateRoutineRunDueAt(
  run: { routineId: string | null; clientNonce: string | null },
  routine: { crons: string[]; timezone: string },
  now: Date,
): Date | undefined {
  if (!run.routineId) return undefined;
  const scheduledFor = routineTimerScheduledFor(run.routineId, run.clientNonce);
  if (!scheduledFor) return undefined;
  return missedRoutineDueAt(scheduledFor, routine, now);
}

export function missedRoutineDueAt(
  scheduledFor: Date,
  routine: { crons: string[]; timezone: string },
  now: Date,
) {
  if (now.getTime() - scheduledFor.getTime() < LATE_ROUTINE_RUN_MS) return undefined;
  const nextAfter = (from: number) =>
    nextRoutineRunDateAcross(
      routine.crons,
      scheduledFor,
      new Date(from),
      routine.timezone,
    )?.getTime() ?? Number.POSITIVE_INFINITY;
  // Occurrences only move forward, so binary search for the most recent one due by
  // `now`: the earliest instant whose next occurrence is after `now`. The step count
  // grows only with the logarithm of the outage length.
  let latest = scheduledFor.getTime();
  if (nextAfter(latest) <= now.getTime()) {
    let after = now.getTime();
    while (after - latest > 1) {
      const middle = Math.floor((latest + after) / 2);
      if (nextAfter(middle) <= now.getTime()) latest = middle;
      else after = middle;
    }
    latest = after;
  }
  if (now.getTime() - latest < LATE_ROUTINE_RUN_MS) return undefined;
  return new Date(latest);
}

function localParts(date: Date, timezone: string): { dayKey: string; clock: string } {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  let year = "";
  let month = "";
  let day = "";
  let hour = "";
  let minute = "";
  for (const part of formatter.formatToParts(date)) {
    if (part.type === "year") year = part.value;
    else if (part.type === "month") month = part.value;
    else if (part.type === "day") day = part.value;
    else if (part.type === "hour") hour = part.value;
    else if (part.type === "minute") minute = part.value;
  }
  const normalizedHour = hour === "24" ? "00" : String(Number(hour));
  return {
    dayKey: `${year}-${month}-${day}`,
    clock: `${normalizedHour}:${minute}`,
  };
}

export const missedCatalog = {
  vi: {
    "Yesterday at {time}": "Hôm qua {time}",
    "Today at {time}": "Hôm nay {time}",
    "{date} at {time}": "{date} lúc {time}",
    "{when}, “{name}” didn’t run because the computer was off. Run it now?":
      "{when} máy tắt nên chưa chạy “{name}”. Chạy bù không?",
    Run: "Chạy",
    Skip: "Bỏ qua",
  },
};
export function missedRoutineQuestion(
  name: string,
  dueAt: Date,
  now: Date,
  timezone: string,
  locale?: string | null,
): string {
  const safeZone = (() => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(dueAt);
      return timezone;
    } catch {
      return "UTC";
    }
  })();
  const due = localParts(dueAt, safeZone);
  const today = localParts(now, safeZone);
  const yesterday = localParts(new Date(now.getTime() - 24 * 60 * 60_000), safeZone);
  const date = `${Number(due.dayKey.slice(8, 10))}/${Number(due.dayKey.slice(5, 7))}`;
  const when = translateServerCopy(
    locale,
    missedCatalog,
    due.dayKey === yesterday.dayKey
      ? "Yesterday at {time}"
      : due.dayKey === today.dayKey
        ? "Today at {time}"
        : "{date} at {time}",
    { date, time: due.clock },
  );
  return translateServerCopy(
    locale,
    missedCatalog,
    "{when}, “{name}” didn’t run because the computer was off. Run it now?",
    { when, name },
  );
}
