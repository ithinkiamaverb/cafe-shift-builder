/**
 * Dated need record and slot-based request warnings — DB side. The rules live
 * in @/lib/need-record; this file loads what they need and writes the record.
 */
import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { expandPattern, instanceKey, matchShiftsToSlots, type SlotDef, type SlotInstance, type SlotMatch } from "@/lib/slots";
import { endAt, needRows, requestSlotLine, slotSupply, type SupplyPerson } from "@/lib/need-record";
import { addDaysStr, localToUtc, utcToLocalDate, utcToLocalTime, weekDates, weekStartOf } from "@/lib/time";
import type { AvailabilityEntry, TimeOffEntry } from "@/lib/guardrails/engine";

type Db = Awaited<ReturnType<typeof getDb>>;

async function skillMap(db: Db): Promise<Map<string, Set<number>>> {
  const map = new Map<string, Set<number>>();
  for (const r of await db.select().from(schema.employeePositions)) {
    if (!map.has(r.employeeId)) map.set(r.employeeId, new Set());
    map.get(r.employeeId)!.add(r.positionId);
  }
  return map;
}

async function slotsByArea(db: Db, areaIds: number[]): Promise<Map<number, SlotDef[]>> {
  const out = new Map<number, SlotDef[]>();
  if (areaIds.length === 0) return out;
  const rows = await db
    .select()
    .from(schema.slots)
    .where(and(inArray(schema.slots.workAreaId, areaIds), eq(schema.slots.archived, false)));
  for (const s of rows) out.set(s.workAreaId, [...(out.get(s.workAreaId) ?? []), s]);
  return out;
}

/**
 * Everyone who could be counted for a slot at this location: active, assigned
 * here or nowhere in particular (the pool slotCandidates ranks), with their
 * time off, availability and shifts in [from, to).
 */
async function supplyPeople(db: Db, locationId: string, skills: Map<string, Set<number>>, from: Date, to: Date): Promise<SupplyPerson[]> {
  const ids = [...skills.keys()];
  if (ids.length === 0) return [];
  const people = (await db.select().from(schema.employees).where(inArray(schema.employees.id, ids))).filter(
    (e) => e.status === "ACTIVE" && ((e.assignedLocationIds ?? []).length === 0 || (e.assignedLocationIds ?? []).includes(locationId)),
  );
  const pids = people.map((p) => p.id);
  if (pids.length === 0) return [];
  const [shifts, timeOff, availability] = await Promise.all([
    db
      .select()
      .from(schema.shifts)
      .where(and(inArray(schema.shifts.employeeId, pids), gte(schema.shifts.endAt, from), lt(schema.shifts.startAt, to), eq(schema.shifts.deleted, false))),
    db.select().from(schema.timeOff).where(inArray(schema.timeOff.employeeId, pids)),
    db.select().from(schema.availability).where(inArray(schema.availability.employeeId, pids)),
  ]);
  return people.map((p) => ({
    employeeId: p.id,
    skills: skills.get(p.id)!,
    timeOff: timeOff.filter((t) => t.employeeId === p.id) as TimeOffEntry[],
    availability: availability.filter((a) => a.employeeId === p.id) as AvailabilityEntry[],
    shifts: shifts.filter((s) => s.employeeId === p.id).map((s) => ({ id: s.id, startAt: s.startAt, endAt: s.endAt })),
  }));
}

/** Slot matches for one schedule's whole week, the same way the Roles view reads them. */
async function weekMatches(db: Db, scheduleId: number, instances: SlotInstance[], skills: Map<string, Set<number>>, tz: string) {
  const shifts = (await db.select().from(schema.shifts).where(eq(schema.shifts.scheduleId, scheduleId))).filter((s) => !s.deleted);
  const { byInstance } = matchShiftsToSlots(
    instances,
    shifts.map((s) => ({
      id: s.id,
      employeeId: s.employeeId,
      slotId: s.slotId,
      date: utcToLocalDate(s.startAt, tz),
      startTime: utcToLocalTime(s.startAt, tz),
      endTime: utcToLocalTime(s.endAt, tz),
      note: s.note,
      squareJobId: s.squareJobId,
    })),
    skills,
  );
  return { byInstance, shiftEmployee: new Map(shifts.map((s) => [s.id, s.employeeId])) };
}

/**
 * Write one snapshot of the published week (or range) under its publish_log
 * row. Returns the number of rows written; 0 when the area has no slots.
 */
export async function writeNeedRecord(opts: {
  publishLogId: number;
  scheduleId: number;
  rangeStart?: string;
  rangeEnd?: string;
}): Promise<number> {
  const db = await getDb();
  const [sched] = await db.select().from(schema.schedules).where(eq(schema.schedules.id, opts.scheduleId));
  if (!sched) throw new Error(`Schedule ${opts.scheduleId} not found`);
  const slots = (await slotsByArea(db, [sched.workAreaId])).get(sched.workAreaId) ?? [];
  if (slots.length === 0) return 0;
  const [loc] = await db.select({ timezone: schema.locations.timezone }).from(schema.locations).where(eq(schema.locations.id, sched.locationId));
  const tz = loc?.timezone ?? "America/Denver";
  const toUtc = (d: string, t: string) => localToUtc(d, t, tz);

  const week = weekDates(sched.weekStart);
  const dates = week.filter((d) => (!opts.rangeStart || d >= opts.rangeStart) && (!opts.rangeEnd || d <= opts.rangeEnd));
  if (dates.length === 0) return 0;

  const skills = await skillMap(db);
  const weekInstances = expandPattern(slots, week, sched.skippedSlots ?? []);
  const { byInstance, shiftEmployee } = await weekMatches(db, sched.id, weekInstances, skills, tz);
  const instances = weekInstances.filter((i) => dates.includes(i.date));
  const people = await supplyPeople(db, sched.locationId, skills, toUtc(dates[0], "00:00"), toUtc(addDaysStr(dates[dates.length - 1], 2), "00:00"));

  const rows = needRows(instances, byInstance, shiftEmployee, people, tz, toUtc);
  if (rows.length === 0) return 0;
  await db.insert(schema.needRecord).values(
    rows.map((r) => ({
      ...r,
      publishLogId: opts.publishLogId,
      scheduleId: sched.id,
      locationId: sched.locationId,
      workAreaId: sched.workAreaId,
    })),
  );
  return rows.length;
}

/** Longest stretch of one request we evaluate (same cap as the area check). */
const MAX_REQUEST_DAYS = 31;

/**
 * For each upcoming, non-declined time-off entry: one line per slot it puts
 * at risk, in the areas the person is tagged to that have slots. Also returns
 * those area ids, so the older whole-day check skips them.
 */
export async function requestSlotImpacts(
  rows: Array<{ id: number; employeeId: string; startDate: string; endDate: string; status: string }>,
  today: string,
): Promise<{ lines: Record<number, string[]>; slottedAreaIds: Set<number> }> {
  const lines: Record<number, string[]> = {};
  const live = rows.filter((r) => r.status !== "declined" && r.endDate >= today);
  if (live.length === 0) return { lines, slottedAreaIds: new Set() };
  const db = await getDb();

  const empIds = [...new Set(live.map((r) => r.employeeId))];
  const tags = await db.select().from(schema.employeeTags).where(inArray(schema.employeeTags.employeeId, empIds));
  const areaIds = [...new Set(tags.map((t) => t.workAreaId))];
  const slots = await slotsByArea(db, areaIds);
  const slottedAreaIds = new Set(slots.keys());
  if (slottedAreaIds.size === 0) return { lines, slottedAreaIds };

  const areas = await db.select().from(schema.workAreas).where(inArray(schema.workAreas.id, [...slottedAreaIds]));
  const locations = await db.select().from(schema.locations).where(inArray(schema.locations.id, [...new Set(areas.map((a) => a.locationId))]));
  const tzOf = (locId: string) => locations.find((l) => l.id === locId)?.timezone ?? "America/Denver";
  const names = new Map(
    (await db.select({ id: schema.employees.id, name: schema.employees.displayName }).from(schema.employees).where(inArray(schema.employees.id, empIds))).map((e) => [e.id, e.name]),
  );
  const skills = await skillMap(db);

  const datesFor = (r: (typeof live)[number]) => {
    const out: string[] = [];
    for (let d = r.startDate < today ? today : r.startDate; d <= r.endDate && out.length < MAX_REQUEST_DAYS; d = addDaysStr(d, 1)) out.push(d);
    return out;
  };
  const allDates = live.flatMap(datesFor).sort();
  if (allDates.length === 0) return { lines, slottedAreaIds };

  // supply per location over every date involved
  const peopleByLoc = new Map<string, SupplyPerson[]>();
  for (const locId of new Set(areas.map((a) => a.locationId))) {
    const tz = tzOf(locId);
    peopleByLoc.set(locId, await supplyPeople(db, locId, skills, localToUtc(allDates[0], "00:00", tz), localToUtc(addDaysStr(allDates[allDates.length - 1], 2), "00:00", tz)));
  }

  // each (area, week) touched: its schedule's skipped slots and who fills what
  type Week = { instances: Map<string, SlotInstance>; byInstance: Map<string, SlotMatch>; shiftEmployee: Map<string, string | null> };
  const weeks = new Map<string, Week>();
  const weekFor = async (areaId: number, date: string): Promise<Week> => {
    const ws = weekStartOf(date);
    const key = `${areaId}|${ws}`;
    const hit = weeks.get(key);
    if (hit) return hit;
    const area = areas.find((a) => a.id === areaId)!;
    const tz = tzOf(area.locationId);
    const [sched] = await db
      .select()
      .from(schema.schedules)
      .where(and(eq(schema.schedules.workAreaId, areaId), eq(schema.schedules.locationId, area.locationId), eq(schema.schedules.weekStart, ws)));
    const instances = expandPattern(slots.get(areaId)!, weekDates(ws), sched?.skippedSlots ?? []);
    const m = sched ? await weekMatches(db, sched.id, instances, skills, tz) : { byInstance: new Map<string, SlotMatch>(), shiftEmployee: new Map<string, string | null>() };
    const week: Week = { instances: new Map(instances.map((i) => [i.key, i])), ...m };
    weeks.set(key, week);
    return week;
  };

  for (const r of live) {
    const status = r.status === "approved" ? "approved" : "pending";
    const mine = tags.filter((t) => t.employeeId === r.employeeId && slottedAreaIds.has(t.workAreaId));
    const out: string[] = [];
    for (const t of mine) {
      const area = areas.find((a) => a.id === t.workAreaId)!;
      const tz = tzOf(area.locationId);
      const toUtc = (d: string, tm: string) => localToUtc(d, tm, tz);
      for (const date of datesFor(r)) {
        const week = await weekFor(area.id, date);
        for (const s of slots.get(area.id)!) {
          const inst = week.instances.get(instanceKey(s.id, date));
          if (!inst || inst.skipped) continue;
          const m = week.byInstance.get(inst.key);
          const holder = m ? (week.shiftEmployee.get(m.shiftId) ?? null) : null;
          const holdsIt = holder === r.employeeId;
          if (holder && !holdsIt) continue; // someone else has it: this request does not touch it
          if (!holdsIt && !skills.get(r.employeeId)?.has(inst.positionId)) continue;
          const left = slotSupply(
            { positionId: inst.positionId, startAt: toUtc(date, inst.startTime), endAt: endAt(date, inst.startTime, inst.endTime, toUtc), breakMin: inst.breakMin },
            peopleByLoc.get(area.locationId) ?? [],
            tz,
            { shiftId: m?.shiftId, employeeId: r.employeeId },
          );
          const line = requestSlotLine(inst.label, date, left, holdsIt, status, names.get(r.employeeId) ?? "they");
          if (line) out.push(`${area.name} · ${line}`);
        }
      }
    }
    if (out.length) lines[r.id] = out;
  }
  return { lines, slottedAreaIds };
}
