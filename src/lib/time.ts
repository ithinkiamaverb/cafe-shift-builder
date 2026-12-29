import { fromZonedTime, toZonedTime, format } from "date-fns-tz";
import { addDays, startOfWeek, format as formatPlain } from "date-fns";

/** Combine a local date (YYYY-MM-DD) + time (HH:MM) in a tz → UTC Date. */
export function localToUtc(dateStr: string, timeStr: string, tz: string): Date {
  return fromZonedTime(`${dateStr}T${timeStr}:00`, tz);
}

/** UTC Date → "YYYY-MM-DD" in the given tz. */
export function utcToLocalDate(d: Date, tz: string): string {
  return format(toZonedTime(d, tz), "yyyy-MM-dd", { timeZone: tz });
}

/** UTC Date → "HH:MM" in the given tz. */
export function utcToLocalTime(d: Date, tz: string): string {
  return format(toZonedTime(d, tz), "HH:mm", { timeZone: tz });
}

/** Monday of the week containing the given local date string. */
export function weekStartOf(dateStr: string): string {
  const monday = startOfWeek(new Date(`${dateStr}T12:00:00`), { weekStartsOn: 1 });
  return formatPlain(monday, "yyyy-MM-dd");
}

/** Shift a YYYY-MM-DD date string by n days. */
export function addDaysStr(dateStr: string, n: number): string {
  return formatPlain(addDays(new Date(`${dateStr}T12:00:00`), n), "yyyy-MM-dd");
}

/**
 * Move a UTC instant by n calendar days, keeping its local wall-clock time.
 * Adding n × 24 h is wrong across a DST change: a 06:30 shift copied over
 * the November fall-back lands at 05:30.
 */
export function addLocalDays(d: Date, n: number, tz: string): Date {
  return localToUtc(addDaysStr(utcToLocalDate(d, tz), n), utcToLocalTime(d, tz), tz);
}

/**
 * The previous `count` same-weekday dates strictly before `today` (a day in
 * progress doesn't count), walking back week by week from `dateStr`. Used for
 * rolling actuals averages: when building 1–2 weeks ahead, near candidates
 * are in the future and are skipped.
 */
export function sameWeekdaySamples(
  dateStr: string,
  todayStr: string,
  count = 5,
  lookbackWeeks = 12,
): string[] {
  const out: string[] = [];
  for (let k = 1; k <= lookbackWeeks && out.length < count; k++) {
    const candidate = addDaysStr(dateStr, -7 * k);
    if (candidate < todayStr) out.push(candidate);
  }
  return out;
}

/** The 7 dates (YYYY-MM-DD) of a week starting at weekStart. */
export function weekDates(weekStart: string): string[] {
  const start = new Date(`${weekStart}T12:00:00`);
  return Array.from({ length: 7 }, (_, i) => formatPlain(addDays(start, i), "yyyy-MM-dd"));
}

/** Paid hours of a shift (end - start - unpaid break). */
export function paidHours(startAt: Date, endAt: Date, breakMin: number): number {
  return Math.max(0, (endAt.getTime() - startAt.getTime()) / 3_600_000 - breakMin / 60);
}

/** Day-of-week 0(Sun)–6(Sat) for a UTC instant in a tz. */
export function localDayOfWeek(d: Date, tz: string): number {
  return toZonedTime(d, tz).getDay();
}

/**
 * A shift's UTC start and end from a local date and two "HH:MM" times. An end at or
 * before the start is the next day (an overnight shift). The shift routes and the
 * shift form both use this, so the form's long-shift warning matches what is saved.
 */
export function shiftSpan(dateStr: string, startTime: string, endTime: string, tz: string): { startAt: Date; endAt: Date } {
  const startAt = localToUtc(dateStr, startTime, tz);
  let endAt = localToUtc(dateStr, endTime, tz);
  if (endAt <= startAt) endAt = new Date(endAt.getTime() + 24 * 3_600_000);
  return { startAt, endAt };
}
