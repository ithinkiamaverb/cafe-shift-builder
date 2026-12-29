import { localDate, localTime, type Bundle, type Shift } from "./types";

export interface DayWindow {
  startMin: number;
  endMin: number;
}

/** "HH:MM" → minutes after midnight. An end of "00:00" means midnight (24:00). */
export function toMin(t: string, isEnd = false): number {
  const [h, m] = t.split(":").map(Number);
  const v = h * 60 + m;
  return isEnd && v === 0 ? 24 * 60 : v;
}

export function fromMin(v: number): string {
  const c = Math.max(0, Math.min(24 * 60, v));
  return `${String(Math.floor(c / 60)).padStart(2, "0")}:${String(c % 60).padStart(2, "0")}`;
}

/** Whole hours from the earliest start to the latest end; never narrower than 7a–7p. */
export function dayWindow(spans: Array<{ start: string; end: string }>): DayWindow {
  let startMin = 7 * 60;
  let endMin = 19 * 60;
  for (const s of spans) {
    startMin = Math.min(startMin, Math.floor(toMin(s.start) / 60) * 60);
    endMin = Math.max(endMin, Math.ceil(toMin(s.end, true) / 60) * 60);
  }
  return { startMin, endMin };
}

/** Position of a time as a percentage of the window's width. */
export function pct(min: number, w: DayWindow): number {
  return ((Math.max(w.startMin, Math.min(w.endMin, min)) - w.startMin) / (w.endMin - w.startMin)) * 100;
}

export function hourTicks(w: DayWindow): number[] {
  const out: number[] = [];
  for (let m = w.startMin; m <= w.endMin; m += 60) out.push(m);
  return out;
}

/** Role-slot label per shift id ("Opening Register"), from the Roles matching. */
export function roleLabels(bundle: Bundle): Map<string, string> {
  const byKey = new Map(bundle.roles.instances.map((i) => [i.key, i.label]));
  const out = new Map<string, string>();
  for (const [key, m] of Object.entries(bundle.roles.matches)) {
    const label = byKey.get(key);
    if (label) out.set(m.shiftId, label);
  }
  return out;
}

export interface DayRow {
  employeeId: string | null; // null = open shifts
  name: string;
  shifts: Shift[];
}

/** The day's shifts as rows: people sorted by their first start, then open shifts. */
export function dayRows(bundle: Bundle, date: string): DayRow[] {
  const tz = bundle.location.timezone;
  const names = new Map(bundle.locationEmployees.map((e) => [e.id, e.displayName]));
  for (const e of bundle.employees) names.set(e.id, e.displayName);
  const byEmp = new Map<string | null, Shift[]>();
  for (const s of bundle.shifts) {
    if (localDate(s.startAt, tz) !== date) continue;
    byEmp.set(s.employeeId, [...(byEmp.get(s.employeeId) ?? []), s]);
  }
  const rows: DayRow[] = [];
  for (const [employeeId, shifts] of byEmp) {
    if (employeeId === null) continue;
    shifts.sort((a, b) => a.startAt.localeCompare(b.startAt));
    rows.push({ employeeId, name: names.get(employeeId) ?? "Unknown", shifts });
  }
  rows.sort(
    (a, b) =>
      a.shifts[0].startAt.localeCompare(b.shifts[0].startAt) ||
      a.shifts[0].endAt.localeCompare(b.shifts[0].endAt) ||
      a.name.localeCompare(b.name),
  );
  const open = byEmp.get(null);
  if (open) rows.push({ employeeId: null, name: "Open shift", shifts: open.sort((a, b) => a.startAt.localeCompare(b.startAt)) });
  return rows;
}

/** Window covering every shift on the day. */
export function windowFor(rows: DayRow[], tz: string): DayWindow {
  return dayWindow(
    rows.flatMap((r) => r.shifts.map((s) => ({ start: localTime(s.startAt, tz), end: localTime(s.endAt, tz) }))),
  );
}

/** People on shift in each half hour of the window (a shift counts if it covers the whole slot). */
export function headcount(rows: DayRow[], w: DayWindow, tz: string): Array<{ min: number; count: number }> {
  const spans = rows
    .filter((r) => r.employeeId)
    .flatMap((r) => r.shifts.map((s) => [toMin(localTime(s.startAt, tz)), toMin(localTime(s.endAt, tz), true)]));
  const out: Array<{ min: number; count: number }> = [];
  for (let m = w.startMin; m < w.endMin; m += 30) {
    out.push({ min: m, count: spans.filter(([a, b]) => a <= m && b >= m + 30).length });
  }
  return out;
}
