import { evaluateShift, type AvailabilityEntry, type TimeOffEntry } from "@/lib/guardrails/engine";
import type { SlotInstance, SlotMatch } from "@/lib/slots";

export interface SupplyPerson {
  employeeId: string;
  skills: Set<number>;
  timeOff: TimeOffEntry[];
  availability: AvailabilityEntry[];
  /** Their shifts around these dates, all areas and locations (deleted ones left out). */
  shifts: Array<{ id: string; startAt: Date; endAt: Date }>;
}

export interface SlotSupply {
  qualified: number;
  available: number;
  spare: number;
  /** Of `spare`, people with their own time-off request pending for these hours. */
  pendingOut: number;
  /** Of `spare`, people with no availability set in Square. */
  notSet: number;
}

export interface SupplyWindow {
  positionId: number;
  startAt: Date;
  endAt: Date;
  breakMin: number;
}

/**
 * Who could work these hours. `exclude.shiftId` is the shift filling the slot
 * (its person is not "busy" because of it); `exclude.employeeId` removes one
 * person from the count entirely (the one asking for time off).
 */
export function slotSupply(
  win: SupplyWindow,
  people: SupplyPerson[],
  tz: string,
  exclude: { shiftId?: string | null; employeeId?: string | null } = {},
): SlotSupply {
  const out: SlotSupply = { qualified: 0, available: 0, spare: 0, pendingOut: 0, notSet: 0 };
  for (const p of people) {
    if (!p.skills.has(win.positionId) || p.employeeId === exclude.employeeId) continue;
    out.qualified++;
    const warnings = evaluateShift(
      { id: "need-record", employeeId: p.employeeId, startAt: win.startAt, endAt: win.endAt, breakMin: win.breakMin },
      {
        timezone: tz,
        otherShifts: [],
        timeOff: p.timeOff,
        availability: p.availability,
        maxHoursPerWeek: null,
        taggedToArea: true,
        employeeName: "",
      },
    );
    const isOut = warnings.some((w) => (w.type === "time_off" && w.severity === "red") || w.type === "unavailable");
    if (isOut) continue;
    out.available++;
    const busy = p.shifts.some(
      (s) => s.id !== exclude.shiftId && s.startAt < win.endAt && win.startAt < s.endAt,
    );
    if (busy) continue;
    out.spare++;
    if (warnings.some((w) => w.type === "time_off")) out.pendingOut++;
    if (!p.availability.some((a) => a.type === "available")) out.notSet++;
  }
  return out;
}

export interface NeedRow {
  slotId: number;
  slotLabel: string;
  positionId: number;
  date: string;
  startTime: string;
  endTime: string;
  needed: boolean;
  shiftId: string | null;
  employeeId: string | null;
  matchKind: "explicit" | "inferred" | null;
  qualified: number;
  available: number;
  spare: number;
  pendingOut: number;
  notSet: number;
}

/** One row per slot instance: what it needed, who filled it, who else could have. */
export function needRows(
  instances: SlotInstance[],
  matches: Map<string, SlotMatch>,
  shiftEmployee: Map<string, string | null>,
  people: SupplyPerson[],
  tz: string,
  toUtc: (date: string, time: string) => Date,
): NeedRow[] {
  return instances.map((inst) => {
    const m = matches.get(inst.key);
    const supply = slotSupply(
      {
        positionId: inst.positionId,
        startAt: toUtc(inst.date, inst.startTime),
        endAt: endAt(inst.date, inst.startTime, inst.endTime, toUtc),
        breakMin: inst.breakMin,
      },
      people,
      tz,
      { shiftId: m?.shiftId },
    );
    return {
      slotId: inst.slotId,
      slotLabel: inst.label,
      positionId: inst.positionId,
      date: inst.date,
      startTime: inst.startTime,
      endTime: inst.endTime,
      needed: !inst.skipped,
      shiftId: m?.shiftId ?? null,
      employeeId: m ? (shiftEmployee.get(m.shiftId) ?? null) : null,
      matchKind: m?.kind ?? null,
      ...supply,
    };
  });
}

/** A slot ending at or before its start runs past midnight. */
export function endAt(date: string, start: string, end: string, toUtc: (d: string, t: string) => Date): Date {
  const e = toUtc(date, end);
  return end <= start ? new Date(e.getTime() + 24 * 3_600_000) : e;
}

/** Fewer than this many people left for a slot is worth a line on a request. */
export const SLOT_MIN = 2;

/**
 * The line a time-off request shows for one slot on one day, or null when
 * there is nothing to say. `holdsIt` = the requester is the one filling it.
 * A pending request warns while fewer than SLOT_MIN are left; an approved one
 * (already subtracted everywhere else) only when nobody is.
 */
export function requestSlotLine(
  label: string,
  date: string,
  left: SlotSupply,
  holdsIt: boolean,
  status: "approved" | "pending",
  requesterName: string,
): string | null {
  const thin = status === "approved" ? left.spare < 1 : left.spare < SLOT_MIN;
  if (!holdsIt && !thin) return null;
  const day = new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const people = left.spare === 0 ? "nobody left" : `${left.spare} ${left.spare === 1 ? "person" : "people"} left`;
  const caveats: string[] = [];
  if (left.pendingOut) caveats.push(`${left.pendingOut} of them ${left.pendingOut === 1 ? "has" : "have"} a request pending too`);
  if (left.notSet) caveats.push(`${left.notSet} with no availability set in Square`);
  return (
    `${day} — ${label}: ${people} who can work it` +
    (holdsIt ? ` (${requesterName} is scheduled in it)` : "") +
    (caveats.length ? `; ${caveats.join("; ")}` : "")
  );
}
