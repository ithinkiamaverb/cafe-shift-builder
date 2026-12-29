import { and, asc, eq, gte, inArray, lt } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import {
  expandPattern,
  formatSlotNote,
  instanceKey,
  matchShiftsToSlots,
  parseSlotNote,
  pickPayJob,
  rankCandidates,
  slotRows,
  type CandidateInput,
  type RankedCandidate,
  type SlotDef,
} from "@/lib/slots";
import { localToUtc, paidHours, utcToLocalDate, utcToLocalTime, weekDates } from "@/lib/time";
import { findShiftConflict, getOtThresholds, recomputeWarnings } from "@/lib/services/schedule";
import { NEW_SHIFT_STATUS, nextShiftStatus } from "@/lib/shift-status";
import { stamp, type Actor } from "@/lib/shift-history";

async function loadSchedule(scheduleId: number) {
  const db = await getDb();
  const [sched] = await db.select().from(schema.schedules).where(eq(schema.schedules.id, scheduleId));
  if (!sched) throw Response.json({ error: "Schedule not found" }, { status: 404 });
  const [location] = await db.select().from(schema.locations).where(eq(schema.locations.id, sched.locationId));
  const [area] = await db.select().from(schema.workAreas).where(eq(schema.workAreas.id, sched.workAreaId));
  return { sched, location, area, tz: location?.timezone ?? "America/Denver" };
}

async function areaSlots(workAreaId: number): Promise<SlotDef[]> {
  const db = await getDb();
  return (
    await db
      .select()
      .from(schema.slots)
      .where(and(eq(schema.slots.workAreaId, workAreaId), eq(schema.slots.archived, false)))
      .orderBy(asc(schema.slots.sortOrder), asc(schema.slots.startTime))
  ).map((s) => ({ ...s, dayType: s.dayType }));
}

async function skillMap(employeeIds?: string[]): Promise<Map<string, Set<number>>> {
  const db = await getDb();
  const rows =
    employeeIds && employeeIds.length === 0
      ? []
      : employeeIds
        ? await db.select().from(schema.employeePositions).where(inArray(schema.employeePositions.employeeId, employeeIds))
        : await db.select().from(schema.employeePositions);
  const map = new Map<string, Set<number>>();
  for (const r of rows) {
    if (!map.has(r.employeeId)) map.set(r.employeeId, new Set());
    map.get(r.employeeId)!.add(r.positionId);
  }
  return map;
}

/** Everything the Roles view needs for one schedule (added to the builder bundle). */
export async function loadRoles(scheduleId: number) {
  const db = await getDb();
  const { sched, tz } = await loadSchedule(scheduleId);
  const slots = await areaSlots(sched.workAreaId);
  const positions = await db.select().from(schema.positions).where(eq(schema.positions.archived, false)).orderBy(asc(schema.positions.sortOrder), asc(schema.positions.name));
  const dates = weekDates(sched.weekStart);
  const instances = expandPattern(slots, dates, sched.skippedSlots ?? []);
  const shifts = (await db.select().from(schema.shifts).where(eq(schema.shifts.scheduleId, scheduleId))).filter((s) => !s.deleted);
  const skills = await skillMap();
  const { byInstance, other } = matchShiftsToSlots(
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
  return {
    positions,
    slots,
    rows: slotRows(slots),
    instances,
    matches: Object.fromEntries(byInstance),
    otherShiftIds: other,
    employeePositions: Object.fromEntries([...skills].map(([k, v]) => [k, [...v]])),
  };
}

/** People who could fill one slot instance, best first (only those with the position skill). */
export async function slotCandidates(scheduleId: number, slotId: number, date: string): Promise<RankedCandidate[]> {
  const db = await getDb();
  const { sched, tz } = await loadSchedule(scheduleId);
  const [slot] = await db.select().from(schema.slots).where(eq(schema.slots.id, slotId));
  if (!slot) throw Response.json({ error: "Slot not found" }, { status: 404 });

  const skills = await skillMap();
  const qualifiedIds = [...skills].filter(([, set]) => set.has(slot.positionId)).map(([id]) => id);
  const people = qualifiedIds.length
    ? (await db.select().from(schema.employees).where(inArray(schema.employees.id, qualifiedIds))).filter(
        (e) => e.status === "ACTIVE" && ((e.assignedLocationIds ?? []).length === 0 || (e.assignedLocationIds ?? []).includes(sched.locationId)),
      )
    : [];
  if (people.length === 0) return [];
  const ids = people.map((p) => p.id);

  const dates = weekDates(sched.weekStart);
  const from = localToUtc(dates[0], "00:00", tz);
  const to = new Date(localToUtc(dates[6], "00:00", tz).getTime() + 24 * 3_600_000);
  const weekShifts = await db
    .select()
    .from(schema.shifts)
    .where(and(inArray(schema.shifts.employeeId, ids), gte(schema.shifts.startAt, from), lt(schema.shifts.startAt, to), eq(schema.shifts.deleted, false)));
  const timeOff = await db.select().from(schema.timeOff).where(inArray(schema.timeOff.employeeId, ids));
  const availability = await db.select().from(schema.availability).where(inArray(schema.availability.employeeId, ids));
  const tags = new Set(
    (await db.select().from(schema.employeeTags).where(eq(schema.employeeTags.workAreaId, sched.workAreaId))).map((t) => t.employeeId),
  );
  const ot = await getOtThresholds();

  const inputs: CandidateInput[] = people.map((p) => {
    const mine = weekShifts.filter((s) => s.employeeId === p.id);
    return {
      employeeId: p.id,
      name: p.displayName,
      skills: skills.get(p.id) ?? new Set(),
      weekHours: mine.reduce((sum, s) => sum + paidHours(s.startAt, s.endAt, s.breakMin), 0),
      preferredHours: p.preferredHoursPerWeek,
      ctx: {
        timezone: tz,
        otherShifts: mine.map((s) => ({ id: s.id, employeeId: p.id, startAt: s.startAt, endAt: s.endAt, breakMin: s.breakMin })),
        timeOff: timeOff
          .filter((t) => t.employeeId === p.id)
          .map((t) => ({ startDate: t.startDate, endDate: t.endDate, startTime: t.startTime, endTime: t.endTime, status: t.status })),
        availability: availability
          .filter((a) => a.employeeId === p.id)
          .map((a) => ({ dayOfWeek: a.dayOfWeek, startDate: a.startDate, endDate: a.endDate, startTime: a.startTime, endTime: a.endTime, type: a.type })),
        maxHoursPerWeek: p.maxHoursPerWeek,
        taggedToArea: tags.has(p.id),
        employeeName: p.displayName,
        otWarnHours: ot.warn,
        otRedHours: ot.red,
      },
    };
  });
  return rankCandidates(
    {
      positionId: slot.positionId,
      startAt: localToUtc(date, slot.startTime, tz),
      endAt: localToUtc(date, slot.endTime, tz),
      breakMin: slot.breakMin,
    },
    inputs,
  );
}

/**
 * Fill (or re-fill, or empty) one slot instance.
 *  - shiftId given (an open or inferred shift): set the person and the slotId.
 *  - otherwise: create a draft with the slot's times, the person's own pay job,
 *    and the slot label as the note.
 * A published shift that changes becomes edited_after_publish (publish sends it).
 * Confirming an inferred match without changing the person saves slotId only.
 */
export async function fillSlot(opts: {
  scheduleId: number;
  slotId: number;
  date: string;
  employeeId: string | null;
  shiftId?: string;
  actor?: Actor;
}): Promise<{ shiftId: string }> {
  const db = await getDb();
  const { sched, area, tz } = await loadSchedule(opts.scheduleId);
  const [slot] = await db.select().from(schema.slots).where(eq(schema.slots.id, opts.slotId));
  if (!slot || slot.workAreaId !== sched.workAreaId) throw Response.json({ error: "Slot not in this schedule's area" }, { status: 400 });
  const labels = (await areaSlots(sched.workAreaId)).map((s) => s.label);
  const wages = opts.employeeId
    ? await db.select().from(schema.employeeJobs).where(eq(schema.employeeJobs.employeeId, opts.employeeId))
    : [];
  const payJob = pickPayJob(wages, area?.squareJobIds ?? null, slot.squareJobId, area?.defaultSquareJobId ?? null);
  const now = new Date();

  if (opts.shiftId) {
    const [shift] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, opts.shiftId));
    if (!shift || shift.scheduleId !== opts.scheduleId) throw Response.json({ error: "Shift not in this schedule" }, { status: 400 });
    const samePerson = shift.employeeId === opts.employeeId;
    if (opts.employeeId && !samePerson) {
      const conflict = await findShiftConflict(opts.employeeId, shift.startAt, shift.endAt, shift.id);
      if (conflict) throw Response.json({ error: `Overlapping shift: ${conflict}` }, { status: 409 });
    }
    if (samePerson) {
      // confirming an inferred match: link it, touch nothing staff can see
      await db.update(schema.shifts).set({ slotId: slot.id }).where(eq(schema.shifts.id, shift.id));
    } else {
      const rest = parseSlotNote(shift.note, labels).rest;
      await db
        .update(schema.shifts)
        .set({
          slotId: slot.id,
          employeeId: opts.employeeId,
          squareJobId: payJob ?? shift.squareJobId,
          note: formatSlotNote(slot.label, rest),
          status: nextShiftStatus(shift.status, { type: "edited_here" }),
          updatedAt: now,
          ...stamp(opts.actor ?? "Roles view"),
        })
        .where(eq(schema.shifts.id, shift.id));
    }
    await recomputeWarnings(opts.scheduleId);
    return { shiftId: shift.id };
  }

  if (!payJob) throw Response.json({ error: "No Square job to pay this shift — set the slot's job on the Positions & Slots page" }, { status: 400 });
  const startAt = localToUtc(opts.date, slot.startTime, tz);
  const endAt = localToUtc(opts.date, slot.endTime, tz);
  if (opts.employeeId) {
    const conflict = await findShiftConflict(opts.employeeId, startAt, endAt);
    if (conflict) throw Response.json({ error: `Overlapping shift: ${conflict}` }, { status: 409 });
  }
  const [created] = await db
    .insert(schema.shifts)
    .values({
      scheduleId: opts.scheduleId,
      employeeId: opts.employeeId,
      squareJobId: payJob,
      startAt,
      endAt,
      breakMin: slot.breakMin,
      note: formatSlotNote(slot.label),
      slotId: slot.id,
      status: NEW_SHIFT_STATUS,
      createdAt: now,
      updatedAt: now,
      ...stamp(opts.actor ?? "Roles view"),
    })
    .returning({ id: schema.shifts.id });
  await recomputeWarnings(opts.scheduleId);
  return { shiftId: created.id };
}

export async function swapOrMoveSlot(opts: {
  scheduleId: number;
  sourceShiftId: string;
  targetShiftId?: string;
  targetSlotId?: number;
  targetDate?: string;
  actor?: Actor;
}): Promise<{ swapped?: true; moved?: true; shiftId: string }> {
  const db = await getDb();
  const { sched, area, tz } = await loadSchedule(opts.scheduleId);
  const inSchedule = async (id: string) => {
    const [s] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, id));
    if (!s || s.scheduleId !== opts.scheduleId || s.deleted) throw Response.json({ error: "Shift not in this schedule" }, { status: 400 });
    return s;
  };
  const source = await inSchedule(opts.sourceShiftId);
  const now = new Date();
  const areaJobIds = area?.squareJobIds ?? null;
  const areaDefault = area?.defaultSquareJobId ?? null;

  /** The pay job for `employeeId` on a shift, keeping `fallbackJob` if they hold nothing in the area. */
  const payJobFor = async (employeeId: string, fallbackJob: string): Promise<string> => {
    const wages = await db.select().from(schema.employeeJobs).where(eq(schema.employeeJobs.employeeId, employeeId));
    if (wages.some((w) => w.squareJobId === fallbackJob)) return fallbackJob; // already holds it — leave it
    return pickPayJob(wages, areaJobIds, fallbackJob, areaDefault) ?? fallbackJob;
  };

  if (opts.targetShiftId) {
    if (opts.targetShiftId === opts.sourceShiftId) return { swapped: true, shiftId: source.id };
    const target = await inSchedule(opts.targetShiftId);
    if (source.employeeId === target.employeeId) return { swapped: true, shiftId: source.id }; // same person — nothing to swap

    const both = [source.id, target.id];
    // Each person keeps their shift but lands on the OTHER shift's time — refuse if
    // that new time overlaps a third shift of theirs (the pair itself is ignored).
    for (const [emp, dest] of [
      [source.employeeId, target] as const, // source's person takes target's time
      [target.employeeId, source] as const, // target's person takes source's time
    ]) {
      if (!emp) continue;
      const conflict = await findShiftConflict(emp, dest.startAt, dest.endAt, both);
      if (conflict) throw Response.json({ error: `Overlapping shift: ${conflict}` }, { status: 409 });
    }

    // Each shift's job follows the role it now holds, as its (unchanged) person's own pay job.
    const sourceJob = source.employeeId ? await payJobFor(source.employeeId, target.squareJobId) : target.squareJobId;
    const targetJob = target.employeeId ? await payJobFor(target.employeeId, source.squareJobId) : source.squareJobId;
    // Swap the role (slot, times, break, note, job); employeeId and squareShiftId stay put.
    await db
      .update(schema.shifts)
      .set({
        slotId: target.slotId,
        startAt: target.startAt,
        endAt: target.endAt,
        breakMin: target.breakMin,
        note: target.note,
        squareJobId: sourceJob,
        status: nextShiftStatus(source.status, { type: "edited_here" }),
        updatedAt: now,
        ...stamp(opts.actor ?? "Roles view"),
      })
      .where(eq(schema.shifts.id, source.id));
    await db
      .update(schema.shifts)
      .set({
        slotId: source.slotId,
        startAt: source.startAt,
        endAt: source.endAt,
        breakMin: source.breakMin,
        note: source.note,
        squareJobId: targetJob,
        status: nextShiftStatus(target.status, { type: "edited_here" }),
        updatedAt: now,
        ...stamp(opts.actor ?? "Roles view"),
      })
      .where(eq(schema.shifts.id, target.id));
    await recomputeWarnings(opts.scheduleId);
    return { swapped: true, shiftId: source.id };
  }

  // MOVE into an empty slot cell
  if (!opts.targetSlotId || !opts.targetDate) throw Response.json({ error: "targetShiftId, or targetSlotId and targetDate, required" }, { status: 400 });
  const [slot] = await db.select().from(schema.slots).where(eq(schema.slots.id, opts.targetSlotId));
  if (!slot || slot.workAreaId !== sched.workAreaId) throw Response.json({ error: "Slot not in this schedule's area" }, { status: 400 });
  const startAt = localToUtc(opts.targetDate, slot.startTime, tz);
  const endAt = localToUtc(opts.targetDate, slot.endTime, tz);
  if (source.employeeId) {
    const conflict = await findShiftConflict(source.employeeId, startAt, endAt, source.id);
    if (conflict) throw Response.json({ error: `Overlapping shift: ${conflict}` }, { status: 409 });
  }
  const labels = (await areaSlots(sched.workAreaId)).map((s) => s.label);
  const rest = parseSlotNote(source.note, labels).rest;
  const job = source.employeeId
    ? pickPayJob(
        await db.select().from(schema.employeeJobs).where(eq(schema.employeeJobs.employeeId, source.employeeId)),
        areaJobIds,
        slot.squareJobId,
        areaDefault,
      )
    : (slot.squareJobId ?? source.squareJobId);
  await db
    .update(schema.shifts)
    .set({
      slotId: slot.id,
      squareJobId: job ?? source.squareJobId,
      startAt,
      endAt,
      breakMin: slot.breakMin,
      note: formatSlotNote(slot.label, rest),
      status: nextShiftStatus(source.status, { type: "edited_here" }),
      updatedAt: now,
      ...stamp(opts.actor ?? "Roles view"),
    })
    .where(eq(schema.shifts.id, source.id));
  await recomputeWarnings(opts.scheduleId);
  return { moved: true, shiftId: source.id };
}

/** Open draft shifts for every unfilled, unskipped slot instance this week (safe to repeat). */
export async function generateFromPattern(scheduleId: number, actor?: Actor): Promise<{ created: number }> {
  const roles = await loadRoles(scheduleId);
  let created = 0;
  for (const inst of roles.instances) {
    if (inst.skipped || roles.matches[inst.key]) continue;
    await fillSlot({ scheduleId, slotId: inst.slotId, date: inst.date, employeeId: null, actor });
    created++;
  }
  return { created };
}

/** Mark a slot as not needed (or needed again) on one day. */
export async function setSlotSkipped(scheduleId: number, slotId: number, date: string, skip: boolean) {
  const db = await getDb();
  const { sched } = await loadSchedule(scheduleId);
  const key = instanceKey(slotId, date);
  const set = new Set(sched.skippedSlots ?? []);
  if (skip) set.add(key);
  else set.delete(key);
  await db.update(schema.schedules).set({ skippedSlots: [...set] }).where(eq(schema.schedules.id, scheduleId));
}

/** Who has which position (for the Roster). */
export async function positionsForRoster() {
  const db = await getDb();
  const positions = await db.select().from(schema.positions).orderBy(asc(schema.positions.sortOrder), asc(schema.positions.name));
  const skills = await skillMap();
  return { positions, employeePositions: Object.fromEntries([...skills].map(([k, v]) => [k, [...v]])) };
}

