import { desc, eq, and } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { canAccessLocation, requireLocation } from "@/lib/auth";
import { utcToLocalDate, utcToLocalTime, weekDates } from "@/lib/time";
import { stripModLine } from "@/lib/notes";

export const GET = guard(async (_req, _ctx, manager) => {
  const db = await getDb();
  const templates = (
    await db.select().from(schema.templates).orderBy(desc(schema.templates.createdAt))
  ).filter((t) => canAccessLocation(manager, t.locationId));
  return Response.json({ templates });
});

export interface TemplateShift {
  dow: number; // 0–6 offset from week start (Mon=0)
  startTime: string;
  endTime: string;
  breakMin: number;
  squareJobId: string;
  employeeId: string | null;
  note: string | null;
}

export const POST = guard(async (req, _ctx, manager) => {
  const body = await readJson<{ name: string; scheduleId: number; includeAssignees?: boolean }>(req);
  if (!body.name?.trim() || !body.scheduleId) {
    return Response.json({ error: "name and scheduleId required" }, { status: 400 });
  }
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
  const dates = weekDates(sched.weekStart);

  const shiftRows = await db
    .select()
    .from(schema.shifts)
    .where(and(eq(schema.shifts.scheduleId, body.scheduleId), eq(schema.shifts.deleted, false)));

  const templateShifts: TemplateShift[] = shiftRows.map((s) => ({
    dow: Math.max(0, dates.indexOf(utcToLocalDate(s.startAt, tz))),
    startTime: utcToLocalTime(s.startAt, tz),
    endTime: utcToLocalTime(s.endAt, tz),
    breakMin: s.breakMin,
    squareJobId: s.squareJobId,
    employeeId: body.includeAssignees === false ? null : s.employeeId,
    note: stripModLine(s.note), // a template never stores a day's MOD
  }));

  const [template] = await db
    .insert(schema.templates)
    .values({
      name: body.name.trim(),
      locationId: sched.locationId,
      workAreaId: sched.workAreaId,
      shifts: templateShifts,
    })
    .returning();
  return Response.json({ template });
});
