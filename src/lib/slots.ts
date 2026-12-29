/**
 * Role slots — schedule by position (Register, Barista, Toast…), not only by
 * person. Pure functions: no DB, no I/O (same discipline as the guardrail and
 * coverage engines).
 *
 * A work area has a weekday and a weekend pattern of slots. A week expands
 * into slot instances (slot × date); a filled instance is a shift whose
 * slotId points at it. Shifts built in Square (no slotId) are matched to
 * instances by note label and time; those inferred matches are shown, never
 * saved until a manager acts.
 */
import { evaluateShift, type GuardrailContext, type ShiftWarning } from "@/lib/guardrails/engine";

export type DayType = "weekday" | "weekend";

export interface SlotDef {
  id: number;
  dayType: DayType;
  positionId: number;
  label: string;
  startTime: string; // "HH:MM" local
  endTime: string;
  breakMin: number;
  squareJobId: string | null;
  sortOrder: number;
  /** Only these days of its day type (0=Sun…6=Sat); null/undefined = every day. */
  daysOfWeek?: number[] | null;
}

/** The days a day type covers (0=Sun…6=Sat). */
export const DAYS_OF: Record<DayType, number[]> = { weekday: [1, 2, 3, 4, 5], weekend: [6, 0] };

export interface SlotInstance {
  key: string; // `${slotId}|${date}`
  slotId: number;
  label: string;
  positionId: number;
  date: string;
  startTime: string;
  endTime: string;
  breakMin: number;
  squareJobId?: string | null; // the slot's pay job (a same-job shift fits slightly better)
  skipped: boolean;
}

/** Saturday and Sunday are the weekend. */
export function dayTypeOf(date: string): DayType {
  const dow = new Date(`${date}T12:00:00`).getDay();
  return dow === 0 || dow === 6 ? "weekend" : "weekday";
}

export const instanceKey = (slotId: number, date: string) => `${slotId}|${date}`;

/** Every slot × date where the slot's day type applies. Skipped days stay in the list, flagged. */
export function expandPattern(slots: SlotDef[], dates: string[], skipped: Iterable<string>): SlotInstance[] {
  const skip = new Set(skipped);
  const out: SlotInstance[] = [];
  for (const date of dates) {
    const type = dayTypeOf(date);
    const dow = new Date(`${date}T12:00:00`).getDay();
    for (const s of slots) {
      if (s.dayType !== type) continue;
      if (s.daysOfWeek && s.daysOfWeek.length > 0 && !s.daysOfWeek.includes(dow)) continue;
      const key = instanceKey(s.id, date);
      out.push({
        key,
        slotId: s.id,
        label: s.label,
        positionId: s.positionId,
        date,
        startTime: s.startTime,
        endTime: s.endTime,
        breakMin: s.breakMin,
        squareJobId: s.squareJobId,
        skipped: skip.has(key),
      });
    }
  }
  return out;
}

/** Opening / Mid / Closing band of a start time (the Roles grid groups rows by it). */
export function bandOf(startTime: string): 0 | 1 | 2 {
  return startTime < "09:00" ? 0 : startTime < "12:00" ? 1 : 2;
}

/**
 * Grid rows: one per label (a weekday and a weekend slot with the same label
 * share a row). Ordered by band (earliest start), then the order the slots were
 * set up in (lowest sortOrder across the label), then label with numbers in
 * order — so "Line 2, Line 3, Line 4" never comes out as "Line 4, Line 3".
 */
export function slotRows(slots: SlotDef[]): Array<{ label: string; positionId: number; startTime: string }> {
  const byLabel = new Map<string, { label: string; positionId: number; startTime: string; sortOrder: number }>();
  for (const s of slots) {
    const cur = byLabel.get(s.label);
    if (!cur) byLabel.set(s.label, { label: s.label, positionId: s.positionId, startTime: s.startTime, sortOrder: s.sortOrder });
    else {
      if (s.startTime < cur.startTime) cur.startTime = s.startTime;
      cur.sortOrder = Math.min(cur.sortOrder, s.sortOrder);
    }
  }
  return [...byLabel.values()]
    .sort(
      (a, b) =>
        bandOf(a.startTime) - bandOf(b.startTime) ||
        a.sortOrder - b.sortOrder ||
        a.label.localeCompare(b.label, undefined, { numeric: true }),
    )
    .map(({ label, positionId, startTime }) => ({ label, positionId, startTime }));
}

// ---------------------------------------------------------------------------
// Notes: the slot label travels to Square in the shift note so staff see it.
// ---------------------------------------------------------------------------

const SEP = " · ";

/** "Opening Register" or "Opening Register · <manager note>". */
export function formatSlotNote(label: string, managerNote?: string | null): string {
  const rest = managerNote?.trim();
  return rest ? `${label}${SEP}${rest}` : label;
}

/** Split a note into a known slot label and the manager's own text. */
export function parseSlotNote(note: string | null | undefined, labels: string[]): { label: string | null; rest: string | null } {
  if (!note) return { label: null, rest: null };
  const trimmed = note.trim();
  for (const label of [...labels].sort((a, b) => b.length - a.length)) {
    if (trimmed.toLowerCase() === label.toLowerCase()) return { label, rest: null };
    if (trimmed.toLowerCase().startsWith(`${label.toLowerCase()}${SEP.trimEnd()}`)) {
      const rest = trimmed.slice(label.length).replace(/^\s*·\s*/, "").trim();
      return { label, rest: rest || null };
    }
  }
  return { label: null, rest: trimmed };
}

// ---------------------------------------------------------------------------
// Matching shifts (incl. ones built in Square) to slot instances
// ---------------------------------------------------------------------------

export interface MatchShift {
  id: string;
  employeeId: string | null;
  slotId: number | null;
  date: string; // local start date
  startTime: string; // local "HH:MM"
  endTime: string;
  note: string | null;
  squareJobId?: string;
}

export interface SlotMatch {
  shiftId: string;
  kind: "explicit" | "inferred";
}

const TOLERANCE_MIN = 30;
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export function matchShiftsToSlots(
  instances: SlotInstance[],
  shifts: MatchShift[],
  skills: Map<string, Set<number>>,
): { byInstance: Map<string, SlotMatch>; other: string[] } {
  const byInstance = new Map<string, SlotMatch>();
  const used = new Set<string>();
  const instByKey = new Map(instances.map((i) => [i.key, i]));
  const labels = [...new Set(instances.map((i) => i.label))];
  // Pay jobs some slot in this area is paid as (Barista, Server, Dish…). A shift
  // paid as one of these belongs to that kind of slot; Lead/Manager are neutral.
  const slotJobs = new Set(instances.map((i) => i.squareJobId).filter((j): j is string => !!j));

  // 1. explicit: the shift says which slot it fills
  for (const s of shifts) {
    if (s.slotId == null) continue;
    const key = instanceKey(s.slotId, s.date);
    if (instByKey.has(key) && !byInstance.has(key)) {
      byInstance.set(key, { shiftId: s.id, kind: "explicit" });
      used.add(s.id);
    }
  }

  // 2. inferred: time within ±30 min is required; note label and skill decide ties
  const free = shifts.filter((s) => !used.has(s.id) && s.slotId == null);
  const score = (inst: SlotInstance, s: MatchShift): number | null => {
    if (s.date !== inst.date) return null;
    const ds = Math.abs(minutes(s.startTime) - minutes(inst.startTime));
    const de = Math.abs(minutes(s.endTime) - minutes(inst.endTime));
    if (ds > TOLERANCE_MIN || de > TOLERANCE_MIN) return null;
    // someone with recorded skills only fits slots for positions they can work
    // (stops a Dish shift at 9–4 being read as the café Mid); no skills yet = any
    const known = s.employeeId ? skills.get(s.employeeId) : undefined;
    if (known && known.size > 0 && !known.has(inst.positionId)) return null;
    let sc = -(ds + de) / 60;
    if (parseSlotNote(s.note, labels).label === inst.label) sc += 100;
    if (s.employeeId && skills.get(s.employeeId)?.has(inst.positionId)) sc += 10;
    if (s.squareJobId && inst.squareJobId) {
      if (s.squareJobId === inst.squareJobId) sc += 3;
      else if (slotJobs.has(s.squareJobId)) sc -= 3;
    }
    return sc;
  };
  // Best-fitting pairs first across the whole week (a 9–4 dish shift goes to
  // the 9–4 Dish slot, not the 9–3:30 Mid it also fits); among equal fits the
  // scarcest slot goes first, so a shift that fits only one slot lands there.
  const open = instances.filter((i) => !i.skipped && !byInstance.has(i.key));
  const pairs: Array<{ inst: SlotInstance; s: MatchShift; sc: number }> = [];
  const optionCount = new Map<string, number>();
  for (const inst of open) {
    let n = 0;
    for (const sh of free) {
      const sc = score(inst, sh);
      if (sc === null) continue;
      pairs.push({ inst, s: sh, sc });
      n++;
    }
    optionCount.set(inst.key, n);
  }
  pairs.sort(
    (a, b) =>
      b.sc - a.sc ||
      optionCount.get(a.inst.key)! - optionCount.get(b.inst.key)! ||
      a.inst.date.localeCompare(b.inst.date),
  );
  for (const { inst, s: sh } of pairs) {
    if (byInstance.has(inst.key) || used.has(sh.id)) continue;
    byInstance.set(inst.key, { shiftId: sh.id, kind: "inferred" });
    used.add(sh.id);
  }

  return { byInstance, other: shifts.filter((s) => !used.has(s.id)).map((s) => s.id) };
}

// ---------------------------------------------------------------------------
// Ranking people for a slot
// ---------------------------------------------------------------------------

export interface CandidateInput {
  employeeId: string;
  name: string;
  skills: Set<number>;
  weekHours: number; // already scheduled this week, all areas
  preferredHours: number | null;
  ctx: GuardrailContext; // as evaluateShift expects, with this person's week
}

export interface RankedCandidate {
  employeeId: string;
  name: string;
  weekHours: number;
  preferredHours: number | null;
  warnings: ShiftWarning[];
  /** Listed last and greyed: approved time off, double-booked, or outside their availability. */
  blocked: boolean;
}

const BLOCKING = (w: ShiftWarning) =>
  (w.type === "time_off" && w.severity === "red") || w.type === "double_booking" || w.type === "unavailable";

export function rankCandidates(
  inst: { positionId: number; startAt: Date; endAt: Date; breakMin: number },
  people: CandidateInput[],
): RankedCandidate[] {
  return people
    .filter((p) => p.skills.has(inst.positionId))
    .map((p) => {
      const warnings = evaluateShift(
        { id: "slot-candidate", employeeId: p.employeeId, startAt: inst.startAt, endAt: inst.endAt, breakMin: inst.breakMin },
        p.ctx,
      );
      return {
        employeeId: p.employeeId,
        name: p.name,
        weekHours: p.weekHours,
        preferredHours: p.preferredHours,
        warnings,
        blocked: warnings.some(BLOCKING),
      };
    })
    .sort((a, b) => {
      const red = (c: RankedCandidate) => c.warnings.filter((w) => w.severity === "red").length;
      const warn = (c: RankedCandidate) => c.warnings.filter((w) => w.severity === "warn").length;
      const gap = (c: RankedCandidate) => (c.preferredHours ?? 0) - c.weekHours; // bigger = further below preferred
      return (
        Number(a.blocked) - Number(b.blocked) ||
        red(a) - red(b) ||
        warn(a) - warn(b) ||
        gap(b) - gap(a) ||
        a.weekHours - b.weekHours ||
        a.name.localeCompare(b.name)
      );
    });
}

export function pickPayJob(
  personJobs: Array<{ squareJobId: string; hourlyRateCents: number | null }>,
  areaJobIds: string[] | null,
  slotJobId: string | null,
  areaDefaultJobId: string | null,
): string | null {
  const own = personJobs
    .filter((j) => areaJobIds === null || areaJobIds.includes(j.squareJobId))
    .sort((a, b) => (b.hourlyRateCents ?? 0) - (a.hourlyRateCents ?? 0))[0];
  return own?.squareJobId ?? slotJobId ?? areaDefaultJobId;
}
