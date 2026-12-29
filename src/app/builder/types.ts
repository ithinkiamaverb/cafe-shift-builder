/** Client-side types mirroring /api/schedule JSON, plus tz display helpers. */

import { cellFor } from "@/lib/coverage";
import type { AvailabilityEntry as GuardrailAvailability } from "@/lib/guardrails/engine";

export interface Employee {
  id: string;
  displayName: string;
  status: string;
  maxHoursPerWeek: number | null;
  freeTags: string[] | null;
  needsTagging: boolean;
}
export interface Job {
  id: string;
  title: string;
  color: string;
}
export interface Wage {
  employeeId: string;
  squareJobId: string;
  hourlyRateCents: number | null;
}
export interface Warning {
  type: string;
  severity: "warn" | "red";
  message: string;
}
export interface Shift {
  id: string;
  scheduleId: number;
  employeeId: string | null;
  squareJobId: string;
  startAt: string;
  endAt: string;
  breakMin: number;
  note: string | null;
  status: "draft" | "published" | "edited_after_publish";
  squareShiftId: string | null;
  slotId: number | null;
  warnings: Warning[];
}

/** One shift a publish will replace or remove of what staff see now (GET /api/publish/overwrites). */
export interface Overwrite {
  shiftId: string;
  kind: "replace" | "remove";
  staffSee: string;
  willBe: string;
}

/** Role slots (Roles view). Mirrors loadRoles() in src/lib/services/slots.ts. */
export interface Position {
  id: number;
  name: string;
  color: string;
}
export interface SlotDef {
  id: number;
  dayType: "weekday" | "weekend";
  positionId: number;
  label: string;
  startTime: string;
  endTime: string;
  breakMin: number;
  squareJobId: string | null;
  sortOrder: number;
}
export interface SlotInstance {
  key: string;
  slotId: number;
  label: string;
  positionId: number;
  date: string;
  startTime: string;
  endTime: string;
  breakMin: number;
  skipped: boolean;
}
export interface Roles {
  positions: Position[];
  slots: SlotDef[];
  rows: Array<{ label: string; positionId: number; startTime: string }>;
  instances: SlotInstance[];
  matches: Record<string, { shiftId: string; kind: "explicit" | "inferred" }>;
  otherShiftIds: string[];
  employeePositions: Record<string, number[]>;
}
export interface TimeOffEntry {
  employeeId: string;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  status: string;
}
export interface AvailabilityEntry {
  employeeId: string;
  dayOfWeek: number | null;
  startDate: string | null;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  type: string;
}
export interface ExternalShift {
  employeeId: string;
  date: string; // local date in this builder's location tz
  startTime: string;
  endTime: string;
  sameLocation: boolean;
  label: string; // area name (same location) or location name (elsewhere)
}
export interface LastWeekComp {
  date: string;
  hours: number;
  costCents: number;
  salesCents: number | null;
  laborPct: number | null;
  source: "actual" | "scheduled";
  sampleCount: number;
}
export interface DayNote {
  id: number;
  locationId: string;
  date: string;
  note: string;
}
export interface DayWeather {
  emoji: string;
  hi: number;
  lo: number;
}
export interface Bundle {
  location: {
    id: string;
    name: string;
    timezone: string;
    targetLaborPct: number | null;
  };
  area: {
    id: number;
    name: string;
    color: string;
    weeklyBudgetCents: number | null;
    defaultSquareJobId: string | null;
  };
  schedule: { id: number; weekStart: string };
  weekStart: string;
  dates: string[];
  lastWeek: LastWeekComp[];
  otherAreas: Record<string, { costCents: number; hours: number; areas: string[] }>;
  externalShifts: ExternalShift[];
  dayNotes: DayNote[];
  weather: Record<string, DayWeather> | null;
  employees: Employee[];
  locationEmployees: Employee[];
  jobs: Job[];
  shifts: Shift[];
  pendingDeletes: number;
  wages: Wage[];
  timeOff: TimeOffEntry[];
  availability: AvailabilityEntry[];
  warningsSummary: { total: number; red: number; byType: Record<string, number> };
  sync: Record<string, { kind: string; status: string; startedAt: string; error: string | null }>;
  roles: Roles;
}

/** UTC instant (ISO) → YYYY-MM-DD in tz. */
export function localDate(iso: string, tz: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: tz });
}

/** UTC instant (ISO) → HH:MM (24h) in tz. */
export function localTime(iso: string, tz: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function fmtTime(t: string): string {
  const [h, m] = t.split(":").map(Number);
  const ampm = h >= 12 ? "p" : "a";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12}${ampm}` : `${h12}:${String(m).padStart(2, "0")}${ampm}`;
}

export function shiftPaidHours(s: Shift): number {
  return Math.max(
    0,
    (new Date(s.endAt).getTime() - new Date(s.startAt).getTime()) / 3_600_000 - s.breakMin / 60,
  );
}

/** $/shift from the wage table: exact employee+job rate, else any rate for the employee. */
export function shiftCostCents(s: Shift, wages: Wage[]): number {
  if (!s.employeeId) return 0;
  const exact = wages.find((w) => w.employeeId === s.employeeId && w.squareJobId === s.squareJobId);
  const any = wages.find((w) => w.employeeId === s.employeeId && w.hourlyRateCents != null);
  const rate = exact?.hourlyRateCents ?? any?.hourlyRateCents ?? 0;
  return Math.round(shiftPaidHours(s) * rate);
}

export function timeOffCovering(
  entries: TimeOffEntry[],
  employeeId: string,
  date: string,
): TimeOffEntry | undefined {
  return entries.find(
    (t) =>
      t.employeeId === employeeId &&
      t.status === "approved" &&
      date >= t.startDate &&
      date <= t.endDate,
  );
}

export function unavailableOn(
  entries: AvailabilityEntry[],
  employeeId: string,
  date: string,
): AvailabilityEntry | undefined {
  const dow = new Date(`${date}T12:00:00`).getDay();
  const mine = entries.filter((a) => a.employeeId === employeeId);
  // a manual "unavailable" rule keeps its own times for the label
  const rule = mine.find(
    (a) =>
      a.type === "unavailable" &&
      (a.dayOfWeek === dow ||
        (a.dayOfWeek == null && a.startDate && a.endDate && date >= a.startDate && date <= a.endDate)),
  );
  if (rule) return rule;
  // Square's model (same rule as the Availability page): someone with windows
  // set is out on a day with no window. "Not set" stays unshaded.
  const cell = cellFor({ timeOff: [], availability: mine as GuardrailAvailability[] }, date);
  if (cell.state !== "unavailable") return undefined;
  return { employeeId, dayOfWeek: dow, startDate: null, endDate: null, startTime: null, endTime: null, type: "unavailable" };
}
