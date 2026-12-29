import { paidHours, utcToLocalDate, utcToLocalTime, localDayOfWeek } from "@/lib/time";

export type WarningType =
  | "time_off"
  | "unavailable"
  | "double_booking"
  | "overtime"
  | "max_hours"
  | "consecutive_days"
  | "untagged"
  | "shift_length";

export interface ShiftWarning {
  type: WarningType;
  severity: "warn" | "red";
  message: string;
}

export interface GuardrailShift {
  id: string;
  employeeId: string | null;
  startAt: Date;
  endAt: Date;
  breakMin: number;
}

export interface TimeOffEntry {
  startDate: string; // YYYY-MM-DD (location-local)
  endDate: string;
  startTime: string | null; // HH:MM, null = all day
  endTime: string | null;
  status: "approved" | "pending" | "declined";
}

export interface AvailabilityEntry {
  dayOfWeek: number | null; // 0(Sun)–6(Sat); null = date-range rule
  startDate: string | null;
  endDate: string | null;
  startTime: string | null; // null = all day
  endTime: string | null;
  type: "available" | "unavailable" | "preferred";
}

export interface GuardrailContext {
  timezone: string;
  /** All of this employee's shifts in the same week, across ALL areas/locations (excluding the shift itself). */
  otherShifts: GuardrailShift[];
  /**
   * The employee's shifts in a wider window (±1 week) for consecutive-day
   * detection across week boundaries. Optional; defaults to otherShifts.
   */
  surroundingShifts?: GuardrailShift[];
  timeOff: TimeOffEntry[];
  availability: AvailabilityEntry[];
  maxHoursPerWeek: number | null;
  /** Is the employee tagged to the work area being scheduled? */
  taggedToArea: boolean;
  employeeName: string;
  otWarnHours?: number; // default 38
  otRedHours?: number; // default 40
}

function addDaysISO(dateStr: string, n: number): string {
  const d = new Date(`${dateStr}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function timesOverlap(
  aStart: string | null,
  aEnd: string | null,
  bStart: string,
  bEnd: string,
): boolean {
  if (aStart === null || aEnd === null) return true; // all-day entry
  return aStart < bEnd && bStart < aEnd;
}

/** Each local date a shift touches, with the shift's local time window on that date. */
function shiftLocalDays(
  shift: GuardrailShift,
  tz: string,
): Array<{ date: string; start: string; end: string }> {
  const startDate = utcToLocalDate(shift.startAt, tz);
  const endDate = utcToLocalDate(shift.endAt, tz);
  const startTime = utcToLocalTime(shift.startAt, tz);
  const endTime = utcToLocalTime(shift.endAt, tz);
  if (startDate === endDate) return [{ date: startDate, start: startTime, end: endTime }];
  // overnight shift: split at midnight
  return [
    { date: startDate, start: startTime, end: "24:00" },
    { date: endDate, start: "00:00", end: endTime },
  ];
}

export function evaluateShift(
  shift: GuardrailShift,
  ctx: GuardrailContext,
): ShiftWarning[] {
  const warnings: ShiftWarning[] = [];
  if (!shift.employeeId) return warnings; // open shifts have no person-level conflicts

  const days = shiftLocalDays(shift, ctx.timezone);

  // 1. Time-off conflicts: approved = red, pending request = warn, declined = ignored.
  //    One warning at most; approved outranks pending.
  let timeOffWarning: ShiftWarning | null = null;
  for (const t of ctx.timeOff) {
    if (t.status === "declined") continue;
    const hit = days.some(
      (d) => d.date >= t.startDate && d.date <= t.endDate && timesOverlap(t.startTime, t.endTime, d.start, d.end),
    );
    if (!hit) continue;
    const range = `${t.startDate}${t.endDate !== t.startDate ? `–${t.endDate}` : ""}`;
    if (t.status === "approved") {
      timeOffWarning = { type: "time_off", severity: "red", message: `${ctx.employeeName} has approved time off ${range}` };
      break;
    }
    timeOffWarning ??= {
      type: "time_off",
      severity: "warn",
      message: `${ctx.employeeName} has requested time off ${range} (pending)`,
    };
  }
  if (timeOffWarning) warnings.push(timeOffWarning);

  // 2. Availability conflicts (unavailable windows)
  for (const a of ctx.availability) {
    if (a.type !== "unavailable") continue;
    for (const d of days) {
      const dow = new Date(`${d.date}T12:00:00`).getDay();
      const dowMatch = a.dayOfWeek !== null && a.dayOfWeek === dow;
      const rangeMatch =
        a.dayOfWeek === null &&
        a.startDate !== null &&
        a.endDate !== null &&
        d.date >= a.startDate &&
        d.date <= a.endDate;
      if ((dowMatch || rangeMatch) && timesOverlap(a.startTime, a.endTime, d.start, d.end)) {
        warnings.push({
          type: "unavailable",
          severity: "warn",
          message: `${ctx.employeeName} is marked unavailable ${a.startTime && a.endTime ? `${a.startTime}–${a.endTime}` : "all day"}${a.dayOfWeek !== null ? ` on ${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][a.dayOfWeek]}s` : ""}`,
        });
        break;
      }
    }
    if (warnings.some((w) => w.type === "unavailable")) break;
  }

  // 2b. Outside Square availability: someone who has set availability windows
  //     can only work inside them (Square's model). People with none set get
  //     no warning here — the Availability page flags them instead.
  const windows = ctx.availability.filter((a) => a.type === "available");
  if (windows.length > 0 && !warnings.some((w) => w.type === "unavailable")) {
    for (const d of days) {
      const dow = new Date(`${d.date}T12:00:00`).getDay();
      const today = windows.filter(
        (a) =>
          (a.dayOfWeek !== null && a.dayOfWeek === dow) ||
          (a.dayOfWeek === null && a.startDate !== null && a.endDate !== null && d.date >= a.startDate && d.date <= a.endDate),
      );
      const covered = today.some(
        (a) => a.startTime === null || a.endTime === null || (a.startTime <= d.start && d.end <= a.endTime),
      );
      if (!covered) {
        const dayName = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dow];
        warnings.push({
          type: "unavailable",
          severity: "warn",
          message:
            today.length === 0
              ? `${ctx.employeeName} is not available on ${dayName}s (per Square)`
              : `${ctx.employeeName} is only available ${today.map((a) => `${a.startTime}–${a.endTime}`).join(", ")} on ${dayName}s (per Square)`,
        });
        break;
      }
    }
  }

  // 3. Double-booking (across areas and locations)
  for (const other of ctx.otherShifts) {
    if (other.id === shift.id) continue;
    if (other.startAt < shift.endAt && shift.startAt < other.endAt) {
      warnings.push({
        type: "double_booking",
        severity: "red",
        message: `${ctx.employeeName} is already scheduled ${utcToLocalTime(other.startAt, ctx.timezone)}–${utcToLocalTime(other.endAt, ctx.timezone)} (${utcToLocalDate(other.startAt, ctx.timezone)})`,
      });
      break;
    }
  }

  // 4 & 5. Weekly hours: overtime + per-employee max
  const otWarn = ctx.otWarnHours ?? 38;
  const otRed = ctx.otRedHours ?? 40;
  const totalHours =
    paidHours(shift.startAt, shift.endAt, shift.breakMin) +
    ctx.otherShifts
      .filter((s) => s.id !== shift.id)
      .reduce((sum, s) => sum + paidHours(s.startAt, s.endAt, s.breakMin), 0);

  if (totalHours > otRed) {
    warnings.push({
      type: "overtime",
      severity: "red",
      message: `${ctx.employeeName} is scheduled ${totalHours.toFixed(1)}h this week (overtime above ${otRed}h)`,
    });
  } else if (totalHours >= otWarn) {
    warnings.push({
      type: "overtime",
      severity: "warn",
      message: `${ctx.employeeName} is at ${totalHours.toFixed(1)}h this week (approaching ${otRed}h overtime)`,
    });
  }

  if (ctx.maxHoursPerWeek !== null && totalHours > ctx.maxHoursPerWeek) {
    warnings.push({
      type: "max_hours",
      severity: "warn",
      message: `${ctx.employeeName} exceeds their ${ctx.maxHoursPerWeek}h/week limit (${totalHours.toFixed(1)}h scheduled)`,
    });
  }

  // 6. Too many consecutive scheduled days (6 = warn, 7+ = red)
  const surrounding = ctx.surroundingShifts ?? ctx.otherShifts;
  const workedDates = new Set<string>([
    ...days.map((d) => d.date),
    ...surrounding.flatMap((s) => shiftLocalDays(s, ctx.timezone).map((d) => d.date)),
  ]);
  const shiftDate = days[0].date;
  let run = 1;
  for (let i = 1; workedDates.has(addDaysISO(shiftDate, -i)); i++) run++;
  for (let i = 1; workedDates.has(addDaysISO(shiftDate, i)); i++) run++;
  if (run >= 7) {
    warnings.push({
      type: "consecutive_days",
      severity: "red",
      message: `${ctx.employeeName} is scheduled ${run} days in a row`,
    });
  } else if (run >= 6) {
    warnings.push({
      type: "consecutive_days",
      severity: "warn",
      message: `${ctx.employeeName} is scheduled ${run} days in a row`,
    });
  }

  // 7. Wrong area tag — soft warning
  if (!ctx.taggedToArea) {
    warnings.push({
      type: "untagged",
      severity: "warn",
      message: `${ctx.employeeName} is not tagged to this work area`,
    });
  }

  return warnings;
}

/** A shift longer than this (clock time, breaks included) is almost always a mistyped time. */
export const MAX_SHIFT_HOURS = 12;

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function shortTime(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h < 12 ? "a" : "p";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? `:${String(m).padStart(2, "0")}` : ""}${suffix}`;
}

export function shiftLengthWarning(
  shift: Pick<GuardrailShift, "startAt" | "endAt">,
  tz: string,
): ShiftWarning | null {
  const hours = (shift.endAt.getTime() - shift.startAt.getTime()) / 3_600_000;
  const startDate = utcToLocalDate(shift.startAt, tz);
  const endDate = utcToLocalDate(shift.endAt, tz);
  const endsAtMidnight = utcToLocalTime(shift.endAt, tz) === "00:00" && hours <= 24;
  const pastMidnight = startDate !== endDate && !endsAtMidnight;
  if (hours <= MAX_SHIFT_HOURS && !pastMidnight) return null;
  const [, sm, sd] = startDate.split("-").map(Number);
  const startDow = DOW[localDayOfWeek(shift.startAt, tz)];
  const endDow = DOW[localDayOfWeek(shift.endAt, tz)];
  const from = `${startDow} ${sm}/${sd} ${shortTime(utcToLocalTime(shift.startAt, tz))}`;
  const to = `${startDate === endDate ? "" : `${endDow} `}${shortTime(utcToLocalTime(shift.endAt, tz))}`;
  const length = `${Math.round(hours * 10) / 10} h`;
  const why = pastMidnight ? `runs past midnight (${length})` : `is ${length} long`;
  return {
    type: "shift_length",
    severity: "red",
    message: `${from} → ${to} ${why} — check AM/PM`,
  };
}

export interface WarningFact {
  key: string;
  type: string;
  severity: "warn" | "red";
  message: string;
  /** the shifts that raise it, in input order */
  shiftIds: string[];
}

export function groupWarnings(
  shiftsWithWarnings: Array<{ id: string; warnings: Array<{ type: string; severity: "warn" | "red"; message: string }> }>,
): WarningFact[] {
  const facts = new Map<string, WarningFact>();
  for (const s of shiftsWithWarnings) {
    for (const w of s.warnings) {
      const key = `${w.severity}|${w.type}|${w.message}`;
      const fact = facts.get(key) ?? { key, type: w.type, severity: w.severity, message: w.message, shiftIds: [] };
      if (!fact.shiftIds.includes(s.id)) fact.shiftIds.push(s.id);
      facts.set(key, fact);
    }
  }
  // red first, then alphabetical, which groups each person's facts together
  return [...facts.values()].sort(
    (a, b) => (a.severity === b.severity ? a.message.localeCompare(b.message) : a.severity === "red" ? -1 : 1),
  );
}

/** Pre-publish summary, counted in facts (one per person per fact), not in shift-warnings. */
export function summarizeWarnings(
  shiftsWithWarnings: Array<{ id: string; warnings: ShiftWarning[] }>,
): { total: number; red: number; byType: Record<string, number> } {
  const facts = groupWarnings(shiftsWithWarnings);
  const byType: Record<string, number> = {};
  for (const f of facts) byType[f.type] = (byType[f.type] ?? 0) + 1;
  return { total: facts.length, red: facts.filter((f) => f.severity === "red").length, byType };
}
