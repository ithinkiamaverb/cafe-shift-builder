import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { requireLocation } from "@/lib/auth";
import { findShiftConflict, recomputeWarnings } from "@/lib/services/schedule";
import { shiftSpan, utcToLocalDate, utcToLocalTime } from "@/lib/time";
import { nextShiftStatus } from "@/lib/shift-status";
import { pickPayJob } from "@/lib/slots";
import { by, removeShifts, stamp } from "@/lib/shift-history";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = guard<Ctx>(async (req, ctx, manager) => {
  const { id } = await ctx.params;
  const body = await readJson<Partial<{
    employeeId: string | null;
    squareJobId: string;
    date: string;
    startTime: string;
    endTime: string;
    breakMin: number;
    note: string | null;
  }>>(req);

  const db = await getDb();
  const [shift] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, id));
  if (!shift) return Response.json({ error: "Not found" }, { status: 404 });
  const [sched] = await db
    .select()
    .from(schema.schedules)
    .where(eq(schema.schedules.id, shift.scheduleId));
  requireLocation(manager, sched.locationId);
  const [location] = await db
    .select()
    .from(schema.locations)
    .where(eq(schema.locations.id, sched.locationId));
  const tz = location?.timezone ?? "America/Denver";

  // rebuild times from current local values + overrides
  const date = body.date ?? utcToLocalDate(shift.startAt, tz);
  const startTime = body.startTime ?? utcToLocalTime(shift.startAt, tz);
  const endTime = body.endTime ?? utcToLocalTime(shift.endAt, tz);
  const { startAt, endAt } = shiftSpan(date, startTime, endTime, tz);

  // Hard block: moving/reassigning/retiming may not create an overlap
  const targetEmployee = body.employeeId !== undefined ? body.employeeId : shift.employeeId;
  const conflict = await findShiftConflict(targetEmployee, startAt, endAt, shift.id);
  if (conflict) {
    return Response.json({ error: `Overlapping shift: ${conflict}` }, { status: 409 });
  }

  let jobId = body.squareJobId;
  if (jobId === undefined && body.employeeId && body.employeeId !== shift.employeeId) {
    const theirs = await db
      .select()
      .from(schema.employeeJobs)
      .where(eq(schema.employeeJobs.employeeId, body.employeeId));
    if (theirs.length && !theirs.some((w) => w.squareJobId === shift.squareJobId)) {
      const [area] = await db
        .select()
        .from(schema.workAreas)
        .where(eq(schema.workAreas.id, sched.workAreaId));
      jobId = pickPayJob(theirs, area?.squareJobIds ?? null, null, null) ?? undefined;
    }
  }

  await db
    .update(schema.shifts)
    .set({
      ...(body.employeeId !== undefined && { employeeId: body.employeeId }),
      ...(jobId !== undefined && { squareJobId: jobId }),
      ...(body.breakMin !== undefined && { breakMin: body.breakMin }),
      ...(body.note !== undefined && { note: body.note }),
      startAt,
      endAt,
      status: nextShiftStatus(shift.status, { type: "edited_here" }),
      updatedAt: new Date(),
      ...stamp(by(manager)),
    })
    .where(eq(schema.shifts.id, id));

  await recomputeWarnings(shift.scheduleId);
  return Response.json({ ok: true });
});

export const DELETE = guard<Ctx>(async (_req, ctx, manager) => {
  const { id } = await ctx.params;
  const db = await getDb();
  const [shift] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, id));
  if (!shift) return Response.json({ error: "Not found" }, { status: 404 });
  const [shiftSched] = await db
    .select()
    .from(schema.schedules)
    .where(eq(schema.schedules.id, shift.scheduleId));
  requireLocation(manager, shiftSched.locationId);

  if (shift.squareShiftId) {
    // published in Square: soft-delete locally, removed from Square on next publish
    await db
      .update(schema.shifts)
      .set({ deleted: true, status: nextShiftStatus(shift.status, { type: "deleted_here" }), updatedAt: new Date(), ...stamp(by(manager)) })
      .where(eq(schema.shifts.id, id));
  } else {
    await removeShifts([id], by(manager));
  }
  await recomputeWarnings(shift.scheduleId);
  return Response.json({ ok: true });
});
