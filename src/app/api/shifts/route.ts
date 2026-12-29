import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { requireLocation } from "@/lib/auth";
import { findShiftConflict, recomputeWarnings } from "@/lib/services/schedule";
import { shiftSpan } from "@/lib/time";
import { by, stamp } from "@/lib/shift-history";

export const POST = guard(async (req, _ctx, manager) => {
  const body = await readJson<{
    scheduleId: number;
    employeeIds: Array<string | null>;
    squareJobId: string;
    date: string; // YYYY-MM-DD (location-local)
    startTime: string; // HH:MM
    endTime: string;
    breakMin?: number;
    note?: string;
  }>(req);

  if (!body.scheduleId || !body.squareJobId || !body.date || !body.startTime || !body.endTime) {
    return Response.json({ error: "Missing required fields" }, { status: 400 });
  }
  const employeeIds = body.employeeIds?.length ? body.employeeIds : [null];

  const db = await getDb();
  const [sched] = await db
    .select()
    .from(schema.schedules)
    .where(eq(schema.schedules.id, body.scheduleId));
  if (!sched) return Response.json({ error: "Schedule not found" }, { status: 404 });
  requireLocation(manager, sched.locationId);
  const [location] = await db
    .select()
    .from(schema.locations)
    .where(eq(schema.locations.id, sched.locationId));
  const tz = location?.timezone ?? "America/Denver";

  const { startAt, endAt } = shiftSpan(body.date, body.startTime, body.endTime, tz); // end ≤ start = overnight

  // Hard block: no overlapping shifts per employee, across all areas/locations.
  // All-or-nothing so a multi-assign never partially applies.
  const conflicts: string[] = [];
  for (const employeeId of employeeIds) {
    const conflict = await findShiftConflict(employeeId, startAt, endAt);
    if (conflict) conflicts.push(conflict);
  }
  if (conflicts.length > 0) {
    return Response.json(
      { error: `Overlapping shift${conflicts.length > 1 ? "s" : ""}: ${conflicts.join("; ")}` },
      { status: 409 },
    );
  }

  const created = await db
    .insert(schema.shifts)
    .values(
      employeeIds.map((employeeId) => ({
        scheduleId: body.scheduleId,
        employeeId,
        squareJobId: body.squareJobId,
        startAt,
        endAt,
        breakMin: body.breakMin ?? 0,
        note: body.note ?? null,
        ...stamp(by(manager)),
      })),
    )
    .returning();

  await recomputeWarnings(body.scheduleId);
  return Response.json({ created: created.length });
});
