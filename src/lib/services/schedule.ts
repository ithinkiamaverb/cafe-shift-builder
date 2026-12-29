import { and, desc, eq, gte, inArray, isNotNull, lt, ne } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { evaluateShift, shiftLengthWarning, summarizeWarnings, type ShiftWarning } from "@/lib/guardrails/engine";
import { SquareClient } from "@/lib/square/client";
import { getWeather } from "@/lib/weather";
import {
  addDaysStr,
  localToUtc,
  paidHours,
  sameWeekdaySamples,
  utcToLocalDate,
  utcToLocalTime,
  weekDates,
} from "@/lib/time";
import { nextShiftStatus } from "@/lib/shift-status";
import { stamp, type Actor } from "@/lib/shift-history";

/**
 * Hard constraint: one employee can never hold two overlapping shifts —
 * across every schedule, area, and location. Returns a human-readable
 * description of the conflicting shift, or null if the slot is free.
 * (Open shifts — employeeId null — are exempt.)
 */
export async function findShiftConflict(
  employeeId: string | null,
  startAt: Date,
  endAt: Date,
  excludeShiftId?: string | string[],
): Promise<string | null> {
  if (!employeeId) return null;
  const db = await getDb();
  const conditions = [
    eq(schema.shifts.employeeId, employeeId),
    eq(schema.shifts.deleted, false),
    lt(schema.shifts.startAt, endAt),
    gte(schema.shifts.endAt, new Date(startAt.getTime() + 1)), // strict overlap; back-to-back OK
  ];
  // One or more shifts to ignore — a swap compares each person against every
  // shift except the two being swapped (which are about to trade people).
  const excludes = (Array.isArray(excludeShiftId) ? excludeShiftId : excludeShiftId ? [excludeShiftId] : []).filter(Boolean);
  for (const ex of excludes) conditions.push(ne(schema.shifts.id, ex));

  const [hit] = await db
    .select({
      startAt: schema.shifts.startAt,
      endAt: schema.shifts.endAt,
      areaName: schema.workAreas.name,
      locationName: schema.locations.name,
      timezone: schema.locations.timezone,
      employeeName: schema.employees.displayName,
    })
    .from(schema.shifts)
    .innerJoin(schema.schedules, eq(schema.shifts.scheduleId, schema.schedules.id))
    .innerJoin(schema.workAreas, eq(schema.schedules.workAreaId, schema.workAreas.id))
    .innerJoin(schema.locations, eq(schema.schedules.locationId, schema.locations.id))
    .innerJoin(schema.employees, eq(schema.shifts.employeeId, schema.employees.id))
    .where(and(...conditions))
    .limit(1);

  if (!hit) return null;
  const tz = hit.timezone;
  return `${hit.employeeName} already works ${utcToLocalDate(hit.startAt, tz)} ${utcToLocalTime(hit.startAt, tz)}–${utcToLocalTime(hit.endAt, tz)} (${hit.areaName} @ ${hit.locationName})`;
}

export async function ensureSchedule(locationId: string, workAreaId: number, weekStart: string) {
  const db = await getDb();
  await db
    .insert(schema.schedules)
    .values({ locationId, workAreaId, weekStart })
    .onConflictDoNothing();
  const [sched] = await db
    .select()
    .from(schema.schedules)
    .where(
      and(
        eq(schema.schedules.locationId, locationId),
        eq(schema.schedules.workAreaId, workAreaId),
        eq(schema.schedules.weekStart, weekStart),
      ),
    );
  return sched;
}

export async function getOtThresholds(): Promise<{ warn: number; red: number }> {
  const db = await getDb();
  const rows = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, "overtime"));
  const v = rows[0]?.value as { warn?: number; red?: number } | undefined;
  return { warn: v?.warn ?? 38, red: v?.red ?? 40 };
}

/**
 * Recompute warnings for every (non-deleted) shift in a schedule's week and
 * persist them. Returns shifts with fresh warnings.
 */
export async function recomputeWarnings(scheduleId: number) {
  const db = await getDb();
  const [sched] = await db.select().from(schema.schedules).where(eq(schema.schedules.id, scheduleId));
  if (!sched) throw new Error("schedule not found");
  const [location] = await db.select().from(schema.locations).where(eq(schema.locations.id, sched.locationId));
  const tz = location?.timezone ?? "America/Denver";
  const ot = await getOtThresholds();

  const dates = weekDates(sched.weekStart);
  const weekStartUtc = localToUtc(dates[0], "00:00", tz);
  const weekEndUtc = new Date(localToUtc(dates[6], "00:00", tz).getTime() + 24 * 3_600_000);

  const shifts = await db
    .select()
    .from(schema.shifts)
    .where(and(eq(schema.shifts.scheduleId, scheduleId), eq(schema.shifts.deleted, false)));

  const employeeIds = [...new Set(shifts.map((s) => s.employeeId).filter((x): x is string => !!x))];

  // ALL shifts for these employees in a ±1 week window, across every schedule.
  // Week slice → double-booking and weekly hours; full window → consecutive-day
  // runs that cross week boundaries.
  const WEEK_MS = 7 * 24 * 3_600_000;
  const wideShifts = employeeIds.length
    ? await db
        .select()
        .from(schema.shifts)
        .where(
          and(
            inArray(schema.shifts.employeeId, employeeIds),
            gte(schema.shifts.startAt, new Date(weekStartUtc.getTime() - WEEK_MS)),
            lt(schema.shifts.startAt, new Date(weekEndUtc.getTime() + WEEK_MS)),
            eq(schema.shifts.deleted, false),
          ),
        )
    : [];
  const globalShifts = wideShifts.filter(
    (g) => g.startAt >= weekStartUtc && g.startAt < weekEndUtc,
  );

  const timeOffRows = employeeIds.length
    ? await db.select().from(schema.timeOff).where(inArray(schema.timeOff.employeeId, employeeIds))
    : [];
  const availabilityRows = employeeIds.length
    ? await db.select().from(schema.availability).where(inArray(schema.availability.employeeId, employeeIds))
    : [];
  const tagRows = employeeIds.length
    ? await db
        .select()
        .from(schema.employeeTags)
        .where(
          and(
            inArray(schema.employeeTags.employeeId, employeeIds),
            eq(schema.employeeTags.workAreaId, sched.workAreaId),
          ),
        )
    : [];
  const taggedSet = new Set(tagRows.map((t) => t.employeeId));
  const employeeRows = employeeIds.length
    ? await db.select().from(schema.employees).where(inArray(schema.employees.id, employeeIds))
    : [];
  const employeeById = new Map(employeeRows.map((e) => [e.id, e]));

  const results: Array<typeof shifts[number] & { warnings: ShiftWarning[] }> = [];
  for (const s of shifts) {
    let warnings: ShiftWarning[] = [];
    if (s.employeeId) {
      const emp = employeeById.get(s.employeeId);
      warnings = evaluateShift(
        { id: s.id, employeeId: s.employeeId, startAt: s.startAt, endAt: s.endAt, breakMin: s.breakMin },
        {
          timezone: tz,
          otherShifts: globalShifts
            .filter((g) => g.employeeId === s.employeeId && g.id !== s.id)
            .map((g) => ({ id: g.id, employeeId: g.employeeId, startAt: g.startAt, endAt: g.endAt, breakMin: g.breakMin })),
          surroundingShifts: wideShifts
            .filter((g) => g.employeeId === s.employeeId && g.id !== s.id)
            .map((g) => ({ id: g.id, employeeId: g.employeeId, startAt: g.startAt, endAt: g.endAt, breakMin: g.breakMin })),
          timeOff: timeOffRows
            .filter((t) => t.employeeId === s.employeeId)
            .map((t) => ({
              startDate: t.startDate,
              endDate: t.endDate,
              startTime: t.startTime,
              endTime: t.endTime,
              status: t.status,
            })),
          availability: availabilityRows
            .filter((a) => a.employeeId === s.employeeId)
            .map((a) => ({
              dayOfWeek: a.dayOfWeek,
              startDate: a.startDate,
              endDate: a.endDate,
              startTime: a.startTime,
              endTime: a.endTime,
              type: a.type,
            })),
          maxHoursPerWeek: emp?.maxHoursPerWeek ?? null,
          taggedToArea: taggedSet.has(s.employeeId),
          employeeName: emp?.displayName ?? "Unknown",
          otWarnHours: ot.warn,
          otRedHours: ot.red,
        },
      );
    }
    const length = shiftLengthWarning(s, tz);
    if (length) warnings = [length, ...warnings];
    await db.update(schema.shifts).set({ warnings }).where(eq(schema.shifts.id, s.id));
    results.push({ ...s, warnings });
  }
  return results;
}

export interface LastWeekComp {
  date: string; // the view-week date this column describes
  hours: number; // avg per sampled same-weekday: actual hours by area-tagged staff
  costCents: number; // avg location-wide labor cost per sampled day
  salesCents: number | null; // avg net sales per sampled day (null = unavailable)
  laborPct: number | null; // Σcost / Σsales across sampled days with sales
  source: "actual" | "scheduled"; // actual = Square timecards; scheduled = fallback
  sampleCount: number; // how many days went into the average
}

// Don't hammer Square on every bundle load when fetches fail
// (no token, demo location, sandbox without data): back off per location.
const salesBackoff = new Map<string, number>();
const actualsBackoff = new Map<string, number>();
const SALES_BACKOFF_MS = 10 * 60_000;
// A saved day is trusted only once it is settled: timecards get fixed until payday
// (missed punches), sales move with late refunds. Newer days are re-read from Square.
const ACTUALS_SETTLED_DAYS = 14;
const SALES_SETTLED_DAYS = 3;

/**
 * Ensure daily sales (Square Orders) and actual labor (Square Timecards) are
 * cached for the given location-local dates; returns lookup maps. Shared by
 * the builder comps row and the variance report. Failures back off per
 * location and degrade to missing entries — never throw.
 */
export async function ensureDailyData(
  location: { id: string; timezone: string },
  dates: string[],
  rateFor: (employeeId: string | null, jobId: string) => number,
): Promise<{
  salesByDate: Map<string, number>;
  actualsByDate: Map<string, Array<{ employeeId: string; minutes: number; costCents: number }>>;
}> {
  const db = await getDb();
  const tz = location.timezone;
  const sorted = [...dates].sort();

  const cached = await db
    .select()
    .from(schema.dailySales)
    .where(and(eq(schema.dailySales.locationId, location.id), inArray(schema.dailySales.date, sorted)));
  const todayLocal = utcToLocalDate(new Date(), tz);
  const settled = (d: string, days: number) => d <= addDaysStr(todayLocal, -days);
  const salesByDate = new Map(
    cached.filter((c) => settled(c.date, SALES_SETTLED_DAYS)).map((c) => [c.date, c.netSalesCents]),
  );

  const missing = sorted.filter((d) => !salesByDate.has(d));
  if (missing.length > 0 && Date.now() > (salesBackoff.get(location.id) ?? 0)) {
    try {
      const square = new SquareClient();
      for (const d of missing) {
        const dayStart = localToUtc(d, "00:00", tz);
        const dayEnd = new Date(dayStart.getTime() + 24 * 3_600_000);
        const net = await square.getNetSales(location.id, dayStart.toISOString(), dayEnd.toISOString());
        await db
          .insert(schema.dailySales)
          .values({ locationId: location.id, date: d, netSalesCents: net })
          .onConflictDoUpdate({
            target: [schema.dailySales.locationId, schema.dailySales.date],
            set: { netSalesCents: net, fetchedAt: new Date() },
          });
        salesByDate.set(d, net);
      }
    } catch {
      salesBackoff.set(location.id, Date.now() + SALES_BACKOFF_MS);
    }
  }

  const cachedActuals = await db
    .select()
    .from(schema.dailyActuals)
    .where(
      and(eq(schema.dailyActuals.locationId, location.id), inArray(schema.dailyActuals.date, sorted)),
    );
  // An empty saved day is treated as missing: days were once saved while reading the
  // sandbox (no timecards), and a day with real shifts never has zero timecards.
  const actualsByDate = new Map(
    cachedActuals
      .filter((c) => settled(c.date, ACTUALS_SETTLED_DAYS) && Array.isArray(c.data) && c.data.length > 0)
      .map((c) => [c.date, c.data]),
  );

  const missingActuals = sorted.filter((d) => !actualsByDate.has(d));
  if (missingActuals.length > 0 && Date.now() > (actualsBackoff.get(location.id) ?? 0)) {
    try {
      const square = new SquareClient();
      const fetchStart = localToUtc(sorted[0], "00:00", tz);
      const fetchEnd = new Date(
        localToUtc(sorted[sorted.length - 1], "00:00", tz).getTime() + 24 * 3_600_000,
      );
      const timecards = await square.searchTimecards(
        location.id,
        fetchStart.toISOString(),
        fetchEnd.toISOString(),
      );
      const byDate = new Map<string, Map<string, { minutes: number; costCents: number }>>();
      for (const tc of timecards) {
        if (!tc.team_member_id || !tc.start_at || !tc.end_at) continue;
        const start = new Date(tc.start_at);
        const end = new Date(tc.end_at);
        let minutes = Math.max(0, (end.getTime() - start.getTime()) / 60_000);
        for (const b of tc.breaks ?? []) {
          if (!b.is_paid && b.start_at && b.end_at) {
            minutes -= Math.max(
              0,
              (new Date(b.end_at).getTime() - new Date(b.start_at).getTime()) / 60_000,
            );
          }
        }
        minutes = Math.round(minutes);
        const rate = tc.wage?.hourly_rate?.amount ?? rateFor(tc.team_member_id, "");
        const costCents = Math.round((minutes / 60) * rate);
        const d = utcToLocalDate(start, tz);
        const day = byDate.get(d) ?? new Map();
        const prev = day.get(tc.team_member_id) ?? { minutes: 0, costCents: 0 };
        day.set(tc.team_member_id, {
          minutes: prev.minutes + minutes,
          costCents: prev.costCents + costCents,
        });
        byDate.set(d, day);
      }
      for (const d of missingActuals) {
        const data = [...(byDate.get(d) ?? new Map()).entries()].map(([employeeId, v]) => ({
          employeeId,
          minutes: (v as { minutes: number }).minutes,
          costCents: (v as { costCents: number }).costCents,
        }));
        await db
          .insert(schema.dailyActuals)
          .values({ locationId: location.id, date: d, data })
          .onConflictDoUpdate({
            target: [schema.dailyActuals.locationId, schema.dailyActuals.date],
            set: { data, fetchedAt: new Date() },
          });
        actualsByDate.set(d, data);
      }
    } catch {
      actualsBackoff.set(location.id, Date.now() + SALES_BACKOFF_MS);
    }
  }

  return { salesByDate, actualsByDate };
}

/**
 * Rolling 5-week actuals row: for each weekday of the viewed week, average
 * the last 5 COMPLETED same-weekdays (skipping future dates — managers build
 * 1–2 weeks ahead). Hours = Square timecard actuals for employees currently
 * tagged to this area; labor % = Σ location-wide actual cost ÷ Σ net sales
 * across the sampled days. Both cached per day (daily_actuals, daily_sales).
 * Weekdays with no timecard data at all fall back to averaged scheduled
 * numbers, marked source="scheduled". Fetch failures never break the builder.
 */
export async function getLastWeekComps(
  location: { id: string; timezone: string },
  workAreaId: number,
  weekStart: string,
): Promise<LastWeekComp[]> {
  const db = await getDb();
  const tz = location.timezone;
  const viewDates = weekDates(weekStart);
  const todayLocal = utcToLocalDate(new Date(), tz);
  const samplesFor = new Map(viewDates.map((d) => [d, sameWeekdaySamples(d, todayLocal, 5)]));
  const allDates = [...new Set([...samplesFor.values()].flat())].sort();
  if (allDates.length === 0) {
    return viewDates.map((d) => ({
      date: d,
      hours: 0,
      costCents: 0,
      salesCents: null,
      laborPct: null,
      source: "scheduled" as const,
      sampleCount: 0,
    }));
  }
  const rangeStart = localToUtc(allDates[0], "00:00", tz);
  const rangeEnd = new Date(
    localToUtc(allDates[allDates.length - 1], "00:00", tz).getTime() + 24 * 3_600_000,
  );

  // all shifts at this location across the whole sample range (fallback data)
  const rows = await db
    .select({
      employeeId: schema.shifts.employeeId,
      squareJobId: schema.shifts.squareJobId,
      startAt: schema.shifts.startAt,
      endAt: schema.shifts.endAt,
      breakMin: schema.shifts.breakMin,
      workAreaId: schema.schedules.workAreaId,
    })
    .from(schema.shifts)
    .innerJoin(schema.schedules, eq(schema.shifts.scheduleId, schema.schedules.id))
    .where(
      and(
        eq(schema.schedules.locationId, location.id),
        eq(schema.shifts.deleted, false),
        gte(schema.shifts.startAt, rangeStart),
        lt(schema.shifts.startAt, rangeEnd),
      ),
    );

  // full wage table (small) — used for timecards missing a wage and the fallback
  const wages = await db.select().from(schema.employeeJobs);
  const rateFor = (employeeId: string | null, jobId: string): number => {
    if (!employeeId) return 0;
    const exact = wages.find((w) => w.employeeId === employeeId && w.squareJobId === jobId);
    const any = wages.find((w) => w.employeeId === employeeId && w.hourlyRateCents != null);
    return exact?.hourlyRateCents ?? any?.hourlyRateCents ?? 0;
  };

  // employees currently tagged to this area (the "actuals" hours filter)
  const tagRows = await db
    .select()
    .from(schema.employeeTags)
    .where(eq(schema.employeeTags.workAreaId, workAreaId));
  const taggedSet = new Set(tagRows.map((t) => t.employeeId));

  const { salesByDate, actualsByDate } = await ensureDailyData(location, allDates, rateFor);

  // per-sampled-day values
  const actualDay = (d: string) => {
    const data = actualsByDate.get(d);
    if (!data || data.length === 0) return null;
    return {
      hours: data.filter((a) => taggedSet.has(a.employeeId)).reduce((s, a) => s + a.minutes, 0) / 60,
      costCents: data.reduce((s, a) => s + a.costCents, 0),
    };
  };
  const scheduledDay = (d: string) => {
    const dayRows = rows.filter((r) => utcToLocalDate(r.startAt, tz) === d);
    if (dayRows.length === 0) return null;
    return {
      hours: dayRows
        .filter((r) => r.workAreaId === workAreaId)
        .reduce((sum, r) => sum + paidHours(r.startAt, r.endAt, r.breakMin), 0),
      costCents: dayRows.reduce(
        (sum, r) =>
          sum + Math.round(paidHours(r.startAt, r.endAt, r.breakMin) * rateFor(r.employeeId, r.squareJobId)),
        0,
      ),
    };
  };

  return viewDates.map((d) => {
    const samples = samplesFor.get(d) ?? [];
    let days = samples
      .map((s) => ({ date: s, value: actualDay(s) }))
      .filter((x): x is { date: string; value: { hours: number; costCents: number } } => !!x.value);
    let source: "actual" | "scheduled" = "actual";
    if (days.length === 0) {
      // no timecard data for any sampled day → average scheduled instead
      days = samples
        .map((s) => ({ date: s, value: scheduledDay(s) }))
        .filter((x): x is { date: string; value: { hours: number; costCents: number } } => !!x.value);
      source = "scheduled";
    }
    if (days.length === 0) {
      return { date: d, hours: 0, costCents: 0, salesCents: null, laborPct: null, source, sampleCount: 0 };
    }

    const hours = days.reduce((s, x) => s + x.value.hours, 0) / days.length;
    const costCents = Math.round(days.reduce((s, x) => s + x.value.costCents, 0) / days.length);

    // labor % is weighted: Σcost / Σsales over sampled days that have sales
    const withSales = days.filter((x) => (salesByDate.get(x.date) ?? 0) > 0);
    const sumSales = withSales.reduce((s, x) => s + (salesByDate.get(x.date) ?? 0), 0);
    const sumCost = withSales.reduce((s, x) => s + x.value.costCents, 0);

    return {
      date: d,
      hours,
      costCents,
      salesCents: withSales.length > 0 ? Math.round(sumSales / withSales.length) : null,
      laborPct: sumSales > 0 ? Math.round((sumCost / sumSales) * 100) : null,
      source,
      sampleCount: days.length,
    };
  });
}

/** Everything the builder page needs for one location+area+week. */
export async function getScheduleBundle(locationId: string, workAreaId: number, weekStart: string) {
  const db = await getDb();
  const [location] = await db.select().from(schema.locations).where(eq(schema.locations.id, locationId));
  if (!location) throw new Error("location not found");
  const [area] = await db.select().from(schema.workAreas).where(eq(schema.workAreas.id, workAreaId));
  if (!area) throw new Error("work area not found");

  const sched = await ensureSchedule(locationId, workAreaId, weekStart);
  const shifts = await recomputeWarnings(sched.id);

  // tagged employees for this area + everyone at the location (borrow toggle)
  const tagRows = await db
    .select()
    .from(schema.employeeTags)
    .where(eq(schema.employeeTags.workAreaId, workAreaId));
  const taggedIds = new Set(tagRows.map((t) => t.employeeId));

  const allEmployees = await db
    .select()
    .from(schema.employees)
    .where(eq(schema.employees.status, "ACTIVE"));
  const atLocation = allEmployees.filter(
    (e) => (e.assignedLocationIds ?? []).length === 0 || (e.assignedLocationIds ?? []).includes(locationId),
  );

  const empIds = atLocation.map((e) => e.id);
  const wages = empIds.length
    ? await db.select().from(schema.employeeJobs).where(inArray(schema.employeeJobs.employeeId, empIds))
    : [];
  const jobRows = await db.select().from(schema.jobs);
  const timeOffRows = empIds.length
    ? await db.select().from(schema.timeOff).where(inArray(schema.timeOff.employeeId, empIds))
    : [];
  const availabilityRows = empIds.length
    ? await db.select().from(schema.availability).where(inArray(schema.availability.employeeId, empIds))
    : [];

  const visible = shifts.filter((s) => !s.deleted);
  // `shifts` comes from recomputeWarnings, which leaves deleted rows out, so it can
  // never count them. Count deletions still owed to Square straight from the table
  // (a deleted shift that never reached Square needs no publish).
  const pendingDeleteRows = await db
    .select({ id: schema.shifts.id })
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.scheduleId, sched.id),
        eq(schema.shifts.deleted, true),
        isNotNull(schema.shifts.squareShiftId),
      ),
    );
  const lastWeek = await getLastWeekComps(location, workAreaId, weekStart);
  const noteRows = await db
    .select()
    .from(schema.dayNotes)
    .where(and(eq(schema.dayNotes.locationId, locationId), inArray(schema.dayNotes.date, weekDates(weekStart))));
  const weather =
    location.latitude != null && location.longitude != null
      ? await getWeather(location.latitude, location.longitude, location.timezone, weekDates(weekStart))
      : null;

  // Shifts these employees hold OUTSIDE this schedule (other locations and
  // other areas) during this week — shown as info tiles in the grid so a
  // manager can see "already scheduled elsewhere" like time-off shading.
  const dates = weekDates(weekStart);
  const tz = location.timezone;
  const weekStartUtc = localToUtc(dates[0], "00:00", tz);
  const weekEndUtc = new Date(localToUtc(dates[6], "00:00", tz).getTime() + 24 * 3_600_000);
  const externalRows = empIds.length
    ? await db
        .select({
          employeeId: schema.shifts.employeeId,
          startAt: schema.shifts.startAt,
          endAt: schema.shifts.endAt,
          scheduleId: schema.shifts.scheduleId,
          areaName: schema.workAreas.name,
          locationId: schema.schedules.locationId,
          locationName: schema.locations.name,
        })
        .from(schema.shifts)
        .innerJoin(schema.schedules, eq(schema.shifts.scheduleId, schema.schedules.id))
        .innerJoin(schema.workAreas, eq(schema.schedules.workAreaId, schema.workAreas.id))
        .innerJoin(schema.locations, eq(schema.schedules.locationId, schema.locations.id))
        .where(
          and(
            ne(schema.shifts.scheduleId, sched.id),
            eq(schema.shifts.deleted, false),
            inArray(schema.shifts.employeeId, empIds),
            gte(schema.shifts.startAt, weekStartUtc),
            lt(schema.shifts.startAt, weekEndUtc),
          ),
        )
    : [];
  const externalShifts = externalRows
    .filter((r): r is typeof r & { employeeId: string } => !!r.employeeId)
    .map((r) => ({
      employeeId: r.employeeId,
      date: utcToLocalDate(r.startAt, tz),
      startTime: utcToLocalTime(r.startAt, tz),
      endTime: utcToLocalTime(r.endAt, tz),
      sameLocation: r.locationId === location.id,
      label: r.locationId === location.id ? r.areaName : r.locationName,
    }));
  const otherAreaRows = await db
    .select({
      employeeId: schema.shifts.employeeId,
      squareJobId: schema.shifts.squareJobId,
      startAt: schema.shifts.startAt,
      endAt: schema.shifts.endAt,
      breakMin: schema.shifts.breakMin,
      areaName: schema.workAreas.name,
    })
    .from(schema.shifts)
    .innerJoin(schema.schedules, eq(schema.shifts.scheduleId, schema.schedules.id))
    .innerJoin(schema.workAreas, eq(schema.schedules.workAreaId, schema.workAreas.id))
    .where(
      and(
        eq(schema.schedules.locationId, location.id),
        ne(schema.shifts.scheduleId, sched.id),
        eq(schema.shifts.deleted, false),
        gte(schema.shifts.startAt, weekStartUtc),
        lt(schema.shifts.startAt, weekEndUtc),
      ),
    );
  const allWages = otherAreaRows.length ? await db.select().from(schema.employeeJobs) : [];
  const otherAreas: Record<string, { costCents: number; hours: number; areas: string[] }> = Object.fromEntries(
    dates.map((d) => [d, { costCents: 0, hours: 0, areas: [] as string[] }]),
  );
  for (const r of otherAreaRows) {
    const day = otherAreas[utcToLocalDate(r.startAt, tz)];
    if (!day) continue;
    const hours = paidHours(r.startAt, r.endAt, r.breakMin);
    const rate = r.employeeId
      ? (allWages.find((w) => w.employeeId === r.employeeId && w.squareJobId === r.squareJobId)?.hourlyRateCents ??
        allWages.find((w) => w.employeeId === r.employeeId && w.hourlyRateCents != null)?.hourlyRateCents ??
        0)
      : 0;
    day.hours += hours;
    day.costCents += Math.round(hours * rate);
    if (!day.areas.includes(r.areaName)) day.areas.push(r.areaName);
  }

  return {
    location,
    area,
    schedule: sched,
    weekStart,
    dates,
    lastWeek,
    otherAreas,
    externalShifts,
    dayNotes: noteRows,
    weather,
    employees: atLocation
      .filter((e) => taggedIds.has(e.id))
      .sort((a, b) => a.displayName.localeCompare(b.displayName)),
    locationEmployees: atLocation.sort((a, b) => a.displayName.localeCompare(b.displayName)),
    jobs: jobRows,
    shifts: visible,
    pendingDeletes: pendingDeleteRows.length,
    wages,
    timeOff: timeOffRows,
    availability: availabilityRows,
    warningsSummary: summarizeWarnings(visible.map((s) => ({ id: s.id, warnings: s.warnings }))),
    // role slots for the Roles view (loaded lazily: services/slots imports this module)
    roles: await (await import("./slots")).loadRoles(sched.id),
  };
}

export async function autofillSchedule(
  scheduleId: number,
  actor: Actor = "Auto-fill",
): Promise<{ assigned: number; unfilled: number }> {
  const db = await getDb();
  const [sched] = await db.select().from(schema.schedules).where(eq(schema.schedules.id, scheduleId));
  if (!sched) throw new Error("Schedule not found");
  const [location] = await db.select().from(schema.locations).where(eq(schema.locations.id, sched.locationId));
  const tz = location?.timezone ?? "America/Denver";
  const ot = await getOtThresholds();

  const openShifts = (
    await db
      .select()
      .from(schema.shifts)
      .where(and(eq(schema.shifts.scheduleId, scheduleId), eq(schema.shifts.deleted, false)))
  )
    .filter((s) => !s.employeeId)
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  if (openShifts.length === 0) return { assigned: 0, unfilled: 0 };

  const tagRows = await db
    .select()
    .from(schema.employeeTags)
    .where(eq(schema.employeeTags.workAreaId, sched.workAreaId));
  const taggedIds = tagRows.map((t) => t.employeeId);
  const candidates = taggedIds.length
    ? (
        await db.select().from(schema.employees).where(inArray(schema.employees.id, taggedIds))
      ).filter((e) => e.status === "ACTIVE")
    : [];
  if (candidates.length === 0) return { assigned: 0, unfilled: openShifts.length };
  const candidateIds = candidates.map((c) => c.id);

  const dates = weekDates(sched.weekStart);
  const weekStartUtc = localToUtc(dates[0], "00:00", tz);
  const weekEndUtc = new Date(localToUtc(dates[6], "00:00", tz).getTime() + 24 * 3_600_000);
  const existing = await db
    .select()
    .from(schema.shifts)
    .where(
      and(
        inArray(schema.shifts.employeeId, candidateIds),
        gte(schema.shifts.startAt, weekStartUtc),
        lt(schema.shifts.startAt, weekEndUtc),
        eq(schema.shifts.deleted, false),
      ),
    );
  const timeOffRows = await db
    .select()
    .from(schema.timeOff)
    .where(inArray(schema.timeOff.employeeId, candidateIds));
  const availabilityRows = await db
    .select()
    .from(schema.availability)
    .where(inArray(schema.availability.employeeId, candidateIds));

  // per-candidate working sets, updated as we assign
  const shiftsBy = new Map<string, Array<{ id: string; employeeId: string; startAt: Date; endAt: Date; breakMin: number }>>();
  for (const c of candidates) shiftsBy.set(c.id, []);
  for (const s of existing) {
    if (s.employeeId) shiftsBy.get(s.employeeId)?.push({ id: s.id, employeeId: s.employeeId, startAt: s.startAt, endAt: s.endAt, breakMin: s.breakMin });
  }
  const hoursOf = (id: string) =>
    (shiftsBy.get(id) ?? []).reduce((sum, s) => sum + paidHours(s.startAt, s.endAt, s.breakMin), 0);

  // Role slots: a shift tied to a slot only goes to people with that position
  // skill, and the scarcest slots are filled first (fewest qualified people).
  const slotRows = await db.select().from(schema.slots).where(eq(schema.slots.workAreaId, sched.workAreaId));
  const positionOfSlot = new Map(slotRows.map((s) => [s.id, s.positionId]));
  const slotJob = new Map(slotRows.map((s) => [s.id, s.squareJobId]));
  const [area] = await db.select().from(schema.workAreas).where(eq(schema.workAreas.id, sched.workAreaId));
  const candidateWages = await db.select().from(schema.employeeJobs).where(inArray(schema.employeeJobs.employeeId, candidateIds));
  const { pickPayJob } = await import("@/lib/slots");
  const skillRows = await db.select().from(schema.employeePositions).where(inArray(schema.employeePositions.employeeId, candidateIds));
  const hasSkill = (employeeId: string, positionId: number) =>
    skillRows.some((r) => r.employeeId === employeeId && r.positionId === positionId);
  const eligible = (open: (typeof openShifts)[number]) => {
    const pos = open.slotId != null ? positionOfSlot.get(open.slotId) : undefined;
    return pos === undefined ? candidates : candidates.filter((c) => hasSkill(c.id, pos));
  };
  openShifts.sort((a, b) => eligible(a).length - eligible(b).length || a.startAt.getTime() - b.startAt.getTime());

  const REJECT = new Set(["time_off", "unavailable", "double_booking", "max_hours"]);
  let assigned = 0;
  for (const open of openShifts) {
    const viable = eligible(open)
      .map((c) => {
        const warnings = evaluateShift(
          { id: open.id, employeeId: c.id, startAt: open.startAt, endAt: open.endAt, breakMin: open.breakMin },
          {
            timezone: tz,
            otherShifts: shiftsBy.get(c.id) ?? [],
            timeOff: timeOffRows
              .filter((t) => t.employeeId === c.id)
              .map((t) => ({ startDate: t.startDate, endDate: t.endDate, startTime: t.startTime, endTime: t.endTime, status: t.status })),
            availability: availabilityRows
              .filter((a) => a.employeeId === c.id)
              .map((a) => ({ dayOfWeek: a.dayOfWeek, startDate: a.startDate, endDate: a.endDate, startTime: a.startTime, endTime: a.endTime, type: a.type })),
            maxHoursPerWeek: c.maxHoursPerWeek,
            taggedToArea: true,
            employeeName: c.displayName,
            otWarnHours: ot.warn,
            otRedHours: ot.red,
          },
        );
        const blocked = warnings.some(
          (w) => REJECT.has(w.type) || (w.type === "overtime" && w.severity === "red"),
        );
        return blocked ? null : { id: c.id, hours: hoursOf(c.id) };
      })
      .filter((x): x is { id: string; hours: number } => x !== null)
      .sort((a, b) => a.hours - b.hours);

    const pick = viable[0];
    if (!pick) continue;
    const payJob =
      open.slotId != null
        ? pickPayJob(
            candidateWages.filter((w) => w.employeeId === pick.id),
            area?.squareJobIds ?? null,
            slotJob.get(open.slotId) ?? null,
            area?.defaultSquareJobId ?? null,
          )
        : null;
    await db
      .update(schema.shifts)
      .set({
        employeeId: pick.id,
        ...(payJob && { squareJobId: payJob }),
        status: nextShiftStatus(open.status, { type: "edited_here" }),
        updatedAt: new Date(),
        ...stamp(actor),
      })
      .where(eq(schema.shifts.id, open.id));
    shiftsBy.get(pick.id)!.push({ id: open.id, employeeId: pick.id, startAt: open.startAt, endAt: open.endAt, breakMin: open.breakMin });
    assigned++;
  }

  await recomputeWarnings(scheduleId);
  return { assigned, unfilled: openShifts.length - assigned };
}

export async function getSyncStatus() {
  const db = await getDb();
  const recent = await db.select().from(schema.syncRuns).orderBy(desc(schema.syncRuns.startedAt)).limit(10);
  const latest: Record<string, (typeof recent)[number]> = {};
  for (const kind of ["square", "scrape", "reconcile", "pull"] as const) {
    const [run] = await db
      .select()
      .from(schema.syncRuns)
      .where(eq(schema.syncRuns.kind, kind))
      .orderBy(desc(schema.syncRuns.startedAt))
      .limit(1);
    if (run) latest[kind] = run;
  }
  return { latest, recent };
}
