/**
 * DB loader for the coverage engine. Shared by the Availability page
 * (/api/coverage) and the Requests inbox (per-request warnings), so the two
 * can never disagree about what "short" means.
 */
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import {
  computeCoverage,
  describeDay,
  type CoverageEmployee,
  type CoverageResult,
} from "@/lib/coverage";
import { addDaysStr, weekStartOf } from "@/lib/time";
import { expandPattern, type SlotDef } from "@/lib/slots";
import type { AvailabilityEntry, TimeOffEntry } from "@/lib/guardrails/engine";
import { requestSlotImpacts } from "@/lib/services/need-record";

export interface LocationCoverage extends CoverageResult {
  employees: Array<{ id: string; name: string; areaIds: number[] }>;
  /** Active staff assigned to this location but tagged to none of its areas — not counted. */
  untagged: Array<{ id: string; name: string }>;
}

export async function coverageFor(locationId: string, dates: string[]): Promise<LocationCoverage> {
  const db = await getDb();
  const first = dates[0];
  const last = dates[dates.length - 1];

  const areas = await db
    .select()
    .from(schema.workAreas)
    .where(and(eq(schema.workAreas.locationId, locationId), eq(schema.workAreas.archived, false)))
    .orderBy(schema.workAreas.sortOrder, schema.workAreas.name);
  const areaIds = areas.map((a) => a.id);

  const tags = areaIds.length
    ? await db.select().from(schema.employeeTags).where(inArray(schema.employeeTags.workAreaId, areaIds))
    : [];
  const areasByEmp = new Map<string, number[]>();
  for (const t of tags) areasByEmp.set(t.employeeId, [...(areasByEmp.get(t.employeeId) ?? []), t.workAreaId]);

  const active = (await db.select().from(schema.employees).where(eq(schema.employees.status, "ACTIVE"))).sort(
    (a, b) => a.displayName.localeCompare(b.displayName),
  );
  const tagged = active.filter((e) => areasByEmp.has(e.id));
  const untagged = active
    .filter((e) => !areasByEmp.has(e.id) && (e.assignedLocationIds ?? []).includes(locationId))
    .map((e) => ({ id: e.id, name: e.displayName }));

  const ids = tagged.map((e) => e.id);
  const timeOffRows = ids.length
    ? await db
        .select()
        .from(schema.timeOff)
        .where(
          and(
            inArray(schema.timeOff.employeeId, ids),
            lte(schema.timeOff.startDate, last),
            gte(schema.timeOff.endDate, first),
          ),
        )
    : [];
  const availabilityRows = ids.length
    ? await db.select().from(schema.availability).where(inArray(schema.availability.employeeId, ids))
    : [];

  const employees: CoverageEmployee[] = tagged.map((e) => ({
    id: e.id,
    name: e.displayName,
    areaIds: areasByEmp.get(e.id)!,
    timeOff: timeOffRows.filter((t) => t.employeeId === e.id) as TimeOffEntry[],
    availability: availabilityRows.filter((a) => a.employeeId === e.id) as AvailabilityEntry[],
  }));

  // People needed per day = that day's role slots, skipped ones left out.
  // Areas with no slots keep their flat minCoverage.
  const slotRows = areaIds.length
    ? await db
        .select()
        .from(schema.slots)
        .where(and(inArray(schema.slots.workAreaId, areaIds), eq(schema.slots.archived, false)))
    : [];
  const schedRows = areaIds.length
    ? await db
        .select()
        .from(schema.schedules)
        .where(
          and(
            inArray(schema.schedules.workAreaId, areaIds),
            gte(schema.schedules.weekStart, weekStartOf(first)),
            lte(schema.schedules.weekStart, last),
          ),
        )
    : [];
  const neededFor = (areaId: number): Record<string, number> | undefined => {
    const defs = slotRows.filter((s) => s.workAreaId === areaId) as SlotDef[];
    if (defs.length === 0) return undefined;
    const skipped = schedRows.filter((r) => r.workAreaId === areaId).flatMap((r) => r.skippedSlots ?? []);
    const out: Record<string, number> = Object.fromEntries(dates.map((d) => [d, 0]));
    for (const inst of expandPattern(defs, dates, skipped)) if (!inst.skipped) out[inst.date]++;
    return out;
  };

  const result = computeCoverage({
    dates,
    areas: areas.map((a) => ({ id: a.id, name: a.name, minCoverage: a.minCoverage, neededByDate: neededFor(a.id) })),
    employees,
  });
  return {
    ...result,
    employees: employees.map(({ id, name, areaIds }) => ({ id, name, areaIds })),
    untagged,
  };
}

/** Longest stretch of one request we evaluate — keeps a mistyped year from loading 365 days. */
const MAX_REQUEST_DAYS = 31;

/**
 * For each upcoming, non-declined time-off entry: the coverage warnings on the
 * days and areas it touches. Keyed by time_off.id; entries with no warnings
 * are omitted.
 */
export async function timeOffImpacts(
  rows: Array<{ id: number; employeeId: string; startDate: string; endDate: string; status: string }>,
  today: string,
): Promise<Record<number, string[]>> {
  const live = rows.filter((r) => r.status !== "declined" && r.endDate >= today);
  if (live.length === 0) return {};
  const db = await getDb();

  const { lines: slotLines, slottedAreaIds } = await requestSlotImpacts(live, today);

  // which locations do these employees' areas belong to?
  const tags = await db
    .select({ employeeId: schema.employeeTags.employeeId, locationId: schema.workAreas.locationId })
    .from(schema.employeeTags)
    .innerJoin(schema.workAreas, eq(schema.employeeTags.workAreaId, schema.workAreas.id))
    .where(inArray(schema.employeeTags.employeeId, [...new Set(live.map((r) => r.employeeId))]));

  const datesFor = (r: (typeof live)[number]) => {
    const out: string[] = [];
    for (let d = r.startDate < today ? today : r.startDate; d <= r.endDate && out.length < MAX_REQUEST_DAYS; d = addDaysStr(d, 1)) {
      out.push(d);
    }
    return out;
  };

  // one coverage pass per location over the union of the dates involved
  const datesByLoc = new Map<string, Set<string>>();
  for (const r of live) {
    for (const t of tags.filter((t) => t.employeeId === r.employeeId)) {
      const set = datesByLoc.get(t.locationId) ?? new Set<string>();
      for (const d of datesFor(r)) set.add(d);
      datesByLoc.set(t.locationId, set);
    }
  }
  const byLoc = new Map<string, LocationCoverage>();
  for (const [loc, set] of datesByLoc) byLoc.set(loc, await coverageFor(loc, [...set].sort()));

  const out: Record<number, string[]> = {};
  for (const r of live) {
    const dates = new Set(datesFor(r));
    const warnings: string[] = [];
    for (const cov of byLoc.values()) {
      for (const area of cov.areas) {
        if (!area.employeeIds.includes(r.employeeId) || slottedAreaIds.has(area.areaId)) continue;
        for (const day of area.days) {
          if (!dates.has(day.date)) continue;
          // an approved entry is already subtracted, so only a real shortfall matters
          if (r.status === "approved" && day.level !== "short") continue;
          const msg = describeDay(area.name, day);
          if (msg) warnings.push(msg);
        }
      }
    }
    warnings.push(...(slotLines[r.id] ?? []));
    if (warnings.length) out[r.id] = warnings;
  }
  return out;
}
