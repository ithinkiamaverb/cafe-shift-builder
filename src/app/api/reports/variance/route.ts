import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { guard } from "@/lib/api";
import { canSeeEmployee, requireLocation } from "@/lib/auth";
import { ensureDailyData } from "@/lib/services/schedule";
import { localToUtc, paidHours, utcToLocalDate, weekDates, weekStartOf } from "@/lib/time";

/**
 * Scheduled vs actual variance for one location + week: per-employee and
 * per-day scheduled hours/cost (from local shifts, all areas) against actual
 * hours/cost (Square timecards via daily_actuals), plus sales and labor %.
 */
export const GET = guard(async (req, _ctx, manager) => {
  const url = new URL(req.url);
  const locationId = url.searchParams.get("locationId");
  const weekStartRaw = url.searchParams.get("weekStart");
  if (!locationId || !weekStartRaw) {
    return Response.json({ error: "locationId and weekStart required" }, { status: 400 });
  }
  requireLocation(manager, locationId);

  const db = await getDb();
  const [location] = await db.select().from(schema.locations).where(eq(schema.locations.id, locationId));
  if (!location) return Response.json({ error: "Location not found" }, { status: 404 });
  const tz = location.timezone;
  const weekStart = weekStartOf(weekStartRaw);
  const dates = weekDates(weekStart);

  const wages = await db.select().from(schema.employeeJobs);
  const rateFor = (employeeId: string | null, jobId: string): number => {
    if (!employeeId) return 0;
    const exact = wages.find((w) => w.employeeId === employeeId && w.squareJobId === jobId);
    const any = wages.find((w) => w.employeeId === employeeId && w.hourlyRateCents != null);
    return exact?.hourlyRateCents ?? any?.hourlyRateCents ?? 0;
  };

  const { salesByDate, actualsByDate } = await ensureDailyData(location, dates, rateFor);

  const rangeStart = localToUtc(dates[0], "00:00", tz);
  const rangeEnd = new Date(localToUtc(dates[6], "00:00", tz).getTime() + 24 * 3_600_000);
  const shiftRows = await db
    .select({
      employeeId: schema.shifts.employeeId,
      squareJobId: schema.shifts.squareJobId,
      startAt: schema.shifts.startAt,
      endAt: schema.shifts.endAt,
      breakMin: schema.shifts.breakMin,
    })
    .from(schema.shifts)
    .innerJoin(schema.schedules, eq(schema.shifts.scheduleId, schema.schedules.id))
    .where(
      and(
        eq(schema.schedules.locationId, locationId),
        eq(schema.shifts.deleted, false),
        gte(schema.shifts.startAt, rangeStart),
        lt(schema.shifts.startAt, rangeEnd),
      ),
    );

  const employees = (await db.select().from(schema.employees)).filter((e) =>
    canSeeEmployee(manager, e.assignedLocationIds),
  );
  const nameById = new Map(employees.map((e) => [e.id, e.displayName]));

  // per-employee aggregation
  const perEmployee = new Map<
    string,
    { scheduledH: number; scheduledCents: number; actualH: number; actualCents: number }
  >();
  const bump = (id: string) => {
    if (!perEmployee.has(id)) {
      perEmployee.set(id, { scheduledH: 0, scheduledCents: 0, actualH: 0, actualCents: 0 });
    }
    return perEmployee.get(id)!;
  };
  for (const s of shiftRows) {
    if (!s.employeeId) continue;
    const h = paidHours(s.startAt, s.endAt, s.breakMin);
    const e = bump(s.employeeId);
    e.scheduledH += h;
    e.scheduledCents += Math.round(h * rateFor(s.employeeId, s.squareJobId));
  }
  for (const d of dates) {
    for (const a of actualsByDate.get(d) ?? []) {
      const e = bump(a.employeeId);
      e.actualH += a.minutes / 60;
      e.actualCents += a.costCents;
    }
  }

  // per-day aggregation
  const perDay = dates.map((d) => {
    const dayShifts = shiftRows.filter((s) => utcToLocalDate(s.startAt, tz) === d);
    const scheduledH = dayShifts.reduce((sum, s) => sum + paidHours(s.startAt, s.endAt, s.breakMin), 0);
    const scheduledCents = dayShifts.reduce(
      (sum, s) => sum + Math.round(paidHours(s.startAt, s.endAt, s.breakMin) * rateFor(s.employeeId, s.squareJobId)),
      0,
    );
    const actuals = actualsByDate.get(d) ?? [];
    const actualH = actuals.reduce((sum, a) => sum + a.minutes, 0) / 60;
    const actualCents = actuals.reduce((sum, a) => sum + a.costCents, 0);
    const salesCents = salesByDate.get(d) ?? null;
    return {
      date: d,
      scheduledH,
      scheduledCents,
      actualH,
      actualCents,
      hasActuals: actualsByDate.has(d),
      salesCents,
      laborPct: salesCents && salesCents > 0 ? Math.round((actualCents / salesCents) * 100) : null,
    };
  });

  const employeeRows = [...perEmployee.entries()]
    .map(([employeeId, v]) => ({
      employeeId,
      name: nameById.get(employeeId) ?? employeeId,
      ...v,
      varianceH: v.actualH - v.scheduledH,
    }))
    .filter((r) => nameById.has(r.employeeId)) // hide employees outside manager's scope
    .sort((a, b) => Math.abs(b.varianceH) - Math.abs(a.varianceH));

  return Response.json({ location: { id: location.id, name: location.name }, weekStart, perDay, employees: employeeRows });
});
