import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { requireLocation } from "@/lib/auth";
import { ensureSchedule, findShiftConflict, recomputeWarnings } from "@/lib/services/schedule";
import { summarizeWarnings, type ShiftWarning } from "@/lib/guardrails/engine";
import { addLocalDays, weekStartOf } from "@/lib/time";
import { stripModLine } from "@/lib/notes";
import { by, stamp } from "@/lib/shift-history";

export const POST = guard(async (req, _ctx, manager) => {
  const body = await readJson<{
    locationId: string;
    workAreaId: number;
    weekStart: string;
    includeAssignees?: boolean;
  }>(req);
  if (!body.locationId || !body.workAreaId || !body.weekStart) {
    return Response.json({ error: "locationId, workAreaId, weekStart required" }, { status: 400 });
  }
  requireLocation(manager, body.locationId);

  const db = await getDb();
  const target = weekStartOf(body.weekStart);
  const prev = weekStartOf(
    new Date(new Date(`${target}T12:00:00`).getTime() - 7 * 24 * 3_600_000)
      .toISOString()
      .slice(0, 10),
  );

  const [prevSched] = await db
    .select()
    .from(schema.schedules)
    .where(
      and(
        eq(schema.schedules.locationId, body.locationId),
        eq(schema.schedules.workAreaId, body.workAreaId),
        eq(schema.schedules.weekStart, prev),
      ),
    );
  if (!prevSched) {
    return Response.json({ error: `No schedule found for week of ${prev}` }, { status: 404 });
  }

  const prevShifts = await db
    .select()
    .from(schema.shifts)
    .where(and(eq(schema.shifts.scheduleId, prevSched.id), eq(schema.shifts.deleted, false)));
  if (prevShifts.length === 0) {
    return Response.json({ error: "Previous week has no shifts" }, { status: 404 });
  }

  const targetSched = await ensureSchedule(body.locationId, body.workAreaId, target);
  const [location] = await db
    .select({ timezone: schema.locations.timezone })
    .from(schema.locations)
    .where(eq(schema.locations.id, body.locationId));
  const tz = location?.timezone ?? "America/Denver";

  // Insert one-by-one so the no-overlap rule holds; skip and report conflicts
  // (e.g. the employee already has a shift that week in another area).
  const skipped: string[] = [];
  let copied = 0;
  for (const s of prevShifts) {
    const employeeId = body.includeAssignees === false ? null : s.employeeId;
    // Same local wall-clock time a week later, so a DST change can't move it.
    const startAt = addLocalDays(s.startAt, 7, tz);
    const endAt = addLocalDays(s.endAt, 7, tz);
    const conflict = await findShiftConflict(employeeId, startAt, endAt);
    if (conflict) {
      skipped.push(conflict);
      continue;
    }
    await db.insert(schema.shifts).values({
      scheduleId: targetSched.id,
      employeeId,
      squareJobId: s.squareJobId,
      slotId: s.slotId, // a role filled by hand stays filled in the copy
      startAt,
      endAt,
      breakMin: s.breakMin,
      note: stripModLine(s.note), // MODs are per day: the copy starts without last week's
      ...stamp(by(manager, "copied from the week before")),
    });
    copied++;
  }

  const shifts = await recomputeWarnings(targetSched.id);
  const conflictReport = summarizeWarnings(
    shifts.map((s) => ({ id: s.id, warnings: s.warnings as ShiftWarning[] })),
  );
  return Response.json({ copied, scheduleId: targetSched.id, conflictReport, skipped });
});
