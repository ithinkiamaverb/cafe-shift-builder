import type { AvailabilityEntry, TimeOffEntry } from "@/lib/guardrails/engine";

export const DEFAULT_MIN_COVERAGE = 2;

export type CellState = "available" | "partial" | "not_set" | "requested" | "timeoff" | "unavailable";

export interface CoverageCell {
  state: CellState;
  /** Human-readable reasons, e.g. "Unavailable 06:00–12:00", "Time off requested (pending)". */
  notes: string[];
  /** False when the person has set no availability in Square (state may still be requested/timeoff). */
  availabilitySet: boolean;
}

export type CoverageLevel = "ok" | "tight" | "at_risk" | "short";

export interface DayCoverage {
  date: string;
  /** People who can work at least part of the day right now (pending requests not yet subtracted). */
  available: number;
  /** Of those, how many only part of the day. */
  partial: number;
  /** Available people with an all-day pending request — they drop out if it is approved. */
  pendingOut: number;
  /** Of `available`, people who have set no availability in Square — counted, not confirmed. */
  unknown: number;
  min: number;
  level: CoverageLevel;
}

export interface CoverageArea {
  id: number;
  name: string;
  minCoverage: number | null;
  neededByDate?: Record<string, number>;
}

export interface CoverageEmployee {
  id: string;
  name: string;
  areaIds: number[];
  timeOff: TimeOffEntry[];
  availability: AvailabilityEntry[];
}

export interface AreaCoverage {
  areaId: number;
  name: string;
  min: number;
  /** True when each day's need comes from the area's role slots, not the flat minimum. */
  fromSlots: boolean;
  employeeIds: string[];
  days: DayCoverage[];
}

export interface CoverageResult {
  /** cells[employeeId][date] */
  cells: Record<string, Record<string, CoverageCell>>;
  areas: AreaCoverage[];
}

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function window(start: string | null, end: string | null): string {
  return start && end ? `${start}–${end}` : "all day";
}

/** One employee on one local date. */
export function cellFor(emp: Pick<CoverageEmployee, "timeOff" | "availability">, date: string): CoverageCell {
  const dow = new Date(`${date}T12:00:00`).getDay();
  const notes: string[] = [];
  let out: "timeoff" | "unavailable" | null = null;
  let requested = false;
  let partial = false;

  for (const t of emp.timeOff) {
    if (t.status === "declined" || date < t.startDate || date > t.endDate) continue;
    const allDay = t.startTime === null || t.endTime === null;
    if (t.status === "approved") {
      notes.push(`Time off ${window(t.startTime, t.endTime)} (approved)`);
      if (allDay) out = "timeoff";
      else partial = true;
    } else {
      notes.push(`Time off requested ${window(t.startTime, t.endTime)} (pending)`);
      if (allDay) requested = true;
      else partial = true;
    }
  }

  const dowMatches = (a: AvailabilityEntry) =>
    (a.dayOfWeek !== null && a.dayOfWeek === dow) ||
    (a.dayOfWeek === null && a.startDate !== null && a.endDate !== null && date >= a.startDate && date <= a.endDate);

  for (const a of emp.availability) {
    if (a.type !== "unavailable" || !dowMatches(a)) continue;
    const allDay = a.startTime === null || a.endTime === null;
    notes.push(`Unavailable ${window(a.startTime, a.endTime)}${a.dayOfWeek !== null ? ` (every ${DOW[dow]})` : ""}`);
    if (allDay) out ??= "unavailable";
    else partial = true;
  }

  const windows = emp.availability.filter((a) => a.type === "available");
  const notSet = windows.length === 0;
  if (!notSet) {
    const today = windows.filter(dowMatches);
    if (today.length === 0) {
      notes.push(`Not available on ${DOW[dow]}s`);
      out ??= "unavailable";
    } else if (!today.some((a) => a.startTime === null || a.endTime === null)) {
      notes.push(`Available ${today.map((a) => window(a.startTime, a.endTime)).join(", ")}`);
      partial = true;
    }
  } else {
    notes.push("No availability set in Square");
  }

  const state: CellState = out ?? (requested ? "requested" : partial ? "partial" : notSet ? "not_set" : "available");
  return { state, notes, availabilitySet: !notSet };
}

export function levelFor(available: number, pendingOut: number, min: number, unknown = 0): CoverageLevel {
  if (available < min) return "short";
  if (available - pendingOut < min) return "at_risk";
  if (available - unknown < min) return "at_risk";
  if (available === min) return "tight";
  return "ok";
}

export function computeCoverage(input: {
  dates: string[];
  areas: CoverageArea[];
  employees: CoverageEmployee[];
}): CoverageResult {
  const cells: CoverageResult["cells"] = {};
  for (const emp of input.employees) {
    cells[emp.id] = Object.fromEntries(input.dates.map((d) => [d, cellFor(emp, d)]));
  }

  const areas = input.areas.map((area): AreaCoverage => {
    const flatMin = area.minCoverage ?? DEFAULT_MIN_COVERAGE;
    const members = input.employees.filter((e) => e.areaIds.includes(area.id));
    const days = input.dates.map((date): DayCoverage => {
      const min = area.neededByDate?.[date] ?? flatMin;
      let available = 0;
      let partial = 0;
      let pendingOut = 0;
      let unknown = 0;
      for (const m of members) {
        const { state } = cells[m.id][date];
        if (state === "timeoff" || state === "unavailable") continue;
        available++;
        if (state === "partial") partial++;
        if (state === "requested") pendingOut++;
        if (!cells[m.id][date].availabilitySet) unknown++;
      }
      return { date, available, partial, pendingOut, unknown, min, level: levelFor(available, pendingOut, min, unknown) };
    });
    return { areaId: area.id, name: area.name, min: flatMin, fromSlots: !!area.neededByDate, employeeIds: members.map((m) => m.id), days };
  });

  return { cells, areas };
}

/** Plain-English warning for a day that needs attention, or null when it is fine. */
export function describeDay(areaName: string, day: DayCoverage): string | null {
  const label = new Date(`${day.date}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  if (day.level === "short") {
    return `${areaName} · ${label}: ${day.available} available, minimum is ${day.min}`;
  }
  if (day.level === "at_risk") {
    const reasons: string[] = [];
    if (day.available - day.pendingOut < day.min) {
      reasons.push(`drops to ${day.available - day.pendingOut} of ${day.min} if pending time off is approved`);
    }
    if (day.available - day.unknown < day.min) {
      reasons.push(`only ${day.available - day.unknown} of ${day.min} confirmed — ${day.unknown} with no availability set in Square`);
    }
    return `${areaName} · ${label}: ${reasons.join("; ")}`;
  }
  return null;
}
