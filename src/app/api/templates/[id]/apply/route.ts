import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard, readJson } from "@/lib/api";
import { requireLocation } from "@/lib/auth";
import { ensureSchedule, findShiftConflict, recomputeWarnings } from "@/lib/services/schedule";
import { localToUtc, weekDates, weekStartOf } from "@/lib/time";
import { stripModLine } from "@/lib/notes";
import type { TemplateShift } from "../../route";
import { by, stamp } from "@/lib/shift-history";

type Ctx = { params: Promise<{ id: string }> };

export const POST = guard<Ctx>(async (req, ctx, manager) => {
  const { id } = await ctx.params;
  const body = await readJson<{ weekStart: string; includeAssignees?: boolean }>(req);
  if (!body.weekStart) return Response.json({ error: "weekStart required" }, { status: 400 });

  const db = await getDb();
  const [template] = await db
    .select()
    .from(schema.templates)
    .where(eq(schema.templates.id, Number(id)));
  if (!template) return Response.json({ error: "Template not found" }, { status: 404 });
  requireLocation(manager, template.locationId);

  const [location] = await db
    .select()
    .from(schema.locations)
    .where(eq(schema.locations.id, template.locationId));
  const tz = location?.timezone ?? "America/Denver";

  const weekStart = weekStartOf(body.weekStart);
  const sched = await ensureSchedule(template.locationId, template.workAreaId, weekStart);
  const dates = weekDates(weekStart);

  const templateShifts = (template.shifts ?? []) as TemplateShift[];
  if (templateShifts.length === 0) return Response.json({ created: 0 });

  // Insert one-by-one so the no-overlap rule holds; skip and report conflicts.
  const skipped: string[] = [];
  let created = 0;
  for (const t of templateShifts) {
    const date = dates[Math.min(6, Math.max(0, t.dow))];
    const startAt = localToUtc(date, t.startTime, tz);
    let endAt = localToUtc(date, t.endTime, tz);
    if (endAt <= startAt) endAt = new Date(endAt.getTime() + 24 * 3_600_000);
    const employeeId = body.includeAssignees === false ? null : t.employeeId;
    const conflict = await findShiftConflict(employeeId, startAt, endAt);
    if (conflict) {
      skipped.push(conflict);
      continue;
    }
    await db.insert(schema.shifts).values({
      scheduleId: sched.id,
      employeeId,
      squareJobId: t.squareJobId,
      startAt,
      endAt,
      breakMin: t.breakMin,
      note: stripModLine(t.note),
      ...stamp(by(manager, "from a template")),
    });
    created++;
  }

  await recomputeWarnings(sched.id);
  return Response.json({ created, scheduleId: sched.id, skipped });
});
